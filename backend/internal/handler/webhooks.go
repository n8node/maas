package handler

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/auth"
)

type Webhooks struct {
	pool *pgxpool.Pool
}

func NewWebhooks(pool *pgxpool.Pool) *Webhooks {
	return &Webhooks{pool: pool}
}

type webhookRow struct {
	ID                  uuid.UUID
	UserID              uuid.UUID
	URL                 string
	Secret              string
	Events              []string
	InstanceID          *uuid.UUID
	AgentID             *uuid.UUID
	Enabled             bool
	ConsecutiveFailures int
	CreatedAt           time.Time
	UpdatedAt           time.Time
}

func (h *Webhooks) List(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}

	rows, err := h.pool.Query(r.Context(), `
SELECT w.id, w.user_id, w.url, w.secret, w.events, w.instance_id, w.agent_id, w.enabled, w.consecutive_failures, w.created_at, w.updated_at,
       COALESCE(today.cnt, 0) AS deliveries_today,
       COALESCE(last7.total, 0) AS deliveries_7d,
       COALESCE(last7.ok, 0) AS delivered_7d
FROM webhooks w
LEFT JOIN (
  SELECT webhook_id, COUNT(*)::int AS cnt
  FROM webhook_deliveries
  WHERE created_at >= now() - interval '1 day'
  GROUP BY webhook_id
) today ON today.webhook_id = w.id
LEFT JOIN (
  SELECT webhook_id,
         COUNT(*)::int AS total,
         SUM(CASE WHEN status = 'delivered' THEN 1 ELSE 0 END)::int AS ok
  FROM webhook_deliveries
  WHERE created_at >= now() - interval '7 day'
  GROUP BY webhook_id
) last7 ON last7.webhook_id = w.id
WHERE w.user_id = $1
ORDER BY w.created_at DESC
`, p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to list webhooks")
		return
	}
	defer rows.Close()

	out := make([]map[string]any, 0)
	for rows.Next() {
		var row webhookRow
		var deliveriesToday int
		var deliveries7d int
		var delivered7d int
		if err := rows.Scan(
			&row.ID, &row.UserID, &row.URL, &row.Secret, &row.Events, &row.InstanceID, &row.AgentID, &row.Enabled, &row.ConsecutiveFailures, &row.CreatedAt, &row.UpdatedAt,
			&deliveriesToday, &deliveries7d, &delivered7d,
		); err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to read webhooks")
			return
		}
		successRate := 0.0
		if deliveries7d > 0 {
			successRate = float64(delivered7d) / float64(deliveries7d)
		}
		out = append(out, map[string]any{
			"id":                   row.ID.String(),
			"url":                  row.URL,
			"events":               row.Events,
			"instance_id":          nullableUUIDString(row.InstanceID),
			"agent_id":             nullableUUIDString(row.AgentID),
			"enabled":              row.Enabled,
			"consecutive_failures": row.ConsecutiveFailures,
			"created_at":           row.CreatedAt.UTC().Format(time.RFC3339Nano),
			"updated_at":           row.UpdatedAt.UTC().Format(time.RFC3339Nano),
			"stats": map[string]any{
				"deliveries_today": deliveriesToday,
				"deliveries_7d":    deliveries7d,
				"success_rate_7d":  successRate,
			},
		})
	}

	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"webhooks": out}})
}

type webhookCreateBody struct {
	URL        string   `json:"url"`
	Events     []string `json:"events"`
	InstanceID *string  `json:"instance_id"`
	AgentID    *string  `json:"agent_id"`
	Enabled    *bool    `json:"enabled"`
}

func (h *Webhooks) Create(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body webhookCreateBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if err := validateWebhookURL(body.URL); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	events := sanitizeEvents(body.Events)
	if len(events) == 0 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "at least one event is required")
		return
	}
	var instID *uuid.UUID
	if body.InstanceID != nil && strings.TrimSpace(*body.InstanceID) != "" {
		id, err := uuid.Parse(strings.TrimSpace(*body.InstanceID))
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid instance_id")
			return
		}
		instID = &id
	}
	var agentID *uuid.UUID
	if body.AgentID != nil && strings.TrimSpace(*body.AgentID) != "" {
		id, err := uuid.Parse(strings.TrimSpace(*body.AgentID))
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent_id")
			return
		}
		agentID = &id
	}
	if instID != nil && agentID != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "use either instance_id or agent_id")
		return
	}
	enabled := true
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	secret, err := newWebhookSecret()
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not generate secret")
		return
	}
	var id uuid.UUID
	err = h.pool.QueryRow(r.Context(), `
INSERT INTO webhooks (user_id, url, secret, events, instance_id, agent_id, enabled)
VALUES ($1, $2, $3, $4, $5, $6, $7)
RETURNING id
`, p.UserID, strings.TrimSpace(body.URL), secret, events, instID, agentID, enabled).Scan(&id)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "could not create webhook")
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{
		"id":     id.String(),
		"secret": secret,
	}})
}

type webhookPatchBody struct {
	URL          *string  `json:"url"`
	Events       []string `json:"events"`
	InstanceID   *string  `json:"instance_id"`
	AgentID      *string  `json:"agent_id"`
	Enabled      *bool    `json:"enabled"`
	RotateSecret *bool    `json:"rotate_secret"`
}

func (h *Webhooks) Patch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "id")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid webhook id")
		return
	}
	var body webhookPatchBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}

	current, err := h.getWebhook(r.Context(), p.UserID, id)
	if errors.Is(err, errWebhookNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "webhook not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load webhook")
		return
	}

	nextURL := current.URL
	if body.URL != nil {
		nextURL = strings.TrimSpace(*body.URL)
		if err := validateWebhookURL(nextURL); err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
			return
		}
	}
	nextEvents := current.Events
	if body.Events != nil {
		nextEvents = sanitizeEvents(body.Events)
		if len(nextEvents) == 0 {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "at least one event is required")
			return
		}
	}
	nextEnabled := current.Enabled
	if body.Enabled != nil {
		nextEnabled = *body.Enabled
	}
	nextInstanceID := current.InstanceID
	nextAgentID := current.AgentID
	if body.InstanceID != nil {
		if strings.TrimSpace(*body.InstanceID) == "" {
			nextInstanceID = nil
		} else {
			parsed, err := uuid.Parse(strings.TrimSpace(*body.InstanceID))
			if err != nil {
				WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid instance_id")
				return
			}
			nextInstanceID = &parsed
		}
	}
	if body.AgentID != nil {
		if strings.TrimSpace(*body.AgentID) == "" {
			nextAgentID = nil
		} else {
			parsed, err := uuid.Parse(strings.TrimSpace(*body.AgentID))
			if err != nil {
				WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent_id")
				return
			}
			nextAgentID = &parsed
		}
	}
	if nextInstanceID != nil && nextAgentID != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "use either instance_id or agent_id")
		return
	}
	nextSecret := current.Secret
	var rotatedSecret *string
	if body.RotateSecret != nil && *body.RotateSecret {
		s, err := newWebhookSecret()
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not rotate secret")
			return
		}
		nextSecret = s
		rotatedSecret = &s
	}
	_, err = h.pool.Exec(r.Context(), `
UPDATE webhooks
SET url = $3,
    secret = $4,
    events = $5,
    instance_id = $6,
    agent_id = $7,
    enabled = $8,
    updated_at = now()
WHERE user_id = $1 AND id = $2
`, p.UserID, id, nextURL, nextSecret, nextEvents, nextInstanceID, nextAgentID, nextEnabled)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not update webhook")
		return
	}
	data := map[string]any{"ok": true}
	if rotatedSecret != nil {
		data["secret"] = *rotatedSecret
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": data})
}

func (h *Webhooks) Delete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "id")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid webhook id")
		return
	}
	tag, err := h.pool.Exec(r.Context(), `DELETE FROM webhooks WHERE user_id = $1 AND id = $2`, p.UserID, id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not delete webhook")
		return
	}
	if tag.RowsAffected() == 0 {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "webhook not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Webhooks) Deliveries(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "id")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid webhook id")
		return
	}
	if _, err := h.getWebhook(r.Context(), p.UserID, id); errors.Is(err, errWebhookNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "webhook not found")
		return
	}
	limit, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("limit")))
	if limit <= 0 || limit > 100 {
		limit = 20
	}
	rows, err := h.pool.Query(r.Context(), `
SELECT id, event, payload, response_status, response_body, attempts, status, duration_ms, error_text, created_at
FROM webhook_deliveries
WHERE webhook_id = $1
ORDER BY created_at DESC
LIMIT $2
`, id, limit)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to list deliveries")
		return
	}
	defer rows.Close()

	out := make([]map[string]any, 0)
	for rows.Next() {
		var did int64
		var event string
		var payload []byte
		var responseStatus *int
		var responseBody *string
		var attempts int
		var status string
		var durationMS int
		var errorText *string
		var createdAt time.Time
		if err := rows.Scan(&did, &event, &payload, &responseStatus, &responseBody, &attempts, &status, &durationMS, &errorText, &createdAt); err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to read deliveries")
			return
		}
		var payloadAny any
		_ = json.Unmarshal(payload, &payloadAny)
		out = append(out, map[string]any{
			"id":              did,
			"event":           event,
			"payload":         payloadAny,
			"response_status": responseStatus,
			"response_body":   nullableString(responseBody),
			"attempts":        attempts,
			"status":          status,
			"duration_ms":     durationMS,
			"error_text":      nullableString(errorText),
			"created_at":      createdAt.UTC().Format(time.RFC3339Nano),
		})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"deliveries": out}})
}

func (h *Webhooks) Test(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "id")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid webhook id")
		return
	}
	webhook, err := h.getWebhook(r.Context(), p.UserID, id)
	if errors.Is(err, errWebhookNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "webhook not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load webhook")
		return
	}
	var body struct {
		Event string `json:"event"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	event := strings.TrimSpace(body.Event)
	if event == "" {
		if len(webhook.Events) > 0 {
			event = webhook.Events[0]
		} else {
			event = "memory.ingest.completed"
		}
	}
	payload := map[string]any{
		"event":      event,
		"timestamp":  time.Now().UTC().Format(time.RFC3339Nano),
		"webhook_id": webhook.ID.String(),
		"data": map[string]any{
			"mode":        "test",
			"description": "Webhook test delivery from dashboard",
		},
	}
	payloadRaw, _ := json.Marshal(payload)
	signature := signWebhookPayload(webhook.Secret, payloadRaw)
	client := &http.Client{Timeout: 10 * time.Second}
	req, _ := http.NewRequestWithContext(r.Context(), http.MethodPost, webhook.URL, bytes.NewReader(payloadRaw))
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("X-MemoryService-Signature", signature)
	req.Header.Set("User-Agent", "mnemoniqa-webhook-test/1.0")

	started := time.Now()
	resp, reqErr := client.Do(req)
	duration := int(time.Since(started).Milliseconds())
	deliveryStatus := "failed"
	var responseStatus *int
	var responseBody *string
	var errorText *string
	if reqErr == nil && resp != nil {
		defer resp.Body.Close()
		code := resp.StatusCode
		responseStatus = &code
		bodyBytes, _ := io.ReadAll(io.LimitReader(resp.Body, 1000))
		bodyText := strings.TrimSpace(string(bodyBytes))
		if bodyText != "" {
			responseBody = &bodyText
		}
		if code >= 200 && code < 300 {
			deliveryStatus = "delivered"
		} else {
			e := fmt.Sprintf("non-2xx response: %d", code)
			errorText = &e
		}
	} else if reqErr != nil {
		e := reqErr.Error()
		errorText = &e
	}

	_, _ = h.pool.Exec(r.Context(), `
INSERT INTO webhook_deliveries (webhook_id, event, payload, response_status, response_body, attempts, status, duration_ms, error_text)
VALUES ($1, $2, $3::jsonb, $4, $5, 1, $6, $7, $8)
`, webhook.ID, event, payloadRaw, responseStatus, responseBody, deliveryStatus, duration, errorText)

	if deliveryStatus == "delivered" {
		_, _ = h.pool.Exec(r.Context(), `UPDATE webhooks SET consecutive_failures = 0, updated_at = now() WHERE id = $1`, webhook.ID)
	} else {
		_, _ = h.pool.Exec(r.Context(), `
UPDATE webhooks
SET consecutive_failures = consecutive_failures + 1,
    enabled = CASE WHEN consecutive_failures + 1 >= 10 THEN false ELSE enabled END,
    updated_at = now()
WHERE id = $1
`, webhook.ID)
	}

	httpCode := http.StatusOK
	if deliveryStatus != "delivered" {
		httpCode = http.StatusBadGateway
	}
	WriteJSON(w, httpCode, map[string]any{"data": map[string]any{
		"delivery_status": deliveryStatus,
		"response_status": responseStatus,
		"response_body":   nullableString(responseBody),
		"error_text":      nullableString(errorText),
		"duration_ms":     duration,
	}})
}

var errWebhookNotFound = errors.New("webhook not found")

func (h *Webhooks) getWebhook(ctx context.Context, userID uuid.UUID, id uuid.UUID) (*webhookRow, error) {
	row := webhookRow{}
	err := h.pool.QueryRow(ctx, `
SELECT id, user_id, url, secret, events, instance_id, agent_id, enabled, consecutive_failures, created_at, updated_at
FROM webhooks
WHERE user_id = $1 AND id = $2
`, userID, id).Scan(
		&row.ID, &row.UserID, &row.URL, &row.Secret, &row.Events, &row.InstanceID, &row.AgentID, &row.Enabled, &row.ConsecutiveFailures, &row.CreatedAt, &row.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, errWebhookNotFound
		}
		return nil, err
	}
	return &row, nil
}

func validateWebhookURL(raw string) error {
	s := strings.TrimSpace(raw)
	if s == "" {
		return errors.New("url is required")
	}
	u, err := url.Parse(s)
	if err != nil || u == nil || u.Scheme == "" || u.Host == "" {
		return errors.New("invalid url")
	}
	switch strings.ToLower(u.Scheme) {
	case "http", "https":
	default:
		return errors.New("url must start with http:// or https://")
	}
	return nil
}

func sanitizeEvents(in []string) []string {
	seen := map[string]struct{}{}
	out := make([]string, 0, len(in))
	for _, ev := range in {
		v := strings.TrimSpace(ev)
		if v == "" {
			continue
		}
		if _, ok := seen[v]; ok {
			continue
		}
		seen[v] = struct{}{}
		out = append(out, v)
	}
	return out
}

func newWebhookSecret() (string, error) {
	buf := make([]byte, 24)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return "whs_" + hex.EncodeToString(buf), nil
}

func signWebhookPayload(secret string, payload []byte) string {
	m := hmac.New(sha256.New, []byte(secret))
	_, _ = m.Write(payload)
	return hex.EncodeToString(m.Sum(nil))
}

func nullableString(s *string) any {
	if s == nil {
		return nil
	}
	return *s
}

func nullableUUIDString(u *uuid.UUID) any {
	if u == nil {
		return nil
	}
	return u.String()
}
