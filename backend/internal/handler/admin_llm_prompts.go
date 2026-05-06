package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strings"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/platformsettings"
)

// AdminLLMPrompts exposes superadmin-editable LLM prompt text stored in the database.
type AdminLLMPrompts struct {
	pool *pgxpool.Pool
}

func NewAdminLLMPrompts(pool *pgxpool.Pool) *AdminLLMPrompts {
	return &AdminLLMPrompts{pool: pool}
}

// GetGraphIngestSystemPrompt returns the effective graph ingest system prompt and the built-in default.
func (h *AdminLLMPrompts) GetGraphIngestSystemPrompt(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	effective := platformsettings.ResolveGraphExtractSystemPrompt(r.Context(), h.pool)
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"system_prompt":         effective,
			"default_system_prompt": platformsettings.DefaultGraphExtractSystemPrompt,
		},
	})
}

type patchGraphIngestSystemBody struct {
	SystemPrompt string `json:"system_prompt"`
}

// PatchGraphIngestSystemPrompt updates the graph ingest system prompt.
func (h *AdminLLMPrompts) PatchGraphIngestSystemPrompt(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	var body patchGraphIngestSystemBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if strings.TrimSpace(body.SystemPrompt) == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "system_prompt is required")
		return
	}
	if err := platformsettings.SetGraphExtractSystemPrompt(r.Context(), h.pool, body.SystemPrompt); err != nil {
		if errors.Is(err, platformsettings.ErrGraphPromptTooShort) || errors.Is(err, platformsettings.ErrGraphPromptTooLong) {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not save prompt")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"system_prompt": platformsettings.ResolveGraphExtractSystemPrompt(r.Context(), h.pool),
		},
	})
}
