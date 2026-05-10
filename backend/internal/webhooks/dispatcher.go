package webhooks

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Dispatcher struct {
	pool   *pgxpool.Pool
	client *http.Client
	logger *slog.Logger
}

type deliveryItem struct {
	id        int64
	webhookID uuid.UUID
	event     string
	payload   []byte
	attempts  int
	url       string
	secret    string
}

func NewDispatcher(pool *pgxpool.Pool, logger *slog.Logger) *Dispatcher {
	return &Dispatcher{
		pool:   pool,
		client: &http.Client{Timeout: 10 * time.Second},
		logger: logger,
	}
}

func (d *Dispatcher) Start(ctx context.Context) {
	t := time.NewTicker(2 * time.Second)
	defer t.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-t.C:
			if err := d.ProcessPending(ctx, 25); err != nil && d.logger != nil {
				d.logger.Warn("webhooks: process pending failed", slog.Any("err", err))
			}
		}
	}
}

func (d *Dispatcher) PublishEvent(ctx context.Context, userID uuid.UUID, event string, payload map[string]any, instanceID *uuid.UUID, agentID *uuid.UUID) error {
	event = strings.TrimSpace(event)
	if userID == uuid.Nil || event == "" {
		return nil
	}
	if payload == nil {
		payload = map[string]any{}
	}
	envelope := map[string]any{
		"event":       event,
		"timestamp":   time.Now().UTC().Format(time.RFC3339Nano),
		"data":        payload,
		"instance_id": nullableUUIDString(instanceID),
		"agent_id":    nullableUUIDString(agentID),
	}
	raw, _ := json.Marshal(envelope)

	_, err := d.pool.Exec(ctx, `
INSERT INTO webhook_deliveries (webhook_id, event, payload, status, attempts, next_retry_at, created_at, last_attempt_at)
SELECT w.id, $2, $3::jsonb, 'pending', 0, now(), now(), NULL
FROM webhooks w
WHERE w.user_id = $1
  AND w.enabled = true
  AND $2 = ANY(w.events)
  AND ($4::uuid IS NULL OR w.instance_id IS NULL OR w.instance_id = $4)
  AND ($5::uuid IS NULL OR w.agent_id IS NULL OR w.agent_id = $5)
`, userID, event, raw, instanceID, agentID)
	return err
}

func (d *Dispatcher) ProcessPending(ctx context.Context, limit int) error {
	if limit <= 0 || limit > 100 {
		limit = 25
	}
	rows, err := d.pool.Query(ctx, `
SELECT d.id, d.webhook_id, d.event, d.payload, d.attempts, w.url, w.secret
FROM webhook_deliveries d
JOIN webhooks w ON w.id = d.webhook_id
WHERE d.status = 'pending'
  AND w.enabled = true
  AND COALESCE(d.next_retry_at, d.created_at) <= now()
ORDER BY COALESCE(d.next_retry_at, d.created_at) ASC
LIMIT $1
`, limit)
	if err != nil {
		return err
	}
	defer rows.Close()
	var batch []deliveryItem
	for rows.Next() {
		var it deliveryItem
		if err := rows.Scan(&it.id, &it.webhookID, &it.event, &it.payload, &it.attempts, &it.url, &it.secret); err != nil {
			return err
		}
		batch = append(batch, it)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, it := range batch {
		d.processOne(ctx, it)
	}
	return nil
}

func (d *Dispatcher) processOne(ctx context.Context, it deliveryItem) {
	nextAttempt := it.attempts + 1
	req, _ := http.NewRequestWithContext(ctx, http.MethodPost, it.url, bytes.NewReader(it.payload))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-MemoryService-Signature", signPayload(it.secret, it.payload))
	req.Header.Set("User-Agent", "mnemoniqa-webhook-dispatcher/1.0")

	started := time.Now()
	resp, err := d.client.Do(req)
	duration := int(time.Since(started).Milliseconds())

	var responseStatus *int
	var responseBody *string
	var errorText *string
	delivered := false
	if err != nil {
		e := err.Error()
		errorText = &e
	} else {
		defer resp.Body.Close()
		code := resp.StatusCode
		responseStatus = &code
		body, _ := io.ReadAll(io.LimitReader(resp.Body, 1000))
		bt := strings.TrimSpace(string(body))
		if bt != "" {
			responseBody = &bt
		}
		delivered = code >= 200 && code < 300
		if !delivered {
			e := fmt.Sprintf("non-2xx response: %d", code)
			errorText = &e
		}
	}

	if delivered {
		_, _ = d.pool.Exec(ctx, `
UPDATE webhook_deliveries
SET status = 'delivered',
    attempts = $2,
    response_status = $3,
    response_body = $4,
    error_text = NULL,
    duration_ms = $5,
    last_attempt_at = now(),
    next_retry_at = NULL
WHERE id = $1
`, it.id, nextAttempt, responseStatus, responseBody, duration)
		_, _ = d.pool.Exec(ctx, `UPDATE webhooks SET consecutive_failures = 0, updated_at = now() WHERE id = $1`, it.webhookID)
		return
	}

	maxAttempts := 4 // initial + 3 retries (10s, 60s, 300s)
	if nextAttempt >= maxAttempts {
		_, _ = d.pool.Exec(ctx, `
UPDATE webhook_deliveries
SET status = 'failed',
    attempts = $2,
    response_status = $3,
    response_body = $4,
    error_text = $5,
    duration_ms = $6,
    last_attempt_at = now(),
    next_retry_at = NULL
WHERE id = $1
`, it.id, nextAttempt, responseStatus, responseBody, errorText, duration)
		_, _ = d.pool.Exec(ctx, `
UPDATE webhooks
SET consecutive_failures = consecutive_failures + 1,
    enabled = CASE WHEN consecutive_failures + 1 >= 10 THEN false ELSE enabled END,
    updated_at = now()
WHERE id = $1
`, it.webhookID)
		return
	}

	backoff := 10 * time.Second
	if nextAttempt == 2 {
		backoff = 60 * time.Second
	} else if nextAttempt >= 3 {
		backoff = 300 * time.Second
	}
	_, _ = d.pool.Exec(ctx, `
UPDATE webhook_deliveries
SET status = 'pending',
    attempts = $2,
    response_status = $3,
    response_body = $4,
    error_text = $5,
    duration_ms = $6,
    last_attempt_at = now(),
    next_retry_at = now() + $7::interval
WHERE id = $1
`, it.id, nextAttempt, responseStatus, responseBody, errorText, duration, fmt.Sprintf("%f seconds", backoff.Seconds()))
}

func signPayload(secret string, payload []byte) string {
	m := hmac.New(sha256.New, []byte(secret))
	_, _ = m.Write(payload)
	return hex.EncodeToString(m.Sum(nil))
}

func nullableUUIDString(u *uuid.UUID) any {
	if u == nil {
		return nil
	}
	return u.String()
}
