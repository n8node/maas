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

	"github.com/n8node/maas/backend/internal/resource"
	"github.com/n8node/maas/backend/internal/webhookhttp"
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
		client: webhookhttp.NewClient(10 * time.Second),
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
	owner := resource.Scope{OwnerType: resource.OwnerUser, OwnerID: userID, ServiceOwnerID: userID}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		owner = scope
	}
	return d.PublishWorkspaceEvent(ctx, owner, userID, event, payload, instanceID, agentID)
}

func (d *Dispatcher) PublishWorkspaceEvent(ctx context.Context, owner resource.Scope, actorID uuid.UUID, event string, payload map[string]any, instanceID *uuid.UUID, agentID *uuid.UUID) error {
	event = strings.TrimSpace(event)
	if owner.OwnerID == uuid.Nil || event == "" || owner.OwnerType != resource.OwnerUser && owner.OwnerType != resource.OwnerOrganization {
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
		"workspace": map[string]any{
			"type": owner.OwnerType,
			"id":   owner.OwnerID.String(),
		},
	}
	raw, _ := json.Marshal(envelope)

	_, err := d.pool.Exec(ctx, `
INSERT INTO webhook_deliveries (webhook_id, event, payload, status, attempts, next_retry_at, created_at, last_attempt_at)
SELECT w.id, $3, $4::jsonb, 'pending', 0, now(), now(), NULL
FROM webhooks w
WHERE w.owner_type = $1 AND w.owner_id = $2
  AND w.enabled = true
  AND $3 = ANY(w.events)
  AND (w.instance_id IS NULL OR w.instance_id = $5)
  AND (w.agent_id IS NULL OR w.agent_id = $6)
  AND ($5::uuid IS NULL OR (
      EXISTS (
          SELECT 1 FROM resource_ownership ro
          JOIN memory_instances mi ON mi.id = ro.resource_id AND mi.user_id = ro.service_owner_id
          WHERE ro.resource_type = 'memory_instance' AND ro.resource_id = $5 AND ro.owner_type = $1
            AND (($1 = 'user' AND ro.owner_user_id = $2) OR ($1 = 'organization' AND ro.owner_organization_id = $2))
      )
  ))
  AND ($6::uuid IS NULL OR (
      EXISTS (
          SELECT 1 FROM resource_ownership ro
          JOIN agents a ON a.id = ro.resource_id AND a.user_id = ro.service_owner_id
          WHERE ro.resource_type = 'agent' AND ro.resource_id = $6 AND ro.owner_type = $1
            AND (($1 = 'user' AND ro.owner_user_id = $2) OR ($1 = 'organization' AND ro.owner_organization_id = $2))
      )
  ))
  AND ($1 = 'user' OR EXISTS (
      SELECT 1 FROM organizations o WHERE o.id = $2 AND o.status = 'active'
  ))
`, string(owner.OwnerType), owner.OwnerID, event, raw, instanceID, agentID)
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
  AND (w.owner_type = 'user' OR EXISTS (SELECT 1 FROM organizations o WHERE o.id = w.owner_id AND o.status = 'active'))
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
	req, requestErr := http.NewRequestWithContext(ctx, http.MethodPost, it.url, bytes.NewReader(it.payload))
	if requestErr != nil {
		e := "invalid webhook destination"
		d.recordAttemptFailure(ctx, it, nextAttempt, nil, nil, &e, 0)
		return
	}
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
		e := "webhook request failed"
		errorText = &e
	} else {
		defer resp.Body.Close()
		code := resp.StatusCode
		responseStatus = &code
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1000))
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
	d.recordAttemptFailure(ctx, it, nextAttempt, responseStatus, responseBody, errorText, duration)
}

func (d *Dispatcher) recordAttemptFailure(ctx context.Context, it deliveryItem, nextAttempt int, responseStatus *int, responseBody *string, errorText *string, duration int) {
	maxAttempts := 4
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
