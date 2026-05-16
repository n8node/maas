package repository

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type UserLLMSettingsRow struct {
	UserID                 uuid.UUID
	Mode                   string
	Provider               string
	BaseURL                string
	APIKeyEnc              []byte
	ChatModel              string
	EmbeddingModel         string
	ExtractionModel        string
	GardenerTriageModel    string
	GardenerRefactorModel  string
	GardenerModel          string // legacy duplicate of refactor; kept in sync on write
	CompilationModel       string
	ReflectiveModel        string
	AudioModel             string
	VisionModel            string
	FallbackToPlatform     bool
	AlertOnProviderError   bool
	LastTestOK             *bool
	LastTestLatencyMS      *int
	LastTestAt             *time.Time
	UpdatedAt              time.Time
}

type UserLLMSettingsRepo struct {
	pool *pgxpool.Pool
}

func NewUserLLMSettingsRepo(pool *pgxpool.Pool) *UserLLMSettingsRepo {
	return &UserLLMSettingsRepo{pool: pool}
}

func (r *UserLLMSettingsRepo) Get(ctx context.Context, userID uuid.UUID) (*UserLLMSettingsRow, error) {
	var row UserLLMSettingsRow
	err := r.pool.QueryRow(ctx, `
		SELECT user_id, mode, COALESCE(provider, 'openai_compatible'), COALESCE(base_url, ''),
		       api_key_enc, COALESCE(chat_model, ''), COALESCE(embedding_model, ''),
		       COALESCE(extraction_model, ''), COALESCE(gardener_triage_model, ''), COALESCE(gardener_refactor_model, ''),
		       COALESCE(gardener_model, ''), COALESCE(compilation_model, ''),
		       COALESCE(reflective_model, ''), COALESCE(audio_model, ''), COALESCE(vision_model, ''),
		       COALESCE(fallback_to_platform, true), COALESCE(alert_on_provider_error, true),
		       last_test_ok, last_test_latency_ms, last_test_at, updated_at
		FROM user_llm_settings WHERE user_id = $1`, userID).Scan(
		&row.UserID, &row.Mode, &row.Provider, &row.BaseURL,
		&row.APIKeyEnc, &row.ChatModel, &row.EmbeddingModel,
		&row.ExtractionModel, &row.GardenerTriageModel, &row.GardenerRefactorModel,
		&row.GardenerModel, &row.CompilationModel,
		&row.ReflectiveModel, &row.AudioModel, &row.VisionModel,
		&row.FallbackToPlatform, &row.AlertOnProviderError,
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

// SetPlatformMode resets BYOK credentials for the user.
func (r *UserLLMSettingsRepo) SetPlatformMode(ctx context.Context, userID uuid.UUID) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO user_llm_settings (
			user_id, mode, provider, base_url, api_key_enc, chat_model, embedding_model,
			extraction_model, gardener_triage_model, gardener_refactor_model, gardener_model, compilation_model, reflective_model, audio_model, vision_model,
			fallback_to_platform, alert_on_provider_error, last_test_ok, last_test_latency_ms, last_test_at, updated_at
		)
		VALUES ($1, 'platform', 'openai_compatible', '', NULL, '', '', '', '', '', '', '', '', '', '', true, true, NULL, NULL, NULL, now())
		ON CONFLICT (user_id) DO UPDATE SET
		  mode = 'platform',
		  provider = 'openai_compatible',
		  base_url = '',
		  api_key_enc = NULL,
		  chat_model = '',
		  embedding_model = '',
		  extraction_model = '',
		  gardener_triage_model = '',
		  gardener_refactor_model = '',
		  gardener_model = '',
		  compilation_model = '',
		  reflective_model = '',
		  audio_model = '',
		  vision_model = '',
		  fallback_to_platform = true,
		  alert_on_provider_error = true,
		  last_test_ok = NULL,
		  last_test_latency_ms = NULL,
		  last_test_at = NULL,
		  updated_at = now()`, userID)
	return err
}

// SetBYOKMode upserts BYOK row. If newAPIKeyEnc is nil, existing ciphertext is kept (partial update).
func (r *UserLLMSettingsRepo) SetBYOKMode(
	ctx context.Context,
	userID uuid.UUID,
	provider, baseURL, chatModel, embModel string,
	extractionModel, gardenerTriageModel, gardenerRefactorModel, compilationModel, reflectiveModel, audioModel, visionModel string,
	fallbackToPlatform, alertOnProviderError bool,
	newAPIKeyEnc []byte,
) error {
	gRef := strings.TrimSpace(gardenerRefactorModel)
	_, err := r.pool.Exec(ctx, `
		INSERT INTO user_llm_settings (
			user_id, mode, provider, base_url, api_key_enc, chat_model, embedding_model,
			extraction_model, gardener_triage_model, gardener_refactor_model, gardener_model, compilation_model, reflective_model, audio_model, vision_model,
			fallback_to_platform, alert_on_provider_error, updated_at
		)
		VALUES ($1, 'byok', $2, $3, $4, $5, $6, $7, $8, $9, $9, $10, $11, $12, $13, $14, $15, now())
		ON CONFLICT (user_id) DO UPDATE SET
		  mode = 'byok',
		  provider = EXCLUDED.provider,
		  base_url = EXCLUDED.base_url,
		  api_key_enc = COALESCE($4, user_llm_settings.api_key_enc),
		  chat_model = EXCLUDED.chat_model,
		  embedding_model = EXCLUDED.embedding_model,
		  extraction_model = EXCLUDED.extraction_model,
		  gardener_triage_model = EXCLUDED.gardener_triage_model,
		  gardener_refactor_model = EXCLUDED.gardener_refactor_model,
		  gardener_model = EXCLUDED.gardener_model,
		  compilation_model = EXCLUDED.compilation_model,
		  reflective_model = EXCLUDED.reflective_model,
		  audio_model = EXCLUDED.audio_model,
		  vision_model = EXCLUDED.vision_model,
		  fallback_to_platform = EXCLUDED.fallback_to_platform,
		  alert_on_provider_error = EXCLUDED.alert_on_provider_error,
		  updated_at = now()`,
		userID,
		strings.TrimSpace(provider),
		strings.TrimSpace(baseURL),
		newAPIKeyEnc,
		strings.TrimSpace(chatModel),
		strings.TrimSpace(embModel),
		strings.TrimSpace(extractionModel),
		strings.TrimSpace(gardenerTriageModel),
		gRef,
		strings.TrimSpace(compilationModel),
		strings.TrimSpace(reflectiveModel),
		strings.TrimSpace(audioModel),
		strings.TrimSpace(visionModel),
		fallbackToPlatform,
		alertOnProviderError,
	)
	return err
}

func (r *UserLLMSettingsRepo) SaveConnectionTest(ctx context.Context, userID uuid.UUID, ok bool, latencyMs int) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO user_llm_settings (user_id, mode, provider, base_url, updated_at, last_test_ok, last_test_latency_ms, last_test_at)
		VALUES ($1, 'platform', 'openai_compatible', '', now(), $2, $3, now())
		ON CONFLICT (user_id) DO UPDATE SET
		  last_test_ok = EXCLUDED.last_test_ok,
		  last_test_latency_ms = EXCLUDED.last_test_latency_ms,
		  last_test_at = EXCLUDED.last_test_at,
		  updated_at = user_llm_settings.updated_at`,
		userID, ok, latencyMs)
	return err
}
