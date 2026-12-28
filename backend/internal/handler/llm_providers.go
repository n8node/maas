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
	"github.com/n8node/maas/backend/internal/resource"
	"github.com/n8node/maas/backend/internal/usersecrets"
)

// LLMProviders exposes the additive provider registry and server-side provider checks.
type LLMProviders struct {
	repo   *repository.LLMProviderRegistryRepo
	cipher *usersecrets.Cipher
}

func NewLLMProviders(repo *repository.LLMProviderRegistryRepo, cipher *usersecrets.Cipher) *LLMProviders {
	return &LLMProviders{repo: repo, cipher: cipher}
}

type providerCreateRequest struct {
	ScopeType    string            `json:"scope_type"`
	ScopeID      *uuid.UUID        `json:"scope_id"`
	DisplayName  string            `json:"display_name"`
	ProviderType string            `json:"provider_type"`
	BaseURL      string            `json:"base_url"`
	APIKey       string            `json:"api_key"`
	AuthConfig   map[string]string `json:"auth_config"`
	ProxyID      *uuid.UUID        `json:"proxy_id"`
}

func (h *LLMProviders) ListProxies(w http.ResponseWriter, r *http.Request) {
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
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin permission is required for platform proxies")
		return
	}
	items, err := h.repo.ListProxies(r.Context(), scopeType, scopeID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list LLM proxies")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": items})
}

func (h *LLMProviders) List(w http.ResponseWriter, r *http.Request) {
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
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin permission is required for platform providers")
		return
	}
	items, err := h.repo.ListProviders(r.Context(), scopeType, scopeID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list LLM providers")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": items})
}

func (h *LLMProviders) CreateProxy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	if h.cipher == nil {
		WriteError(w, http.StatusServiceUnavailable, "UNAVAILABLE", "LLM secret encryption is not available")
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body struct {
		ScopeType   string     `json:"scope_type"`
		ScopeID     *uuid.UUID `json:"scope_id"`
		DisplayName string     `json:"display_name"`
		Protocol    string     `json:"protocol"`
		Host        string     `json:"host"`
		Port        int        `json:"port"`
		Username    string     `json:"username"`
		Password    string     `json:"password"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON body")
		return
	}
	scopeType, scopeID, err := providerScopeForRequest(body.ScopeType, body.ScopeID, p.UserID)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	if scopeType == "platform" && p.Role != "superadmin" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin permission is required for platform proxies")
		return
	}
	var userEnc, passEnc []byte
	if body.Username != "" {
		userEnc, err = h.cipher.Encrypt([]byte(body.Username))
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not encrypt proxy credentials")
			return
		}
	}
	if body.Password != "" {
		passEnc, err = h.cipher.Encrypt([]byte(body.Password))
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not encrypt proxy credentials")
			return
		}
	}
	item, err := h.repo.CreateProxy(r.Context(), scopeType, scopeID, strings.TrimSpace(body.DisplayName), strings.ToLower(strings.TrimSpace(body.Protocol)), strings.TrimSpace(body.Host), body.Port, userEnc, passEnc)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "could not save proxy")
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": item})
}

func (h *LLMProviders) Create(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	if h.cipher == nil {
		WriteError(w, http.StatusServiceUnavailable, "UNAVAILABLE", "LLM secret encryption is not available")
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body providerCreateRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON body")
		return
	}
	scopeType, scopeID, err := providerScopeForRequest(body.ScopeType, body.ScopeID, p.UserID)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	if scopeType == "platform" && p.Role != "superadmin" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin permission is required for platform providers")
		return
	}
	if scopeType == "organization" && (scopeID == nil || (p.Role != "superadmin" && !h.repo.IsOrganizationAdmin(r.Context(), *scopeID, p.UserID))) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization owner or admin permission is required")
		return
	}
	if scopeType != "platform" && strings.TrimSpace(body.APIKey) == "" && len(body.AuthConfig) == 0 {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "credentials are required when creating a provider")
		return
	}
	name := strings.TrimSpace(body.DisplayName)
	providerType := llm.NormalizeProviderType(body.ProviderType)
	if name == "" || providerType == "" {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "display_name and provider_type are required")
		return
	}
	var authEnc, extraEnc []byte
	if strings.TrimSpace(body.APIKey) != "" || len(body.AuthConfig) > 0 {
		config := map[string]any{"api_key": strings.TrimSpace(body.APIKey), "auth_config": body.AuthConfig}
		raw, _ := json.Marshal(config)
		var encErr error
		authEnc, encErr = h.cipher.Encrypt(raw)
		if encErr != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not encrypt provider credentials")
			return
		}
	}
	item, err := h.repo.CreateProvider(r.Context(), scopeType, scopeID, name, string(providerType), body.BaseURL, authEnc, extraEnc, body.ProxyID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not save LLM provider")
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": item})
}

func (h *LLMProviders) Models(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	providerID, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "providerId")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid provider id")
		return
	}
	if !h.repo.CanAccessProvider(r.Context(), providerID, p.UserID, p.Role) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "provider not found")
		return
	}
	items, err := h.repo.ListModels(r.Context(), providerID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list provider models")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": items})
}

type manualModelRequest struct {
	ModelID             string           `json:"model_id"`
	DisplayName         string           `json:"display_name"`
	Capabilities        []llm.Capability `json:"capabilities"`
	EmbeddingDimensions *int             `json:"embedding_dimensions"`
}

func (h *LLMProviders) AddModel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	providerID, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "providerId")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid provider id")
		return
	}
	if !h.repo.CanAccessProvider(r.Context(), providerID, p.UserID, p.Role) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "provider not found")
		return
	}
	var body manualModelRequest
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON body")
		return
	}
	for _, capability := range body.Capabilities {
		if !capability.Valid() {
			WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "unsupported model capability")
			return
		}
	}
	item, err := h.repo.SaveManualModel(r.Context(), providerID, body.ModelID, body.DisplayName, body.Capabilities, body.EmbeddingDimensions)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": item})
}

func providerScope(r *http.Request, userID uuid.UUID) (string, *uuid.UUID, error) {
	scope := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("scope_type")))
	if scope == "" {
		scope = "user"
	}
	if scope == "platform" {
		return "platform", nil, nil
	}
	if scope == "user" {
		return "user", &userID, nil
	}
	if scope == "organization" {
		if active, ok := resource.ScopeFromContext(r.Context()); ok && active.OwnerType == resource.OwnerOrganization {
			return "organization", &active.OwnerID, nil
		}
		return "", nil, &scopeError{"organization scope requires an active organization workspace"}
	}
	return "", nil, &scopeError{"unsupported provider scope"}
}

func providerScopeForRequest(scope string, id *uuid.UUID, userID uuid.UUID) (string, *uuid.UUID, error) {
	scope = strings.ToLower(strings.TrimSpace(scope))
	if scope == "" {
		scope = "user"
	}
	if scope == "platform" {
		return "platform", nil, nil
	}
	if scope == "user" {
		return "user", &userID, nil
	}
	if scope == "organization" && id != nil {
		return scope, id, nil
	}
	return "", nil, &scopeError{"organization scope requires scope_id"}
}

type scopeError struct{ message string }

func (e *scopeError) Error() string { return e.message }
