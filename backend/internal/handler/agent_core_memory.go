package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/agent"
	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/memory"
)

type patchCoreMemoryBody struct {
	UserID  string `json:"user_id"`
	Section string `json:"section"`
	Content string `json:"content"`
	Reason  string `json:"reason"`
}

type rollbackCoreMemoryBody struct {
	UserID      string `json:"user_id"`
	SnapshotKey string `json:"snapshot_key"`
	Reason      string `json:"reason"`
}

func (h *Agents) ListCoreMemoryUsers(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	search := strings.TrimSpace(r.URL.Query().Get("q"))
	rows, stats, err := h.svc.CoreMemoryUsers(r.Context(), aid, p.UserID, search)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if errors.Is(err, agent.ErrCoreMemoryWorkingLayerMissing) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "agent has no working layer for core memory")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		out = append(out, map[string]any{
			"scope_user_id": row.ScopeUserID,
			"preview":       row.Preview,
			"status":        row.Status,
			"updated_at":    row.UpdatedAt.UTC().Format(timeRFC3339Nano),
			"ops_total":     row.OpsTotal,
			"ops_7d":        row.Ops7d,
			"token_count":   row.TokenCount,
		})
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"users": out,
			"stats": map[string]any{
				"users_with_core":  stats.UsersWithCore,
				"self_edit_ops_7d": stats.SelfEditOps7d,
				"avg_core_size":    stats.AvgCoreSize,
				"snapshots_stored": stats.SnapshotsStored,
				"self_editing_on":  stats.SelfEditingOn,
			},
		},
	})
}

func (h *Agents) GetCoreMemory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	scopeUserID := strings.TrimSpace(r.URL.Query().Get("user_id"))
	if scopeUserID == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "user_id query param is required")
		return
	}
	detail, err := h.svc.CoreMemoryDetail(r.Context(), aid, p.UserID, scopeUserID)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if errors.Is(err, agent.ErrCoreMemoryWorkingLayerMissing) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "agent has no working layer for core memory")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	snaps := make([]map[string]any, 0, len(detail.Snapshots))
	for _, s := range detail.Snapshots {
		snaps = append(snaps, map[string]any{
			"key":         s.Key,
			"updated_at":  s.UpdatedAt.UTC().Format(timeRFC3339Nano),
			"token_count": s.TokenCount,
		})
	}
	var updatedAt any = nil
	if detail.UpdatedAt != nil {
		updatedAt = detail.UpdatedAt.UTC().Format(timeRFC3339Nano)
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"agent_id":            detail.AgentID.String(),
			"working_instance_id": detail.WorkingInstanceID.String(),
			"scope_user_id":       detail.ScopeUserID,
			"sections":            detail.Sections,
			"section_order":       detail.SectionOrder,
			"section_tokens":      detail.SectionTokens,
			"token_count":         detail.TokenCount,
			"max_tokens":          detail.MaxTokens,
			"updated_at":          updatedAt,
			"self_editing_active": detail.SelfEditingActive,
			"users_with_core":     detail.UsersWithCore,
			"self_edit_ops_7d":    detail.SelfEditOps7d,
			"avg_core_size":       detail.AvgCoreSize,
			"snapshots_stored":    detail.SnapshotsStored,
			"user_ops_total":      detail.UserOpsTotal,
			"user_ops_7d":         detail.UserOps7d,
			"snapshots":           snaps,
		},
	})
}

func (h *Agents) PatchCoreMemory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	var body patchCoreMemoryBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	detail, err := h.svc.UpdateCoreMemorySection(
		r.Context(),
		aid,
		p.UserID,
		body.UserID,
		body.Section,
		body.Content,
		body.Reason,
	)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if errors.Is(err, agent.ErrCoreMemoryWorkingLayerMissing) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "agent has no working layer for core memory")
		return
	}
	if err != nil {
		if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		}
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	var updatedAt any = nil
	if detail.UpdatedAt != nil {
		updatedAt = detail.UpdatedAt.UTC().Format(timeRFC3339Nano)
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"sections":       detail.Sections,
			"section_order":  detail.SectionOrder,
			"section_tokens": detail.SectionTokens,
			"token_count":    detail.TokenCount,
			"max_tokens":     detail.MaxTokens,
			"updated_at":     updatedAt,
		},
	})
}

func (h *Agents) RollbackCoreMemory(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	var body rollbackCoreMemoryBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	detail, err := h.svc.RollbackCoreMemory(r.Context(), aid, p.UserID, body.UserID, body.SnapshotKey, body.Reason)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if errors.Is(err, agent.ErrCoreMemoryWorkingLayerMissing) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "agent has no working layer for core memory")
		return
	}
	if err != nil {
		if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		}
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	var updatedAt any = nil
	if detail.UpdatedAt != nil {
		updatedAt = detail.UpdatedAt.UTC().Format(timeRFC3339Nano)
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"sections":       detail.Sections,
			"section_order":  detail.SectionOrder,
			"section_tokens": detail.SectionTokens,
			"token_count":    detail.TokenCount,
			"max_tokens":     detail.MaxTokens,
			"updated_at":     updatedAt,
		},
	})
}

func (h *Agents) CoreMemoryAudit(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	scopeUserID := strings.TrimSpace(r.URL.Query().Get("user_id"))
	if scopeUserID == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "user_id query param is required")
		return
	}
	action := strings.TrimSpace(r.URL.Query().Get("action"))
	limit := 120
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		if n, parseErr := strconv.Atoi(v); parseErr == nil && n > 0 && n <= 500 {
			limit = n
		}
	}
	rows, err := h.svc.CoreMemoryAudit(r.Context(), aid, p.UserID, scopeUserID, action, limit)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if errors.Is(err, agent.ErrCoreMemoryWorkingLayerMissing) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "agent has no working layer for core memory")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		out = append(out, map[string]any{
			"id":               row.ID.String(),
			"actor":            row.Actor,
			"action":           row.Action,
			"target_kind":      row.TargetKind,
			"rationale":        row.Rationale,
			"created_at":       row.CreatedAt.UTC().Format(timeRFC3339Nano),
			"payload":          row.Payload,
			"section":          row.Section,
			"before":           row.Before,
			"after":            row.After,
			"snapshot_key":     row.SnapshotKey,
			"pre_snapshot_key": row.PreSnapshotKey,
		})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}
