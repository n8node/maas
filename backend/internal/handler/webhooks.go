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
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/resource"
	"github.com/n8node/maas/backend/internal/webhookhttp"
)

type Webhooks struct {
	pool *pgxpool.Pool
}

func NewWebhooks(pool *pgxpool.Pool) *Webhooks {
	return &Webhooks{pool: pool}
}

type webhookRow struct {
	ID                  uuid.UUID
	UserID              *uuid.UUID
	OwnerType           resource.OwnerType
	OwnerID             uuid.UUID
	CreatedBy           *uuid.UUID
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
	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		h.writeWorkspaceError(w, err)
		return
	}

	rows, err := h.pool.Query(r.Context(), `
SELECT w.id, w.user_id, w.owner_type, w.owner_id, w.created_by, w.url, w.events, w.instance_id, w.agent_id, w.enabled, w.consecutive_failures, w.created_at, w.updated_at,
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
WHERE w.owner_type = $1 AND w.owner_id = $2
ORDER BY w.created_at DESC
`, string(workspace.ownerType), workspace.ownerID)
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
			&row.ID, &row.UserID, &row.OwnerType, &row.OwnerID, &row.CreatedBy, &row.URL, &row.Events, &row.InstanceID, &row.AgentID, &row.Enabled, &row.ConsecutiveFailures, &row.CreatedAt, &row.UpdatedAt,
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
			"owner_type":           row.OwnerType,
			"owner_id":             row.OwnerID.String(),
			"created_by":           nullableUUIDString(row.CreatedBy),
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
	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		h.writeWorkspaceError(w, err)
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
	if err := h.validateTarget(r, workspace, p.UserID, string(resource.MemoryInstanceType), instID); err != nil {
		if errors.Is(err, errWebhookTargetNotFound) {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "target resource does not belong to the selected workspace")
		} else {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not verify target resource ownership")
		}
		return
	}
	if err := h.validateTarget(r, workspace, p.UserID, "agent", agentID); err != nil {
		if errors.Is(err, errWebhookTargetNotFound) {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "target resource does not belong to the selected workspace")
		} else {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not verify target resource ownership")
		}
		return
	}
	secret, err := newWebhookSecret()
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not generate secret")
		return
	}
	var userID, ownerOrganizationID any = p.UserID, nil
	if workspace.ownerType == resource.OwnerOrganization {
		userID, ownerOrganizationID = nil, workspace.ownerID
	}
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not create webhook")
		return
	}
	defer tx.Rollback(r.Context())
	var id uuid.UUID
	err = tx.QueryRow(r.Context(), `
INSERT INTO webhooks (user_id, owner_type, owner_id, owner_organization_id, created_by, url, secret, events, instance_id, agent_id, enabled)
VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
RETURNING id
`, userID, string(workspace.ownerType), workspace.ownerID, ownerOrganizationID, p.ActorUserIDValue(), strings.TrimSpace(body.URL), secret, events, instID, agentID, enabled).Scan(&id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not create webhook")
		return
	}
	if workspace.ownerType == resource.OwnerOrganization {
		_, err = tx.Exec(r.Context(), `
INSERT INTO resource_ownership (resource_type, resource_id, owner_type, owner_organization_id, service_owner_id, created_by)
VALUES ('webhook', $1, 'organization', $2, $3, $4)
`, id, workspace.ownerID, p.UserID, p.ActorUserIDValue())
	} else {
		_, err = tx.Exec(r.Context(), `
INSERT INTO resource_ownership (resource_type, resource_id, owner_type, owner_user_id, service_owner_id, created_by)
VALUES ('webhook', $1, 'user', $2, $2, $3)
`, id, p.UserID, p.ActorUserIDValue())
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not register webhook ownership")
		return
	}
	if err = tx.Commit(r.Context()); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not create webhook")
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

	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		h.writeWorkspaceError(w, err)
		return
	}
	current, err := h.getWebhook(r.Context(), workspace, id)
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
	if err := h.validateTarget(r, workspace, p.UserID, string(resource.MemoryInstanceType), nextInstanceID); err != nil {
		if errors.Is(err, errWebhookTargetNotFound) {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "target resource does not belong to the selected workspace")
		} else {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not verify target resource ownership")
		}
		return
	}
	if err := h.validateTarget(r, workspace, p.UserID, "agent", nextAgentID); err != nil {
		if errors.Is(err, errWebhookTargetNotFound) {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "target resource does not belong to the selected workspace")
		} else {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not verify target resource ownership")
		}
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
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not update webhook")
		return
	}
	defer tx.Rollback(r.Context())
	_, err = tx.Exec(r.Context(), `
UPDATE webhooks
SET url = $4,
    secret = $5,
    events = $6,
    instance_id = $7,
    agent_id = $8,
    enabled = $9,
    updated_at = now()
WHERE owner_type = $1 AND owner_id = $2 AND id = $3
`, string(workspace.ownerType), workspace.ownerID, id, nextURL, nextSecret, nextEvents, nextInstanceID, nextAgentID, nextEnabled)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not update webhook")
		return
	}
	if body.InstanceID != nil || body.AgentID != nil {
		if _, err := tx.Exec(r.Context(), `UPDATE webhook_deliveries SET status='failed', error_text='webhook target scope changed', next_retry_at=NULL WHERE webhook_id=$1 AND status='pending' AND (payload->>'instance_id' IS DISTINCT FROM $2 OR payload->>'agent_id' IS DISTINCT FROM $3)`, id, uuidString(nextInstanceID), uuidString(nextAgentID)); err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not reconcile pending webhook deliveries")
			return
		}
	}
	if err := tx.Commit(r.Context()); err != nil {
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
	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		h.writeWorkspaceError(w, err)
		return
	}
	tx, err := h.pool.Begin(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not delete webhook")
		return
	}
	defer tx.Rollback(r.Context())
	tag, err := tx.Exec(r.Context(), `DELETE FROM webhooks WHERE owner_type = $1 AND owner_id = $2 AND id = $3`, string(workspace.ownerType), workspace.ownerID, id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not delete webhook")
		return
	}
	if tag.RowsAffected() == 0 {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "webhook not found")
		return
	}
	if _, err := tx.Exec(r.Context(), `DELETE FROM resource_ownership WHERE resource_type = 'webhook' AND resource_id = $1`, id); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not delete webhook ownership")
		return
	}
	if err := tx.Commit(r.Context()); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not delete webhook")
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
	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		h.writeWorkspaceError(w, err)
		return
	}
	if _, err := h.getWebhook(r.Context(), workspace, id); errors.Is(err, errWebhookNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "webhook not found")
		return
	} else if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load webhook")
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
		if workspace.ownerType == resource.OwnerUser {
			payloadAny = filterPersonalEventPayload(payloadAny)
		}
		out = append(out, map[string]any{
			"id":              did,
			"event":           event,
			"payload":         payloadAny,
			"response_status": responseStatus,
			"response_body":   nil,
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
	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		h.writeWorkspaceError(w, err)
		return
	}
	webhook, err := h.getWebhook(r.Context(), workspace, id)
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
	if !containsEvent(webhook.Events, event) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "test event must be selected for this webhook")
		return
	}
	payload := map[string]any{
		"event":      event,
		"timestamp":  time.Now().UTC().Format(time.RFC3339Nano),
		"webhook_id": webhook.ID.String(),
		"workspace":  map[string]any{"type": workspace.ownerType, "id": workspace.ownerID.String()},
		"data": map[string]any{
			"mode":        "test",
			"description": "Webhook test delivery from dashboard",
		},
	}
	payloadRaw, _ := json.Marshal(payload)
	signature := signWebhookPayload(webhook.Secret, payloadRaw)
	client := webhookhttp.NewClient(10 * time.Second)
	req, reqErr := http.NewRequestWithContext(r.Context(), http.MethodPost, webhook.URL, bytes.NewReader(payloadRaw))
	if reqErr != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid webhook destination")
		return
	}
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
		_, _ = io.Copy(io.Discard, io.LimitReader(resp.Body, 1000))
		if code >= 200 && code < 300 {
			deliveryStatus = "delivered"
		} else {
			e := fmt.Sprintf("non-2xx response: %d", code)
			errorText = &e
		}
	} else if reqErr != nil {
		e := "webhook request failed"
		errorText = &e
	}

	tx, dbErr := h.pool.Begin(r.Context())
	if dbErr == nil {
		_, dbErr = tx.Exec(r.Context(), `
INSERT INTO webhook_deliveries (webhook_id, event, payload, response_status, response_body, attempts, status, duration_ms, error_text)
VALUES ($1, $2, $3::jsonb, $4, $5, 1, $6, $7, $8)
`, webhook.ID, event, payloadRaw, responseStatus, responseBody, deliveryStatus, duration, errorText)
	}
	if dbErr == nil {
		if deliveryStatus == "delivered" {
			_, dbErr = tx.Exec(r.Context(), `UPDATE webhooks SET consecutive_failures = 0, updated_at = now() WHERE id = $1`, webhook.ID)
		} else {
			_, dbErr = tx.Exec(r.Context(), `
UPDATE webhooks
SET consecutive_failures = consecutive_failures + 1,
    enabled = CASE WHEN consecutive_failures + 1 >= 10 THEN false ELSE enabled END,
    updated_at = now()
WHERE id = $1
`, webhook.ID)
		}
	}
	if dbErr == nil {
		dbErr = tx.Commit(r.Context())
	} else if tx != nil {
		_ = tx.Rollback(r.Context())
	}
	if dbErr != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not record webhook test delivery")
		return
	}

	httpCode := http.StatusOK
	if deliveryStatus != "delivered" {
		httpCode = http.StatusBadGateway
	}
	WriteJSON(w, httpCode, map[string]any{"data": map[string]any{
		"delivery_status": deliveryStatus,
		"response_status": responseStatus,
		"response_body":   nil,
		"error_text":      nullableString(errorText),
		"duration_ms":     duration,
	}})
}

var errWebhookNotFound = errors.New("webhook not found")

func (h *Webhooks) getWebhook(ctx context.Context, workspace webhookWorkspace, id uuid.UUID) (*webhookRow, error) {
	row := webhookRow{}
	err := h.pool.QueryRow(ctx, `
SELECT id, user_id, owner_type, owner_id, created_by, url, secret, events, instance_id, agent_id, enabled, consecutive_failures, created_at, updated_at
FROM webhooks
WHERE owner_type = $1 AND owner_id = $2 AND id = $3
`, string(workspace.ownerType), workspace.ownerID, id).Scan(
		&row.ID, &row.UserID, &row.OwnerType, &row.OwnerID, &row.CreatedBy, &row.URL, &row.Secret, &row.Events, &row.InstanceID, &row.AgentID, &row.Enabled, &row.ConsecutiveFailures, &row.CreatedAt, &row.UpdatedAt,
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
	if strings.TrimSpace(raw) == "" {
		return errors.New("url is required")
	}
	return webhookhttp.ValidateURL(raw)
}

func containsEvent(events []string, event string) bool {
	for _, candidate := range events {
		if candidate == event {
			return true
		}
	}
	return false
}

func filterPersonalEventPayload(payload any) any {
	data, ok := payload.(map[string]any)
	if !ok {
		return payload
	}
	workspace, ok := data["workspace"].(map[string]any)
	if !ok || fmt.Sprint(workspace["type"]) == string(resource.OwnerUser) {
		return payload
	}
	return map[string]any{
		"event":     data["event"],
		"timestamp": data["timestamp"],
		"workspace": map[string]any{"type": resource.OwnerUser},
		"data":      map[string]any{"filtered": "event belongs to a different workspace"},
	}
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

func uuidString(u *uuid.UUID) any {
	if u == nil {
		return nil
	}
	return u.String()
}
