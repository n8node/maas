package handler

import (
	"encoding/json"
	"fmt"
	"net/http"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/llm"
	"github.com/n8node/maas/backend/internal/llmproxy"
	"github.com/n8node/maas/backend/internal/openrouter"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/usersecrets"
)

type LLMRoutes struct {
	repo   *repository.LLMProviderRegistryRepo
	cipher *usersecrets.Cipher
}

func NewLLMRoutes(repo *repository.LLMProviderRegistryRepo, cipher *usersecrets.Cipher) *LLMRoutes {
	return &LLMRoutes{repo: repo, cipher: cipher}
}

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
	if scopeType == "organization" && body.ProxyID != nil {
		proxy, _, proxyErr := h.repo.GetProxy(r.Context(), *body.ProxyID)
		if proxyErr != nil || proxy == nil || proxy.ScopeType != scopeType || proxy.ScopeID == nil || *proxy.ScopeID != *scopeID {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", "proxy is not available for this scope")
			return
		}
	}
	if body.ProxyID != nil && !h.repo.CanAccessProxy(r.Context(), *body.ProxyID, p.UserID, p.Role) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "proxy is not available for this scope")
		return
	}
	if scopeType == "user" && body.ProxyID != nil {
		allowed, entitlementErr := h.repo.UserPersonalProxyAllowed(r.Context(), p.UserID)
		if entitlementErr != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not verify personal proxy entitlement")
			return
		}
		if !allowed {
			WriteError(w, http.StatusForbidden, "ENTITLEMENT_REQUIRED", "personal proxy is not included in your current plan")
			return
		}
	}
	if err := h.repo.SaveRoute(r.Context(), repository.LLMRouteInput{ScopeType: scopeType, ScopeID: scopeID, Operation: body.Operation, ProviderID: body.ProviderID, ModelID: body.ModelID, FallbackProviderID: body.FallbackProviderID, FallbackModelID: body.FallbackModelID, ProxyID: body.ProxyID}); err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"saved": true}})
}

type routeTestResponse struct {
	OK           bool              `json:"ok"`
	Operation    string            `json:"operation"`
	Provider     string            `json:"provider"`
	Model        string            `json:"model"`
	ProxyEnabled bool              `json:"proxy_enabled"`
	ProxyID      *uuid.UUID        `json:"proxy_id,omitempty"`
	LatencyMS    int64             `json:"latency_ms"`
	Validation   map[string]string `json:"validation,omitempty"`
	Message      string            `json:"message"`
}

func (h *LLMRoutes) Test(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	principal, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body struct {
		ScopeType  string     `json:"scope_type"`
		ScopeID    *uuid.UUID `json:"scope_id"`
		Operation  string     `json:"operation"`
		ProviderID uuid.UUID  `json:"provider_id"`
		ModelID    uuid.UUID  `json:"model_id"`
		ProxyID    *uuid.UUID `json:"proxy_id"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON body")
		return
	}
	operation := llm.Operation(strings.TrimSpace(body.Operation))
	if !operation.Valid() {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "unsupported LLM operation")
		return
	}
	scopeType, scopeID, err := providerScopeForRequest(body.ScopeType, body.ScopeID, principal.UserID)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	if scopeType == "platform" && principal.Role != "superadmin" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin permission is required")
		return
	}
	if scopeType == "organization" && (scopeID == nil || (principal.Role != "superadmin" && !h.repo.IsOrganizationAdmin(r.Context(), *scopeID, principal.UserID))) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization owner or admin permission is required")
		return
	}
	if scopeType == "user" && body.ProxyID != nil {
		allowed, entitlementErr := h.repo.UserPersonalProxyAllowed(r.Context(), principal.UserID)
		if entitlementErr != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not verify personal proxy entitlement")
			return
		}
		if !allowed {
			WriteError(w, http.StatusForbidden, "ENTITLEMENT_REQUIRED", "personal proxy is not included in your current plan")
			return
		}
	}
	if body.ProxyID != nil && !h.repo.CanAccessProxy(r.Context(), *body.ProxyID, principal.UserID, principal.Role) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "proxy is not available for this scope")
		return
	}
	route, err := h.repo.GetRouteCandidateForTestWithProxy(r.Context(), scopeType, scopeID, string(operation), body.ProviderID, body.ModelID, body.ProxyID)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	result := routeTestResponse{Operation: string(operation), ProxyID: body.ProxyID, Validation: map[string]string{"capability": "pending", "provider": "pending", "model": "pending", "proxy": "not configured"}}
	if route == nil {
		result.Message = "selected provider/model is not available in the selected scope"
		result.Validation["provider"] = "provider or model not found in selected scope"
		result.Validation["model"] = "candidate must belong to the selected provider"
		result.Validation["route"] = "candidate lookup failed"
		WriteJSON(w, http.StatusOK, map[string]any{"data": result})
		return
	}
	if route.ProxyID != nil {
		if !h.repo.CanAccessProxy(r.Context(), *route.ProxyID, principal.UserID, principal.Role) {
			result.Message = "proxy is not available for this scope"
			result.Validation["proxy"] = "candidate is not accessible"
			WriteJSON(w, http.StatusOK, map[string]any{"data": result})
			return
		}
		if _, err := h.proxyConfig(r, *route.ProxyID, principal, route.ScopeType, route.ScopeID); err != nil {
			result.Message = err.Error()
			result.Validation["proxy"] = "unavailable"
			WriteJSON(w, http.StatusOK, map[string]any{"data": result})
			return
		}
	}
	result.Provider = route.ProviderType
	result.Model = route.Model
	result.Validation["provider"] = "candidate belongs to selected scope"
	result.Validation["model"] = "candidate belongs to selected provider and scope"
	if err := llm.ValidateRouting(string(operation), route.Capabilities); err != nil {
		result.Validation["capability"] = err.Error()
		result.Message = err.Error()
		WriteJSON(w, http.StatusOK, map[string]any{"data": result})
		return
	}
	if !route.ProviderEnabled || !route.ModelEnabled {
		result.Message = "provider or model is disabled"
		result.Validation["provider"] = fmt.Sprintf("provider_enabled=%t", route.ProviderEnabled)
		result.Validation["model"] = fmt.Sprintf("model_enabled=%t", route.ModelEnabled)
		WriteJSON(w, http.StatusOK, map[string]any{"data": result})
		return
	}
	if h.cipher == nil {
		result.Message = "provider credentials are unavailable"
		result.Validation["provider"] = "credential encryption unavailable"
		WriteJSON(w, http.StatusOK, map[string]any{"data": result})
		return
	}
	credentials, ok := decryptRouteCredentials(h.cipher, route.AuthConfigEnc, llm.NormalizeProviderType(route.ProviderType))
	if !ok {
		result.Message = "provider credentials are unavailable"
		result.Validation["provider"] = "credentials not saved"
		WriteJSON(w, http.StatusOK, map[string]any{"data": result})
		return
	}
	var proxyConfig *llmproxy.Config
	if body.ProxyID != nil {
		if !h.repo.CanAccessProxy(r.Context(), *body.ProxyID, principal.UserID, principal.Role) {
			result.Message = "proxy is not available for this scope"
			result.Validation["proxy"] = "candidate is not accessible"
			WriteJSON(w, http.StatusOK, map[string]any{"data": result})
			return
		}
		proxyConfig, err = h.proxyConfig(r, *body.ProxyID, principal, route.ScopeType, route.ScopeID)
		if err != nil {
			result.Message = err.Error()
			result.Validation["proxy"] = "unavailable"
			WriteJSON(w, http.StatusOK, map[string]any{"data": result})
			return
		}
		result.ProxyEnabled = true
		result.Validation["proxy"] = "enabled"
	}
	client, err := llmproxy.NewHTTPClient(r.Context(), proxyConfig, 20*time.Second)
	if err != nil {
		result.Message = "could not configure HTTP client"
		result.Validation["proxy"] = "invalid configuration"
		WriteJSON(w, http.StatusOK, map[string]any{"data": result})
		return
	}
	// Test embeddings with the same client and vector width used by file ingestion.
	start := time.Now()
	if operation == llm.OperationEmbeddings || operation == llm.OperationSearchIndexing {
		embedder := openrouter.NewEmbeddingClientRaw(route.BaseURL, credentials["api_key"], route.Model, openrouter.DefaultEmbedDim())
		embedder.HTTP = client
		_, err = embedder.Embed(r.Context(), []string{"route test"})
	} else {
		err = llm.NewHTTPAdapter(llm.NormalizeProviderType(route.ProviderType), route.BaseURL, credentials, client).TestOperation(r.Context(), operation, route.Model, route.EmbeddingDimensions)
	}
	result.LatencyMS = time.Since(start).Milliseconds()
	result.OK = err == nil
	if err != nil {
		result.Message = sanitizeProviderError(err)
		result.Validation["operation"] = result.Message
	} else {
		var fallbackProviderID, fallbackModelID *uuid.UUID
		existingRoutes, listErr := h.repo.ListRoutes(r.Context(), scopeType, scopeID)
		if listErr == nil {
			for _, existing := range existingRoutes {
				if existing.Operation == string(operation) {
					fallbackProviderID = existing.FallbackProviderID
					fallbackModelID = existing.FallbackModelID
					break
				}
			}
		}
		if listErr != nil {
			err = listErr
		} else {
			err = h.repo.SaveRoute(r.Context(), repository.LLMRouteInput{
				ScopeType:          scopeType,
				ScopeID:            scopeID,
				Operation:          string(operation),
				ProviderID:         route.ProviderID,
				ModelID:            route.ModelID,
				FallbackProviderID: fallbackProviderID,
				FallbackModelID:    fallbackModelID,
				ProxyID:            route.ProxyID,
			})
		}
		if err != nil {
			result.OK = false
			result.Message = "route verified but could not save the selected route"
			result.Validation["save"] = err.Error()
		} else {
			result.Message = "route verified and saved"
			result.Validation["operation"] = "valid"
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": result})
}

func decryptRouteCredentials(cipher *usersecrets.Cipher, raw []byte, provider llm.ProviderType) (llm.Credentials, bool) {
	if cipher == nil || len(raw) == 0 {
		return nil, false
	}
	plain, err := cipher.Decrypt(raw)
	if err != nil {
		return nil, false
	}
	var saved map[string]any
	if json.Unmarshal(plain, &saved) != nil {
		return nil, false
	}
	out := llm.Credentials{}
	for key, value := range saved {
		if key == "auth_config" {
			if nested, ok := value.(map[string]any); ok {
				for nestedKey, nestedValue := range nested {
					if text, ok := nestedValue.(string); ok {
						out[nestedKey] = text
					}
				}
			}
		} else if text, ok := value.(string); ok {
			out[key] = text
		}
	}
	return out, llm.ValidateCredentials(provider, out) == nil
}

func (h *LLMRoutes) proxyConfig(r *http.Request, proxyID uuid.UUID, principal *auth.Principal, expectedScopeType string, expectedScopeID *uuid.UUID) (*llmproxy.Config, error) {
	if !h.repo.CanAccessProxy(r.Context(), proxyID, principal.UserID, principal.Role) {
		return nil, fmt.Errorf("proxy is not available for this scope")
	}
	item, secret, err := h.repo.GetProxy(r.Context(), proxyID)
	if err != nil || item == nil || !item.Enabled {
		return nil, fmt.Errorf("proxy is unavailable")
	}
	if item.ScopeType != expectedScopeType || (item.ScopeID == nil) != (expectedScopeID == nil) || item.ScopeID != nil && expectedScopeID != nil && *item.ScopeID != *expectedScopeID {
		return nil, fmt.Errorf("proxy does not belong to the selected scope")
	}
	username, _ := h.cipher.Decrypt(secret.Username)
	password, _ := h.cipher.Decrypt(secret.Password)
	fallback := &llmproxy.Config{Protocol: item.Protocol, Host: item.Host, Port: item.Port, Username: string(username), Password: string(password), AutoFailover: item.AutoFailover}
	var urls []string
	if raw, decryptErr := h.cipher.Decrypt(secret.URLs); decryptErr == nil {
		_ = json.Unmarshal(raw, &urls)
	}
	var activeURL string
	if raw, decryptErr := h.cipher.Decrypt(secret.ActiveURL); decryptErr == nil {
		activeURL = strings.TrimSpace(string(raw))
	}
	configs, err := llmproxy.ProxyConfigs(urls, activeURL, fallback)
	if err != nil {
		return nil, err
	}
	if len(configs) > 0 {
		fallback.ProxyURLs = urls
		fallback.ActiveURL = activeURL
	}
	return fallback, nil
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
