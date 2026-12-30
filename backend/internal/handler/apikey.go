package handler

import (
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/config"
	"github.com/n8node/maas/backend/internal/models"
	"github.com/n8node/maas/backend/internal/repository"
)

type APIKeys struct {
	cfg       *config.Config
	repo      *repository.APIKeyRepo
	prefixLen int
}

func NewAPIKeys(cfg *config.Config, repo *repository.APIKeyRepo) *APIKeys {
	return &APIKeys{cfg: cfg, repo: repo, prefixLen: 16}
}

type createKeyReq struct {
	Name        string   `json:"name"`
	Permissions []string `json:"permissions,omitempty"`
}

type updateKeyReq struct {
	Name        *string   `json:"name"`
	Permissions *[]string `json:"permissions,omitempty"`
}

type apiKeyRow struct {
	ID          string   `json:"id"`
	Name        string   `json:"name"`
	KeyPrefix   string   `json:"key_prefix"`
	Permissions []string `json:"permissions,omitempty"`
	CreatedAt   string   `json:"created_at"`
	LastUsedAt  *string  `json:"last_used_at,omitempty"`
}

const timeRFC3339Nano = "2006-01-02T15:04:05.999999999Z07:00"

// List godoc
// @Summary List API keys
// @Tags api-keys
// @Security BearerAuth
// @Produce json
// @Success 200 {object} APIKeysListResponse
// @Failure 401 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /api-keys [get]
// @Description Lists personal keys by default. In an organization workspace, send X-Organization-ID with a dashboard JWT to list organization-owned keys.
func (h *APIKeys) List(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var keys []models.APIKey
	var err error
	organizationID, err := requestedOrganizationID(r, p)
	if err != nil {
		status, code := http.StatusBadRequest, "INVALID_WORKSPACE"
		if p.OrganizationID != nil {
			status, code = http.StatusForbidden, "WORKSPACE_MISMATCH"
		}
		WriteError(w, status, code, "invalid organization workspace")
		return
	}
	if organizationID != nil {
		if p.APIKey {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", "API keys cannot manage API keys")
			return
		}
		allowed, err := h.repo.CanManageOrganization(r.Context(), *organizationID, p.UserID)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "authorization check failed")
			return
		}
		if !allowed {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization owner or admin permission is required")
			return
		}
		keys, err = h.repo.ListByOrganization(r.Context(), *organizationID)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "list failed")
			return
		}
	} else {
		keys, err = h.repo.ListByUser(r.Context(), p.UserID)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "list failed")
			return
		}
	}
	out := make([]apiKeyRow, 0, len(keys))
	for _, k := range keys {
		out = append(out, apiKeyToPublic(k))
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"api_keys": out}})
}

// Create godoc
// @Summary Create API key
// @Tags api-keys
// @Security BearerAuth
// @Accept json
// @Produce json
// @Param request body createKeyReq true "Create API key payload"
// @Success 201 {object} APIKeyCreateResponse
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Description Creates a personal key by default or an organization-owned key when X-Organization-ID selects an organization workspace. Organization keys accept an optional permissions array; the full key is returned only once.
// @Router /api-keys [post]
func (h *APIKeys) Create(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var req createKeyReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	req.Name = strings.TrimSpace(req.Name)
	if len(req.Name) < 1 || len(req.Name) > 128 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "name must be 1–128 characters")
		return
	}
	permissions := req.Permissions
	if req.Permissions != nil && len(permissions) == 0 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "at least one permission is required")
		return
	}
	if len(permissions) > 0 {
		if err := validateAPIKeyPermissions(permissions); err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
			return
		}
	}
	fullKey, prefix, err := generateAPIKey(h.prefixLen)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not generate key")
		return
	}
	if h.cfg.APIKeySalt == "" {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "API_KEY_SALT is not configured")
		return
	}
	if p.APIKey {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "API keys cannot create API keys")
		return
	}
	organizationID, err := requestedOrganizationID(r, p)
	if err != nil {
		status, code := http.StatusBadRequest, "INVALID_WORKSPACE"
		if p.OrganizationID != nil {
			status, code = http.StatusForbidden, "WORKSPACE_MISMATCH"
		}
		WriteError(w, status, code, "invalid organization workspace")
		return
	}
	if organizationID != nil {
		allowed, err := h.repo.CanManageOrganization(r.Context(), *organizationID, p.UserID)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "authorization check failed")
			return
		}
		if !allowed {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization owner or admin permission is required")
			return
		}
	}
	hash := auth.HashAPIKey(h.cfg.APIKeySalt, fullKey)
	var k *models.APIKey
	if organizationID != nil {
		k, err = h.repo.CreateOwned(r.Context(), nil, organizationID, p.UserID, req.Name, hash, prefix, permissions)
	} else {
		k, err = h.repo.Create(r.Context(), p.UserID, req.Name, hash, prefix, []string{"*"})
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not save api key")
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{
		"data": map[string]any{
			"api_key": map[string]any{
				"id":          k.ID.String(),
				"name":        k.Name,
				"key":         fullKey,
				"key_prefix":  k.KeyPrefix,
				"permissions": k.Permissions,
				"created_at":  k.CreatedAt.UTC().Format(timeRFC3339Nano),
				"warning":     "store this key securely; it will not be shown again",
			},
		},
	})
}

// Update godoc
// @Summary Update API key name and permissions
// @Tags api-keys
// @Security BearerAuth
// @Accept json
// @Param id path string true "API key ID"
// @Param request body updateKeyReq true "Updated API key name"
// @Success 204 {string} string "No Content"
// @Router /api-keys/{id} [patch]
func (h *APIKeys) Update(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	if p.APIKey {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "API keys cannot manage API keys")
		return
	}
	if p.OrganizationID != nil {
		if _, err := requestedOrganizationID(r, p); err != nil {
			WriteError(w, http.StatusForbidden, "WORKSPACE_MISMATCH", "request workspace does not match the authenticated organization")
			return
		}
	}
	keyID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var req updateKeyReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil || (req.Name == nil && req.Permissions == nil) {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "name or permissions are required")
		return
	}
	var name string
	if req.Name != nil {
		name = strings.TrimSpace(*req.Name)
		if len(name) < 1 || len(name) > 128 {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "name must be 1–128 characters")
			return
		}
	}
	permissions := []string(nil)
	if req.Permissions != nil {
		permissions = *req.Permissions
		if err := validateAPIKeyPermissions(permissions); err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
			return
		}
	}
	organizationID, err := requestedOrganizationID(r, p)
	if err != nil {
		status, code := http.StatusBadRequest, "INVALID_WORKSPACE"
		if p.OrganizationID != nil {
			status, code = http.StatusForbidden, "WORKSPACE_MISMATCH"
		}
		WriteError(w, status, code, "invalid organization workspace")
		return
	}
	var updated bool
	if organizationID != nil {
		allowed, err := h.repo.CanManageOrganization(r.Context(), *organizationID, p.UserID)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "authorization check failed")
			return
		}
		if !allowed {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization owner or admin permission is required")
			return
		}
		updated, err = h.repo.KeyBelongsToOrganization(r.Context(), *organizationID, keyID)
		if err != nil || !updated {
			if err != nil {
				WriteError(w, http.StatusInternalServerError, "INTERNAL", "update failed")
			} else {
				WriteError(w, http.StatusNotFound, "NOT_FOUND", "api key not found")
			}
			return
		}
		updated = false
		if req.Name != nil {
			updated, err = h.repo.RenameByOrganization(r.Context(), *organizationID, keyID, name)
		}
		if err == nil && req.Permissions != nil {
			permissionUpdated, permissionErr := h.repo.SetPermissions(r.Context(), *organizationID, keyID, permissions)
			if permissionErr != nil {
				err = permissionErr
			} else {
				updated = updated || permissionUpdated
			}
		}
	} else {
		if req.Permissions != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "permissions can only be managed for organization keys")
			return
		}
		updated, err = h.repo.RenameByUser(r.Context(), p.UserID, keyID, name)
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "update failed")
		return
	}
	if !updated {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "api key not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Delete godoc
// @Summary Revoke API key
// @Tags api-keys
// @Security BearerAuth
// @Param id path string true "API key ID"
// @Success 204 {string} string "No Content"
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 404 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /api-keys/{id} [delete]
func (h *APIKeys) Delete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	idStr := chi.URLParam(r, "id")
	keyID, err := uuid.Parse(idStr)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	if p.APIKey {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "API keys cannot manage API keys")
		return
	}
	organizationID, err := requestedOrganizationID(r, p)
	if err != nil {
		status, code := http.StatusBadRequest, "INVALID_WORKSPACE"
		if p.OrganizationID != nil {
			status, code = http.StatusForbidden, "WORKSPACE_MISMATCH"
		}
		WriteError(w, status, code, "invalid organization workspace")
		return
	}
	var okDel bool
	if organizationID != nil {
		allowed, err := h.repo.CanManageOrganization(r.Context(), *organizationID, p.UserID)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "authorization check failed")
			return
		}
		if !allowed {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization owner or admin permission is required")
			return
		}
		okDel, err = h.repo.DeleteByOrganization(r.Context(), *organizationID, keyID)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "delete failed")
			return
		}
	} else {
		okDel, err = h.repo.Delete(r.Context(), p.UserID, keyID)
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "delete failed")
			return
		}
	}
	if !okDel {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "api key not found")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func validateAPIKeyPermissions(permissions []string) error {
	allowed := map[string]bool{"*": true, "memory:read": true, "memory:write": true, "agents:read": true, "agents:write": true, "files:read": true, "files:write": true, "billing:read": true, "billing:write": true, "llm:read": true, "llm:write": true, "webhooks:manage": true}
	if len(permissions) == 0 {
		return errors.New("at least one permission is required")
	}
	seen := make(map[string]bool, len(permissions))
	for _, permission := range permissions {
		if !allowed[permission] || seen[permission] {
			return errors.New("unsupported or duplicate permission")
		}
		seen[permission] = true
	}
	return nil
}

func requestedOrganizationID(r *http.Request, p *auth.Principal) (*uuid.UUID, error) {
	if p.OrganizationID != nil {
		if rawID := strings.TrimSpace(r.Header.Get("X-Organization-ID")); rawID != "" {
			requestedID, err := uuid.Parse(rawID)
			if err != nil || requestedID != *p.OrganizationID {
				return nil, errors.New("workspace mismatch")
			}
		}
		return p.OrganizationID, nil
	}
	if rawID := strings.TrimSpace(r.Header.Get("X-Organization-ID")); rawID != "" {
		organizationID, err := uuid.Parse(rawID)
		if err != nil {
			return nil, err
		}
		return &organizationID, nil
	}
	return nil, nil
}

func apiKeyToPublic(k models.APIKey) apiKeyRow {
	var last *string
	if k.LastUsedAt != nil {
		s := k.LastUsedAt.UTC().Format(timeRFC3339Nano)
		last = &s
	}
	return apiKeyRow{
		ID:          k.ID.String(),
		Name:        k.Name,
		KeyPrefix:   k.KeyPrefix,
		Permissions: k.Permissions,
		CreatedAt:   k.CreatedAt.UTC().Format(timeRFC3339Nano),
		LastUsedAt:  last,
	}
}

func generateAPIKey(prefixLen int) (fullKey, prefix string, err error) {
	if prefixLen < 8 {
		return "", "", errors.New("prefix too short")
	}
	raw := make([]byte, 32)
	if _, err := rand.Read(raw); err != nil {
		return "", "", err
	}
	enc := base64.RawURLEncoding.EncodeToString(raw)
	fullKey = "mnq_" + enc
	if len(fullKey) < prefixLen {
		return "", "", errors.New("generated key too short")
	}
	prefix = fullKey[:prefixLen]
	return fullKey, prefix, nil
}
