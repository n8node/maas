package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"net/url"
	"strings"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/usersecrets"
)

type UserLLMSettings struct {
	repo   *repository.UserLLMSettingsRepo
	cipher *usersecrets.Cipher
}

func NewUserLLMSettings(repo *repository.UserLLMSettingsRepo, cipher *usersecrets.Cipher) *UserLLMSettings {
	return &UserLLMSettings{repo: repo, cipher: cipher}
}

type userLLMPatch struct {
	Mode           string `json:"mode"`
	Provider       string `json:"provider"`
	BaseURL        string `json:"base_url"`
	ChatModel      string `json:"chat_model"`
	EmbeddingModel string `json:"embedding_model"`
	APIKey         string `json:"api_key"`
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
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"mode":                mode,
			"provider":            provider,
			"base_url":            baseURL,
			"chat_model":          chat,
			"embedding_model":     emb,
			"has_api_key":         hasKey,
			"secrets_key_present": secretsOK,
			"updated_at":          updated,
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
	if mode != "platform" && mode != "byok" {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "mode must be platform or byok")
		return
	}
	if mode == "platform" {
		if err := h.repo.SetPlatformMode(r.Context(), p.UserID); err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not update LLM settings")
			return
		}
		h.writeCurrent(w, r.Context(), p.UserID)
		return
	}

	if h.cipher == nil {
		WriteError(w, http.StatusServiceUnavailable, "UNAVAILABLE", "Storing personal LLM credentials is not enabled on this deployment (encryption key missing). Contact your operator.")
		return
	}

	base := strings.TrimSpace(body.BaseURL)
	ch := strings.TrimSpace(body.ChatModel)
	em := strings.TrimSpace(body.EmbeddingModel)
	if !validOpenAICompatibleBaseURL(base) {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "base_url must be a valid http(s) URL to an OpenAI-compatible API root")
		return
	}
	if ch == "" || em == "" {
		WriteError(w, http.StatusBadRequest, "BAD_REQUEST", "chat_model and embedding_model are required for byok mode")
		return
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
	if err := h.repo.SetBYOKMode(r.Context(), p.UserID, prov, base, ch, em, enc); err != nil {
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
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"mode":                mode,
			"provider":            provider,
			"base_url":            baseURL,
			"chat_model":          chat,
			"embedding_model":     emb,
			"has_api_key":         hasKey,
			"secrets_key_present": secretsOK,
			"updated_at":          updated,
		},
	})
}
