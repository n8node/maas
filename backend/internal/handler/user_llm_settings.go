package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/usersecrets"
)

type UserLLMSettings struct {
	repo                    *repository.UserLLMSettingsRepo
	cipher                  *usersecrets.Cipher
	secretsKeyUsesDedicated bool // true when USER_LLM_SECRETS_KEY was used (not JWT-derived)
}

func NewUserLLMSettings(repo *repository.UserLLMSettingsRepo, cipher *usersecrets.Cipher, secretsKeyUsesDedicated bool) *UserLLMSettings {
	return &UserLLMSettings{repo: repo, cipher: cipher, secretsKeyUsesDedicated: secretsKeyUsesDedicated}
}

type userLLMPatch struct {
	Mode                  string `json:"mode"`
	Provider              string `json:"provider"`
	BaseURL               string `json:"base_url"`
	ChatModel             string `json:"chat_model"`
	EmbeddingModel        string `json:"embedding_model"`
	ExtractionModel       string `json:"extraction_model"`
	GardenerTriageModel   string `json:"gardener_triage_model"`
	GardenerRefactorModel string `json:"gardener_refactor_model"`
	GardenerModel         string `json:"gardener_model"` // legacy: used as refactor when gardener_refactor_model omitted
	CompilationModel      string `json:"compilation_model"`
	ReflectiveModel       string `json:"reflective_model"`
	AudioModel            string `json:"audio_model"`
	VisionModel           string `json:"vision_model"`
	FallbackToPlatform    *bool  `json:"fallback_to_platform"`
	AlertOnProviderError  *bool  `json:"alert_on_provider_error"`
	APIKey                string `json:"api_key"`
}

func validOpenAICompatibleBaseURL(raw string) bool {
	raw = strings.TrimSpace(raw)
	if raw == "" {
		return false
	}
	u, err := url.Parse(raw)
	if err != nil || u.Scheme == "" || u.Host == "" {
		return false
	}
	if u.Scheme != "http" && u.Scheme != "https" {
		return false
	}
	return true
}

func (h *UserLLMSettings) Get(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	row, err := h.repo.Get(r.Context(), p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load LLM settings")
		return
	}
	secretsOK := h.cipher != nil
	mode := "platform"
	provider := "openai_compatible"
	baseURL := ""
	chat := ""
	emb := ""
	hasKey := false
	var updated string
	if row != nil {
		mode = strings.TrimSpace(row.Mode)
		if mode == "" {
			mode = "platform"
		}
		provider = strings.TrimSpace(row.Provider)
		if provider == "" {
			provider = "openai_compatible"
		}
		baseURL = strings.TrimSpace(row.BaseURL)
		chat = strings.TrimSpace(row.ChatModel)
		emb = strings.TrimSpace(row.EmbeddingModel)
		hasKey = len(row.APIKeyEnc) > 0
		updated = row.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z")
	}
	var extraction, gardenerTriage, gardenerRefactor, gardenerLegacyMirror, compilation, reflective, audio, vision string
	fallbackToPlatform := true
	alertOnProviderError := true
	var lastTestAt string
	var lastTestOK *bool
	var lastTestLatencyMS *int
	if row != nil {
		extraction = strings.TrimSpace(row.ExtractionModel)
		gardenerTriage = strings.TrimSpace(row.GardenerTriageModel)
		gardenerRefactor = strings.TrimSpace(row.GardenerRefactorModel)
		gardenerLegacyMirror = gardenerRefactor
		if gardenerLegacyMirror == "" {
			gardenerLegacyMirror = strings.TrimSpace(row.GardenerModel)
		}
		compilation = strings.TrimSpace(row.CompilationModel)
		reflective = strings.TrimSpace(row.ReflectiveModel)
		audio = strings.TrimSpace(row.AudioModel)
		vision = strings.TrimSpace(row.VisionModel)
		fallbackToPlatform = row.FallbackToPlatform
		alertOnProviderError = row.AlertOnProviderError
		lastTestOK = row.LastTestOK
		lastTestLatencyMS = row.LastTestLatencyMS
		if row.LastTestAt != nil {
			lastTestAt = row.LastTestAt.UTC().Format("2006-01-02T15:04:05Z")
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"mode":                    mode,
			"provider":                provider,
			"base_url":                baseURL,
			"chat_model":              chat,
			"embedding_model":         emb,
			"extraction_model":        extraction,
			"gardener_triage_model":   gardenerTriage,
			"gardener_refactor_model": gardenerRefactor,
			"gardener_model":          gardenerLegacyMirror,
			"compilation_model":       compilation,
			"reflective_model":        reflective,
			"audio_model":             audio,
			"vision_model":            vision,
			"fallback_to_platform":    fallbackToPlatform,
			"alert_on_provider_error": alertOnProviderError,
			"has_api_key":             hasKey,
			"secrets_key_present":     secretsOK,
			"secrets_key_dedicated":   secretsOK && h.secretsKeyUsesDedicated,
			"last_test_ok":            lastTestOK,
			"last_test_latency_ms":    lastTestLatencyMS,
			"last_test_at":            lastTestAt,
			"updated_at":              updated,
		},
	})
}

func (h *UserLLMSettings) Patch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body userLLMPatch
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON body")
		return
	}
	mode := strings.ToLower(strings.TrimSpace(body.Mode))
	if mode != "platform" && mode != "byok" && mode != "registry" {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "mode must be platform, byok, or registry")
		return
	}
	if mode == "platform" || mode == "registry" {
		if err := h.repo.SetMode(r.Context(), p.UserID, mode); err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not update LLM settings")
			return
		}
		h.writeCurrent(w, r.Context(), p.UserID)
		return
	}

	if h.cipher == nil {
		WriteError(w, http.StatusServiceUnavailable, "UNAVAILABLE", "Storing your LLM API key is not available: encryption could not be initialized. Ensure JWT_SECRET is at least 16 characters or set USER_LLM_SECRETS_KEY.")
		return
	}

	base := strings.TrimSpace(body.BaseURL)
	ch := strings.TrimSpace(body.ChatModel)
	em := strings.TrimSpace(body.EmbeddingModel)
	extraction := strings.TrimSpace(body.ExtractionModel)
	gt := strings.TrimSpace(body.GardenerTriageModel)
	gr := strings.TrimSpace(body.GardenerRefactorModel)
	leg := strings.TrimSpace(body.GardenerModel)
	if gr == "" && leg != "" {
		gr = leg
	}
	compilation := strings.TrimSpace(body.CompilationModel)
	reflective := strings.TrimSpace(body.ReflectiveModel)
	audio := strings.TrimSpace(body.AudioModel)
	vision := strings.TrimSpace(body.VisionModel)
	if !validOpenAICompatibleBaseURL(base) {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "base_url must be a valid http(s) URL to an OpenAI-compatible API root")
		return
	}
	if ch == "" {
		ch = "openai/gpt-4o-mini"
	}
	if em == "" {
		em = "openai/text-embedding-3-small"
	}

	prev, err := h.repo.Get(r.Context(), p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load LLM settings")
		return
	}
	key := strings.TrimSpace(body.APIKey)
	var enc []byte
	if key != "" {
		enc, err = h.cipher.Encrypt([]byte(key))
		if err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not encrypt API key")
			return
		}
	} else if prev == nil || len(prev.APIKeyEnc) == 0 {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "api_key is required when enabling byok for the first time")
		return
	}

	prov := strings.TrimSpace(body.Provider)
	if prov == "" {
		prov = "openai_compatible"
	}
	fallbackToPlatform := true
	if body.FallbackToPlatform != nil {
		fallbackToPlatform = *body.FallbackToPlatform
	}
	alertOnProviderError := true
	if body.AlertOnProviderError != nil {
		alertOnProviderError = *body.AlertOnProviderError
	}
	if extraction == "" {
		extraction = ch
	}
	if compilation == "" {
		compilation = ch
	}
	if reflective == "" {
		reflective = ch
	}
	if gr == "" {
		gr = ch
	}
	if err := h.repo.SetBYOKMode(
		r.Context(),
		p.UserID,
		prov,
		base,
		ch,
		em,
		extraction,
		gt,
		gr,
		compilation,
		reflective,
		audio,
		vision,
		fallbackToPlatform,
		alertOnProviderError,
		enc,
	); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not save LLM settings")
		return
	}
	h.writeCurrent(w, r.Context(), p.UserID)
}

func (h *UserLLMSettings) writeCurrent(w http.ResponseWriter, ctx context.Context, userID uuid.UUID) {
	row, err := h.repo.Get(ctx, userID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load LLM settings")
		return
	}
	secretsOK := h.cipher != nil
	mode := "platform"
	provider := "openai_compatible"
	baseURL := ""
	chat := ""
	emb := ""
	hasKey := false
	var updated string
	if row != nil {
		mode = strings.TrimSpace(row.Mode)
		if mode == "" {
			mode = "platform"
		}
		provider = strings.TrimSpace(row.Provider)
		if provider == "" {
			provider = "openai_compatible"
		}
		baseURL = strings.TrimSpace(row.BaseURL)
		chat = strings.TrimSpace(row.ChatModel)
		emb = strings.TrimSpace(row.EmbeddingModel)
		hasKey = len(row.APIKeyEnc) > 0
		updated = row.UpdatedAt.UTC().Format("2006-01-02T15:04:05Z")
	}
	var extraction, gardenerTriage, gardenerRefactor, gardenerLegacyMirror, compilation, reflective, audio, vision string
	fallbackToPlatform := true
	alertOnProviderError := true
	var lastTestAt string
	var lastTestOK *bool
	var lastTestLatencyMS *int
	if row != nil {
		extraction = strings.TrimSpace(row.ExtractionModel)
		gardenerTriage = strings.TrimSpace(row.GardenerTriageModel)
		gardenerRefactor = strings.TrimSpace(row.GardenerRefactorModel)
		gardenerLegacyMirror = gardenerRefactor
		if gardenerLegacyMirror == "" {
			gardenerLegacyMirror = strings.TrimSpace(row.GardenerModel)
		}
		compilation = strings.TrimSpace(row.CompilationModel)
		reflective = strings.TrimSpace(row.ReflectiveModel)
		audio = strings.TrimSpace(row.AudioModel)
		vision = strings.TrimSpace(row.VisionModel)
		fallbackToPlatform = row.FallbackToPlatform
		alertOnProviderError = row.AlertOnProviderError
		lastTestOK = row.LastTestOK
		lastTestLatencyMS = row.LastTestLatencyMS
		if row.LastTestAt != nil {
			lastTestAt = row.LastTestAt.UTC().Format("2006-01-02T15:04:05Z")
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"mode":                    mode,
			"provider":                provider,
			"base_url":                baseURL,
			"chat_model":              chat,
			"embedding_model":         emb,
			"extraction_model":        extraction,
			"gardener_triage_model":   gardenerTriage,
			"gardener_refactor_model": gardenerRefactor,
			"gardener_model":          gardenerLegacyMirror,
			"compilation_model":       compilation,
			"reflective_model":        reflective,
			"audio_model":             audio,
			"vision_model":            vision,
			"fallback_to_platform":    fallbackToPlatform,
			"alert_on_provider_error": alertOnProviderError,
			"has_api_key":             hasKey,
			"secrets_key_present":     secretsOK,
			"secrets_key_dedicated":   secretsOK && h.secretsKeyUsesDedicated,
			"last_test_ok":            lastTestOK,
			"last_test_latency_ms":    lastTestLatencyMS,
			"last_test_at":            lastTestAt,
			"updated_at":              updated,
		},
	})
}

func (h *UserLLMSettings) TestConnection(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body userLLMPatch
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}

	row, err := h.repo.Get(r.Context(), p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load LLM settings")
		return
	}
	baseURL := strings.TrimSpace(body.BaseURL)
	if baseURL == "" && row != nil {
		baseURL = strings.TrimSpace(row.BaseURL)
	}
	if !validOpenAICompatibleBaseURL(baseURL) {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "base_url must be a valid http(s) URL")
		return
	}

	var apiKey string
	if strings.TrimSpace(body.APIKey) != "" {
		apiKey = strings.TrimSpace(body.APIKey)
	} else if row != nil && len(row.APIKeyEnc) > 0 {
		if h.cipher == nil {
			WriteError(w, http.StatusServiceUnavailable, "UNAVAILABLE", "encryption could not be initialized on server")
			return
		}
		raw, decErr := h.cipher.Decrypt(row.APIKeyEnc)
		if decErr != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not decrypt saved API key")
			return
		}
		apiKey = strings.TrimSpace(string(raw))
	}
	if apiKey == "" {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "api_key is required for connection test")
		return
	}

	start := time.Now()
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, strings.TrimRight(baseURL, "/")+"/models", nil)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid base_url")
		return
	}
	req.Header.Set("Authorization", fmt.Sprintf("Bearer %s", apiKey))
	req.Header.Set("Accept", "application/json")

	client := &http.Client{Timeout: 12 * time.Second}
	resp, err := client.Do(req)
	latencyMs := int(time.Since(start).Milliseconds())
	if err != nil {
		_ = h.repo.SaveConnectionTest(context.Background(), p.UserID, false, latencyMs)
		WriteJSON(w, http.StatusOK, map[string]any{
			"data": map[string]any{
				"ok":         false,
				"latency_ms": latencyMs,
				"message":    fmt.Sprintf("connection failed: %v", err),
			},
		})
		return
	}
	defer resp.Body.Close()
	_, _ = io.CopyN(io.Discard, resp.Body, 4096)

	okResp := resp.StatusCode >= 200 && resp.StatusCode < 300
	_ = h.repo.SaveConnectionTest(context.Background(), p.UserID, okResp, latencyMs)
	msg := "connected"
	if !okResp {
		msg = fmt.Sprintf("provider returned HTTP %d", resp.StatusCode)
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"ok":          okResp,
			"latency_ms":  latencyMs,
			"status_code": resp.StatusCode,
			"message":     msg,
			"checked_at":  time.Now().UTC().Format("2006-01-02T15:04:05Z"),
		},
	})
}

// ListModels returns provider model ids (OpenAI-compatible /models) using saved BYOK credentials.
func (h *UserLLMSettings) ListModels(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	row, err := h.repo.Get(r.Context(), p.UserID)
	if err != nil || row == nil || strings.ToLower(strings.TrimSpace(row.Mode)) != "byok" || len(row.APIKeyEnc) == 0 {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "BYOK mode with a saved API key is required to list models")
		return
	}
	if h.cipher == nil {
		WriteError(w, http.StatusServiceUnavailable, "UNAVAILABLE", "encryption not initialized")
		return
	}
	raw, err := h.cipher.Decrypt(row.APIKeyEnc)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not decrypt API key")
		return
	}
	apiKey := strings.TrimSpace(string(raw))
	baseURL := strings.TrimSpace(row.BaseURL)
	if apiKey == "" || !validOpenAICompatibleBaseURL(baseURL) {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid saved credentials")
		return
	}
	req, err := http.NewRequestWithContext(r.Context(), http.MethodGet, strings.TrimRight(baseURL, "/")+"/models", nil)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid base_url")
		return
	}
	req.Header.Set("Authorization", fmt.Sprintf("Bearer %s", apiKey))
	req.Header.Set("Accept", "application/json")
	client := &http.Client{Timeout: 20 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		WriteError(w, http.StatusBadGateway, "UPSTREAM_ERROR", err.Error())
		return
	}
	defer resp.Body.Close()
	body, err := io.ReadAll(io.LimitReader(resp.Body, 4<<20))
	if err != nil {
		WriteError(w, http.StatusBadGateway, "UPSTREAM_ERROR", "could not read models response")
		return
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		WriteError(w, http.StatusBadGateway, "UPSTREAM_ERROR", fmt.Sprintf("provider HTTP %d", resp.StatusCode))
		return
	}
	ids := extractModelIDsFromJSON(body)
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"models": ids}})
}
