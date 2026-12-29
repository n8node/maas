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
	"github.com/n8node/maas/backend/internal/repository"
)

type providerCheckResponse struct {
	OK        bool     `json:"ok"`
	Message   string   `json:"message"`
	LatencyMS int64    `json:"latency_ms"`
	Models    []string `json:"models,omitempty"`
}

func (h *LLMProviders) CheckModel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	principal, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	providerID, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "providerId")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid provider id")
		return
	}
	if !h.repo.CanAccessProvider(r.Context(), providerID, principal.UserID, principal.Role) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "provider not found")
		return
	}
	provider, authRaw, err := h.repo.GetProvider(r.Context(), providerID)
	if err != nil || provider == nil {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "provider not found")
		return
	}
	var body struct {
		Model string `json:"model"`
	}
	_ = json.NewDecoder(r.Body).Decode(&body)
	credentials, ok := h.decryptCredentials(authRaw)
	if !ok {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "provider credentials are not saved")
		return
	}
	proxyConfig, err := h.providerProxyConfig(r, provider, principal)
	if err != nil {
		WriteJSON(w, http.StatusOK, map[string]any{"data": providerCheckResponse{OK: false, Message: err.Error()}})
		return
	}
	client, err := llmproxy.NewHTTPClient(r.Context(), proxyConfig, 20*time.Second)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	start := time.Now()
	err = llm.NewHTTPAdapter(llm.NormalizeProviderType(provider.ProviderType), provider.BaseURL, credentials, client).TestModel(r.Context(), body.Model)
	latency := time.Since(start).Milliseconds()
	result := providerCheckResponse{OK: err == nil, LatencyMS: latency, Message: "selected model verified"}
	if err != nil {
		result.Message = sanitizeProviderError(err)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": result})
}

func (h *LLMProviders) Check(w http.ResponseWriter, r *http.Request) { h.runProviderCheck(w, r, false) }
func (h *LLMProviders) FetchModels(w http.ResponseWriter, r *http.Request) {
	h.runProviderCheck(w, r, true)
}

func (h *LLMProviders) runProviderCheck(w http.ResponseWriter, r *http.Request, fetchModels bool) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	principal, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	providerID, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "providerId")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid provider id")
		return
	}
	if !h.repo.CanAccessProvider(r.Context(), providerID, principal.UserID, principal.Role) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "provider not found")
		return
	}
	provider, authRaw, err := h.repo.GetProvider(r.Context(), providerID)
	if err != nil || provider == nil {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "provider not found")
		return
	}
	if h.cipher == nil || len(authRaw) == 0 {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "provider credentials are not saved")
		return
	}
	plain, err := h.cipher.Decrypt(authRaw)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not decrypt provider credentials")
		return
	}
	var saved map[string]any
	if err := json.Unmarshal(plain, &saved); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "invalid provider credentials")
		return
	}
	credentials := llm.Credentials{}
	for key, value := range saved {
		if key == "auth_config" {
			if nested, ok := value.(map[string]any); ok {
				for nestedKey, nestedValue := range nested {
					if text, ok := nestedValue.(string); ok {
						credentials[nestedKey] = text
					}
				}
			}
		} else if text, ok := value.(string); ok {
			credentials[key] = text
		}
	}
	proxyConfig, err := h.providerProxyConfig(r, provider, principal)
	if err != nil {
		WriteJSON(w, http.StatusOK, map[string]any{"data": providerCheckResponse{OK: false, Message: err.Error()}})
		return
	}
	client, err := llmproxy.NewHTTPClient(r.Context(), proxyConfig, 20*time.Second)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	adapter := llm.NewHTTPAdapter(llm.NormalizeProviderType(provider.ProviderType), provider.BaseURL, credentials, client)
	start := time.Now()
	var message string
	var discovered []llm.DiscoveredModel
	if fetchModels {
		discovered, err = adapter.ListDiscoveredModels(r.Context())
		if err == nil {
			_ = h.repo.SaveDiscoveredModelDetails(r.Context(), provider.ID, discovered)
		}
	} else {
		err = adapter.TestConnection(r.Context())
	}
	latency := time.Since(start).Milliseconds()
	if err != nil {
		message = sanitizeProviderError(err)
		_ = h.repo.SaveProviderCheck(r.Context(), provider.ID, false, message, int(latency))
		WriteJSON(w, http.StatusOK, map[string]any{"data": providerCheckResponse{OK: false, Message: message, LatencyMS: latency}})
		return
	}
	message = "connection verified"
	if fetchModels {
		message = fmt.Sprintf("loaded %d models", len(discovered))
	}
	_ = h.repo.SaveProviderCheck(r.Context(), provider.ID, true, message, int(latency))
	modelIDs := make([]string, 0, len(discovered))
	for _, model := range discovered {
		modelIDs = append(modelIDs, model.ID)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": providerCheckResponse{OK: true, Message: message, LatencyMS: latency, Models: modelIDs}})
}

func (h *LLMProviders) decryptCredentials(raw []byte) (llm.Credentials, bool) {
	if h.cipher == nil || len(raw) == 0 {
		return nil, false
	}
	plain, err := h.cipher.Decrypt(raw)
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
	return out, strings.TrimSpace(out["api_key"]) != ""
}

func (h *LLMProviders) providerProxyConfig(r *http.Request, provider *repository.LLMProviderConfig, principal *auth.Principal) (*llmproxy.Config, error) {
	if provider.ProxyID == nil {
		return nil, nil
	}
	return h.proxyConfig(r, *provider.ProxyID, principal)
}

func (h *LLMProviders) proxyConfig(r *http.Request, proxyID uuid.UUID, principal *auth.Principal) (*llmproxy.Config, error) {
	if !h.repo.CanAccessProxy(r.Context(), proxyID, principal.UserID, principal.Role) {
		return nil, fmt.Errorf("proxy is not available for this scope")
	}
	item, secret, err := h.repo.GetProxy(r.Context(), proxyID)
	if err != nil || item == nil || !item.Enabled {
		return nil, fmt.Errorf("proxy is unavailable")
	}
	if h.cipher == nil {
		return nil, fmt.Errorf("proxy credential encryption is unavailable")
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
	if len(configs) == 0 {
		return fallback, nil
	}
	fallback.ProxyURLs = urls
	fallback.ActiveURL = activeURL
	return fallback, nil
}

func sanitizeProviderError(err error) string {
	if err == nil {
		return ""
	}
	message := strings.TrimSpace(err.Error())
	if message == "" {
		return "provider request failed"
	}
	return message
}
