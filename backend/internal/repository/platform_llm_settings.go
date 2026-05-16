package repository

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const platformLLMRowID = int16(1)

// PlatformLLMSettingsRow stores encrypted platform LLM credentials (single row).
type PlatformLLMSettingsRow struct {
	Enabled              bool
	Provider             string
	BaseURL              string
	APIKeyEnc            []byte
	ChatModel            string
	EmbeddingModel       string
	ExtractionModel      string
	GardenerTriageModel  string
	GardenerRefactorModel string
	CompilationModel     string
	ReflectiveModel      string
	AudioModel           string
	VisionModel          string
	LastTestOK           *bool
	LastTestLatencyMS    *int
	LastTestAt           *time.Time
	UpdatedAt            time.Time
}

// PlatformLLMSettingsRepo reads/writes platform_llm_settings id=1.
type PlatformLLMSettingsRepo struct {
	pool *pgxpool.Pool
}

func NewPlatformLLMSettingsRepo(pool *pgxpool.Pool) *PlatformLLMSettingsRepo {
	return &PlatformLLMSettingsRepo{pool: pool}
}

func (r *PlatformLLMSettingsRepo) Get(ctx context.Context) (*PlatformLLMSettingsRow, error) {
	var row PlatformLLMSettingsRow
	err := r.pool.QueryRow(ctx, `
		SELECT enabled, COALESCE(provider, 'openrouter'), COALESCE(base_url, ''),
		       api_key_enc,
		       COALESCE(chat_model, ''), COALESCE(embedding_model, ''),
		       COALESCE(extraction_model, ''), COALESCE(gardener_triage_model, ''),
		       COALESCE(gardener_refactor_model, ''), COALESCE(compilation_model, ''),
		       COALESCE(reflective_model, ''), COALESCE(audio_model, ''), COALESCE(vision_model, ''),
		       last_test_ok, last_test_latency_ms, last_test_at, updated_at
		FROM platform_llm_settings WHERE id = $1`, platformLLMRowID).Scan(
		&row.Enabled, &row.Provider, &row.BaseURL,
		&row.APIKeyEnc,
		&row.ChatModel, &row.EmbeddingModel,
		&row.ExtractionModel, &row.GardenerTriageModel,
		&row.GardenerRefactorModel, &row.CompilationModel,
		&row.ReflectiveModel, &row.AudioModel, &row.VisionModel,
		&row.LastTestOK, &row.LastTestLatencyMS, &row.LastTestAt, &row.UpdatedAt,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &row, nil
}

// Patch updates platform LLM settings. When newAPIKeyEnc is nil, existing ciphertext is preserved.
func (r *PlatformLLMSettingsRepo) Patch(
	ctx context.Context,
	enabled bool,
	provider, baseURL string,
	chatModel, embeddingModel string,
	extractionModel, gardenerTriage, gardenerRefactor string,
	compilationModel, reflectiveModel, audioModel, visionModel string,
	newAPIKeyEnc []byte,
) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO platform_llm_settings (
			id, enabled, provider, base_url, api_key_enc,
			chat_model, embedding_model, extraction_model,
			gardener_triage_model, gardener_refactor_model,
			compilation_model, reflective_model, audio_model, vision_model,
			updated_at
		) VALUES (
			$1, $2, $3, $4, $5,
			$6, $7, $8, $9, $10, $11, $12, $13, $14, now()
		)
		ON CONFLICT (id) DO UPDATE SET
		  enabled = EXCLUDED.enabled,
		  provider = EXCLUDED.provider,
		  base_url = EXCLUDED.base_url,
		  api_key_enc = COALESCE(EXCLUDED.api_key_enc, platform_llm_settings.api_key_enc),
		  chat_model = EXCLUDED.chat_model,
		  embedding_model = EXCLUDED.embedding_model,
		  extraction_model = EXCLUDED.extraction_model,
		  gardener_triage_model = EXCLUDED.gardener_triage_model,
		  gardener_refactor_model = EXCLUDED.gardener_refactor_model,
		  compilation_model = EXCLUDED.compilation_model,
		  reflective_model = EXCLUDED.reflective_model,
		  audio_model = EXCLUDED.audio_model,
		  vision_model = EXCLUDED.vision_model,
		  updated_at = now()`,
		platformLLMRowID,
		enabled,
		strings.TrimSpace(provider),
		strings.TrimSpace(baseURL),
		newAPIKeyEnc,
		strings.TrimSpace(chatModel),
		strings.TrimSpace(embeddingModel),
		strings.TrimSpace(extractionModel),
		strings.TrimSpace(gardenerTriage),
		strings.TrimSpace(gardenerRefactor),
		strings.TrimSpace(compilationModel),
		strings.TrimSpace(reflectiveModel),
		strings.TrimSpace(audioModel),
		strings.TrimSpace(visionModel),
	)
	return err
}

func (r *PlatformLLMSettingsRepo) SaveConnectionTest(ctx context.Context, ok bool, latencyMs int) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO platform_llm_settings (id, updated_at, last_test_ok, last_test_latency_ms, last_test_at)
		VALUES ($1, now(), $2, $3, now())
		ON CONFLICT (id) DO UPDATE SET
		  last_test_ok = EXCLUDED.last_test_ok,
		  last_test_latency_ms = EXCLUDED.last_test_latency_ms,
		  last_test_at = EXCLUDED.last_test_at,
		  updated_at = now()`,
		platformLLMRowID, ok, latencyMs)
	return err
}
