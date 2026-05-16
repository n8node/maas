package handler

import (
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/n8node/maas/backend/internal/config"
	"github.com/n8node/maas/backend/internal/memory"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/usersecrets"
)

// AdminPlatformLLM exposes superadmin APIs for the platform-wide LLM gateway (database-stored credentials).
type AdminPlatformLLM struct {
	cfg    *config.Config
	repo   *repository.PlatformLLMSettingsRepo
	cipher *usersecrets.Cipher
	mem    *memory.Service
	audit  *repository.AdminAuditRepo
}

// NewAdminPlatformLLM wires optional memory service for cache invalidation after PATCH.
func NewAdminPlatformLLM(
	cfg *config.Config,
	repo *repository.PlatformLLMSettingsRepo,
	cipher *usersecrets.Cipher,
	mem *memory.Service,
	audit *repository.AdminAuditRepo,
) *AdminPlatformLLM {
	return &AdminPlatformLLM{cfg: cfg, repo: repo, cipher: cipher, mem: mem, audit: audit}
}

func (h *AdminPlatformLLM) Get(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	h.writePlatformLLMJSON(w, r.Context())
}

func (h *AdminPlatformLLM) writePlatformLLMJSON(w http.ResponseWriter, ctx context.Context) {
	row, err := h.repo.Get(ctx)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load platform LLM settings")
		return
	}
	if row == nil {
		WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{}})
		return
	}
	envKey := strings.TrimSpace(h.cfg.OpenRouterAPIKey)
	d := map[string]any{
		"enabled":                    row.Enabled,
		"provider":                   row.Provider,
		"base_url":                   row.BaseURL,
		"has_api_key":                len(row.APIKeyEnc) > 0,
		"chat_model":                 row.ChatModel,
		"embedding_model":            row.EmbeddingModel,
		"extraction_model":           row.ExtractionModel,
		"gardener_triage_model":      row.GardenerTriageModel,
		"gardener_refactor_model":    row.GardenerRefactorModel,
		"compilation_model":          row.CompilationModel,
		"reflective_model":           row.ReflectiveModel,
		"audio_model":                row.AudioModel,
		"vision_model":               row.VisionModel,
		"last_test_ok":               row.LastTestOK,
		"last_test_latency_ms":       row.LastTestLatencyMS,
		"updated_at":                 row.UpdatedAt.UTC().Format(time.RFC3339),
		"env_openrouter_key_present": envKey != "",
	}
	if row.LastTestAt != nil {
		d["last_test_at"] = row.LastTestAt.UTC().Format(time.RFC3339)
	} else {
		d["last_test_at"] = nil
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": d})
}

type platformLLMPatch struct {
	Enabled               *bool  `json:"enabled"`
	Provider              string `json:"provider"`
	BaseURL               string `json:"base_url"`
	APIKey                string `json:"api_key"`
	ChatModel             string `json:"chat_model"`
	EmbeddingModel        string `json:"embedding_model"`
	ExtractionModel       string `json:"extraction_model"`
	GardenerTriageModel   string `json:"gardener_triage_model"`
	GardenerRefactorModel string `json:"gardener_refactor_model"`
	CompilationModel      string `json:"compilation_model"`
	ReflectiveModel       string `json:"reflective_model"`
	AudioModel            string `json:"audio_model"`
	VisionModel           string `json:"vision_model"`
}

func (h *AdminPlatformLLM) Patch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	if h.cipher == nil {
		WriteError(w, http.StatusServiceUnavailable, "UNAVAILABLE", "LLM key encryption is not available. Set USER_LLM_SECRETS_KEY or a JWT_SECRET of at least 16 characters.")
		return
	}
	row, err := h.repo.Get(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load platform LLM settings")
		return
	}
	if row == nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "platform LLM settings row missing (migration required)")
		return
	}
	var body platformLLMPatch
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "invalid JSON body")
		return
	}

	enabled := row.Enabled
	if body.Enabled != nil {
		enabled = *body.Enabled
	}
	provider := strings.TrimSpace(body.Provider)
	if provider == "" {
		provider = strings.TrimSpace(row.Provider)
	}
	if provider == "" {
		provider = "openrouter"
	}
	baseURL := strings.TrimSpace(body.BaseURL)
	if baseURL == "" {
		baseURL = strings.TrimSpace(row.BaseURL)
	}

	chatModel := strings.TrimSpace(body.ChatModel)
	if body.ChatModel == "" {
		chatModel = strings.TrimSpace(row.ChatModel)
	}
	embModel := strings.TrimSpace(body.EmbeddingModel)
	if body.EmbeddingModel == "" {
		embModel = strings.TrimSpace(row.EmbeddingModel)
	}
	extractModel := strings.TrimSpace(body.ExtractionModel)
	if body.ExtractionModel == "" {
		extractModel = strings.TrimSpace(row.ExtractionModel)
	}
	gt := strings.TrimSpace(body.GardenerTriageModel)
	if body.GardenerTriageModel == "" {
		gt = strings.TrimSpace(row.GardenerTriageModel)
	}
	gr := strings.TrimSpace(body.GardenerRefactorModel)
	if body.GardenerRefactorModel == "" {
		gr = strings.TrimSpace(row.GardenerRefactorModel)
	}
	comp := strings.TrimSpace(body.CompilationModel)
	if body.CompilationModel == "" {
		comp = strings.TrimSpace(row.CompilationModel)
	}
	refl := strings.TrimSpace(body.ReflectiveModel)
	if body.ReflectiveModel == "" {
		refl = strings.TrimSpace(row.ReflectiveModel)
	}
	audio := strings.TrimSpace(body.AudioModel)
	if body.AudioModel == "" {
		audio = strings.TrimSpace(row.AudioModel)
	}
	vision := strings.TrimSpace(body.VisionModel)
	if body.VisionModel == "" {
		vision = strings.TrimSpace(row.VisionModel)
	}

	var newEnc []byte
	apiKeyIn := strings.TrimSpace(body.APIKey)
	if apiKeyIn != "" {
		enc, encErr := h.cipher.Encrypt([]byte(apiKeyIn))
		if encErr != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not encrypt API key")
			return
		}
		newEnc = enc
	}

	if enabled {
		if chatModel == "" {
			chatModel = strings.TrimSpace(h.cfg.OpenRouterChatModel)
			if chatModel == "" {
				chatModel = "openai/gpt-4o-mini"
			}
		}
		if embModel == "" {
			embModel = strings.TrimSpace(h.cfg.OpenRouterEmbeddingModel)
			if embModel == "" {
				embModel = "openai/text-embedding-3-small"
			}
		}
		if !validOpenAICompatibleBaseURL(baseURL) {
			WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "base_url must be a valid https URL to an OpenAI-compatible API root")
			return
		}
		if len(row.APIKeyEnc) == 0 && newEnc == nil {
			WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "api_key is required when enabling platform LLM settings until a key has been saved")
			return
		}
	}

	if err := h.repo.Patch(r.Context(), enabled, provider, baseURL,
		chatModel, embModel, extractModel, gt, gr, comp, refl, audio, vision,
		newEnc); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not save platform LLM settings")
		return
	}
	if h.mem != nil {
		h.mem.InvalidatePlatformLLMCache()
	}
	adminID := adminFromReq(r)
	if h.audit != nil {
		_ = h.audit.Log(r.Context(), adminID, "platform.llm.patch", nil, map[string]any{"enabled": enabled})
	}
	h.writePlatformLLMJSON(w, r.Context())
}

// TestConnection checks provider /models with saved or inline credentials.
func (h *AdminPlatformLLM) TestConnection(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	row, err := h.repo.Get(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load platform LLM settings")
		return
	}
	var body struct {
		BaseURL string `json:"base_url"`
		APIKey  string `json:"api_key"`
	}
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	baseURL := strings.TrimSpace(body.BaseURL)
	if baseURL == "" && row != nil {
		baseURL = strings.TrimSpace(row.BaseURL)
	}
	if baseURL == "" {
		baseURL = strings.TrimSuffix(strings.TrimSpace(h.cfg.OpenRouterBaseURL), "/")
	}
	if !validOpenAICompatibleBaseURL(baseURL) {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "base_url must be a valid http(s) URL")
		return
	}

	apiKey := strings.TrimSpace(body.APIKey)
	if apiKey == "" && row != nil && len(row.APIKeyEnc) > 0 {
		if h.cipher == nil {
			WriteError(w, http.StatusServiceUnavailable, "UNAVAILABLE", "encryption not initialized")
			return
		}
		raw, decErr := h.cipher.Decrypt(row.APIKeyEnc)
		if decErr != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not decrypt API key")
			return
		}
		apiKey = strings.TrimSpace(string(raw))
	}
	if apiKey == "" {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "api_key is required (or save a key first)")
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

	client := &http.Client{Timeout: 15 * time.Second}
	resp, err := client.Do(req)
	latencyMs := int(time.Since(start).Milliseconds())
	if err != nil {
		_ = h.repo.SaveConnectionTest(context.Background(), false, latencyMs)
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
	_ = h.repo.SaveConnectionTest(context.Background(), okResp, latencyMs)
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
			"checked_at":  time.Now().UTC().Format(time.RFC3339),
		},
	})
}

// Models lists model ids from the provider (OpenAI-compatible /models).
func (h *AdminPlatformLLM) Models(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	row, err := h.repo.Get(r.Context())
	if err != nil || row == nil || len(row.APIKeyEnc) == 0 {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "save an API key before listing models")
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
	if baseURL == "" {
		baseURL = strings.TrimSuffix(strings.TrimSpace(h.cfg.OpenRouterBaseURL), "/")
	}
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

func extractModelIDsFromJSON(raw []byte) []string {
	var root map[string]json.RawMessage
	if err := json.Unmarshal(raw, &root); err != nil {
		return nil
	}
	if data, ok := root["data"]; ok {
		var arr []map[string]any
		if err := json.Unmarshal(data, &arr); err == nil {
			out := make([]string, 0, len(arr))
			seen := map[string]struct{}{}
			for _, item := range arr {
				id, _ := item["id"].(string)
				id = strings.TrimSpace(id)
				if id == "" {
					continue
				}
				if _, dup := seen[id]; dup {
					continue
				}
				seen[id] = struct{}{}
				out = append(out, id)
			}
			return out
		}
	}
	return nil
}
