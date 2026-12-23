package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/agent"
	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/memory"
)

// Snapshots handler для работы с контекст-снимками
type Snapshots struct {
	svc *agent.SnapshotService
}

// NewSnapshots создаёт новый handler снимков
func NewSnapshots(svc *agent.SnapshotService) *Snapshots {
	return &Snapshots{svc: svc}
}

// GetOrCreate возвращает существующий снимок или создаёт новый
func (h *Snapshots) GetOrCreate(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}

	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}

	agentID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}

	var body struct {
		UserID    *string `json:"user_id"`
		SessionID *string `json:"session_id"`
		MaxAgeSec int     `json:"max_age_seconds,omitempty"`
	}

	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}

	// По умолчанию 5 минут
	maxAge := 5 * time.Minute
	if body.MaxAgeSec > 0 {
		maxAge = time.Duration(body.MaxAgeSec) * time.Second
	}

	snapshot, err := h.svc.GetOrCreateSnapshot(r.Context(), agentID, p.UserID, body.UserID, body.SessionID, maxAge)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if errors.Is(err, agent.ErrScopeUserRequired) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}

	WriteJSON(w, http.StatusOK, map[string]any{
		"data": serializeSnapshot(snapshot),
	})
}

// Get возвращает текущий снимок без создания нового
func (h *Snapshots) Get(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}

	_, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}

	agentID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}

	userID := r.URL.Query().Get("user_id")
	sessionID := r.URL.Query().Get("session_id")

	var su, ss *string
	if userID != "" {
		su = &userID
	}
	if sessionID != "" {
		ss = &sessionID
	}

	snapshot, err := h.svc.GetSnapshot(r.Context(), agentID, su, ss)
	if errors.Is(err, agent.ErrSnapshotNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "snapshot not found")
		return
	}
	if err != nil {
		if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}

	WriteJSON(w, http.StatusOK, map[string]any{
		"data": serializeSnapshot(snapshot),
	})
}

// List возвращает все снимки агента
func (h *Snapshots) List(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}

	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}

	agentID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}

	snapshots, err := h.svc.ListSnapshots(r.Context(), agentID, p.UserID)
	if err != nil {
		if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}

	data := make([]map[string]any, 0, len(snapshots))
	for _, s := range snapshots {
		data = append(data, serializeSnapshot(&s))
	}

	WriteJSON(w, http.StatusOK, map[string]any{
		"data": data,
	})
}

// GetHistory возвращает историю версий снимка
func (h *Snapshots) GetHistory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}

	_, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}

	snapshotID, err := uuid.Parse(chi.URLParam(r, "snapshotId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid snapshot id")
		return
	}

	history, err := h.svc.GetSnapshotHistory(r.Context(), snapshotID)
	if err != nil {
		if errors.Is(err, agent.ErrSnapshotNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "snapshot not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}

	WriteJSON(w, http.StatusOK, map[string]any{
		"data": history,
	})
}

// Rollback откатывает снимок к предыдущей версии
func (h *Snapshots) Rollback(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}

	_, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}

	snapshotID, err := uuid.Parse(chi.URLParam(r, "snapshotId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid snapshot id")
		return
	}

	var body struct {
		Version int `json:"version"`
	}

	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}

	if body.Version <= 0 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "version must be positive")
		return
	}

	snapshot, err := h.svc.RollbackSnapshot(r.Context(), snapshotID, body.Version)
	if errors.Is(err, agent.ErrSnapshotNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "snapshot not found")
		return
	}
	if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}

	WriteJSON(w, http.StatusOK, map[string]any{
		"data": serializeSnapshot(snapshot),
	})
}

// CheckFreshness проверяет свежесть снимка
func (h *Snapshots) CheckFreshness(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}

	_, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}

	snapshotID, err := uuid.Parse(chi.URLParam(r, "snapshotId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid snapshot id")
		return
	}

	maxAgeSecStr := r.URL.Query().Get("max_age_seconds")
	maxAgeSec, _ := strconv.Atoi(maxAgeSecStr)
	if maxAgeSec <= 0 {
		maxAgeSec = 300 // 5 минут по умолчанию
	}

	freshness, err := h.svc.CheckFreshness(r.Context(), snapshotID, time.Duration(maxAgeSec)*time.Second)
	if errors.Is(err, agent.ErrSnapshotNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "snapshot not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}

	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"is_fresh":        freshness.IsFresh,
			"last_updated":    freshness.LastUpdated,
			"age_seconds":     freshness.AgeSeconds,
			"max_age_seconds": freshness.MaxAgeSeconds,
		},
	})
}

// serializeSnapshot сериализует снимок в map
func serializeSnapshot(s *agent.Snapshot) map[string]any {
	m := map[string]any{
		"id":                 s.ID.String(),
		"agent_id":           s.AgentID.String(),
		"user_id":            s.UserID.String(),
		"scope_user_id":      s.ScopeUserID,
		"scope_session_id":   s.ScopeSessionID,
		"combined_context":   s.CombinedContext,
		"total_tokens":       s.TotalTokens,
		"max_context_tokens": s.MaxContextTokens,
		"truncated":          s.Truncated,
		"layers_used":        s.LayersUsed,
		"layers_skipped":     s.LayersSkipped,
		"created_at":         s.CreatedAt,
		"updated_at":         s.UpdatedAt,
		"is_stale":           s.IsStale,
		"version":            s.Version,
	}

	if s.StaleReason != "" {
		m["stale_reason"] = s.StaleReason
	}

	if len(s.LayerDetails) > 0 {
		var details []map[string]any
		if err := json.Unmarshal(s.LayerDetails, &details); err == nil {
			m["layer_details"] = details
		}
	}

	return m
}
