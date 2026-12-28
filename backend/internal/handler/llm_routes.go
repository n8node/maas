package handler

import (
	"encoding/json"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/llm"
	"github.com/n8node/maas/backend/internal/repository"
)

type LLMRoutes struct {
	repo *repository.LLMProviderRegistryRepo
}

func NewLLMRoutes(repo *repository.LLMProviderRegistryRepo) *LLMRoutes { return &LLMRoutes{repo: repo} }

type routeRequest struct {
	ScopeType          string     `json:"scope_type"`
	ScopeID            *uuid.UUID `json:"scope_id"`
	Operation          string     `json:"operation"`
	ProviderID         uuid.UUID  `json:"provider_id"`
	ModelID            uuid.UUID  `json:"model_id"`
	FallbackProviderID *uuid.UUID `json:"fallback_provider_id"`
	FallbackModelID    *uuid.UUID `json:"fallback_model_id"`
	ProxyID            *uuid.UUID `json:"proxy_id"`
}

func (h *LLMRoutes) List(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	scopeType, scopeID, err := providerScope(r, p.UserID)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	if scopeType == "platform" && p.Role != "superadmin" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin permission is required")
		return
	}
	items, err := h.repo.ListRoutes(r.Context(), scopeType, scopeID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list model routing")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": items})
}

func (h *LLMRoutes) Save(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut && r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body routeRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON body")
		return
	}
	if !llm.Operation(strings.TrimSpace(body.Operation)).Valid() {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "unsupported LLM operation")
		return
	}
	scopeType, scopeID, err := providerScopeForRequest(body.ScopeType, body.ScopeID, p.UserID)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	if scopeType == "platform" && p.Role != "superadmin" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin permission is required")
		return
	}
	if scopeType == "organization" && (scopeID == nil || (p.Role != "superadmin" && !h.repo.IsOrganizationAdmin(r.Context(), *scopeID, p.UserID))) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization owner or admin permission is required")
		return
	}
	if err := h.repo.SaveRoute(r.Context(), repository.LLMRouteInput{ScopeType: scopeType, ScopeID: scopeID, Operation: body.Operation, ProviderID: body.ProviderID, ModelID: body.ModelID, FallbackProviderID: body.FallbackProviderID, FallbackModelID: body.FallbackModelID, ProxyID: body.ProxyID}); err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"saved": true}})
}

func (h *LLMRoutes) Delete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	scopeType, scopeID, err := providerScope(r, p.UserID)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	if scopeType == "platform" && p.Role != "superadmin" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin permission is required")
		return
	}
	if err := h.repo.DeleteRoute(r.Context(), scopeType, scopeID, chi.URLParam(r, "operation")); err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"deleted": true}})
}
