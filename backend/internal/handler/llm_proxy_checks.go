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
	"github.com/n8node/maas/backend/internal/llmproxy"
)

type proxyCheckResult struct {
	OK        bool   `json:"ok"`
	Message   string `json:"message"`
	LatencyMS int64  `json:"latency_ms"`
}

func (h *LLMProviders) CheckProxy(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	principal, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "proxyId")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid proxy id")
		return
	}
	if !h.repo.CanAccessProxy(r.Context(), id, principal.UserID, principal.Role) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "proxy not found")
		return
	}
	item, secret, err := h.repo.GetProxy(r.Context(), id)
	if err != nil || item == nil {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "proxy not found")
		return
	}
	if !item.Enabled {
		message := "proxy is disabled"
		_ = h.repo.SaveProxyCheck(r.Context(), id, false, message)
		WriteJSON(w, http.StatusOK, map[string]any{"data": proxyCheckResult{Message: message}})
		return
	}
	if h.cipher == nil {
		WriteError(w, http.StatusServiceUnavailable, "UNAVAILABLE", "proxy credential encryption is unavailable")
		return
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
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", err.Error())
		return
	}
	start := time.Now()
	_, err = llmproxy.RoundTripWithFailover(r.Context(), func() (*http.Request, error) {
		return http.NewRequestWithContext(r.Context(), http.MethodGet, "https://example.com/", nil)
	}, configs, 12*time.Second)
	latency := time.Since(start).Milliseconds()
	if err != nil {
		message := "proxy connection failed"
		_ = h.repo.SaveProxyCheck(r.Context(), id, false, message)
		WriteJSON(w, http.StatusOK, map[string]any{"data": proxyCheckResult{OK: false, Message: message, LatencyMS: latency}})
		return
	}
	message := fmt.Sprintf("proxy connected in %d ms", latency)
	_ = h.repo.SaveProxyCheck(r.Context(), id, true, message)
	WriteJSON(w, http.StatusOK, map[string]any{"data": proxyCheckResult{OK: true, Message: message, LatencyMS: latency}})
}
