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
	UserID         uuid.UUID
	Mode           string
	Provider       string
	BaseURL        string
	APIKeyEnc      []byte
	ChatModel      string
	EmbeddingModel string
	UpdatedAt      time.Time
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
		       api_key_enc, COALESCE(chat_model, ''), COALESCE(embedding_model, ''), updated_at
		FROM user_llm_settings WHERE user_id = $1`, userID).Scan(
		&row.UserID, &row.Mode, &row.Provider, &row.BaseURL,
		&row.APIKeyEnc, &row.ChatModel, &row.EmbeddingModel, &row.UpdatedAt,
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
		INSERT INTO user_llm_settings (user_id, mode, provider, base_url, api_key_enc, chat_model, embedding_model, updated_at)
		VALUES ($1, 'platform', 'openai_compatible', '', NULL, '', '', now())
		ON CONFLICT (user_id) DO UPDATE SET
		  mode = 'platform',
		  provider = 'openai_compatible',
		  base_url = '',
		  api_key_enc = NULL,
		  chat_model = '',
		  embedding_model = '',
		  updated_at = now()`, userID)
	return err
}

// SetBYOKMode upserts BYOK row. If newAPIKeyEnc is nil, existing ciphertext is kept (partial update).
func (r *UserLLMSettingsRepo) SetBYOKMode(ctx context.Context, userID uuid.UUID, provider, baseURL, chatModel, embModel string, newAPIKeyEnc []byte) error {
	_, err := r.pool.Exec(ctx, `
		INSERT INTO user_llm_settings (user_id, mode, provider, base_url, api_key_enc, chat_model, embedding_model, updated_at)
		VALUES ($1, 'byok', $2, $3, $4, $5, $6, now())
		ON CONFLICT (user_id) DO UPDATE SET
		  mode = 'byok',
		  provider = EXCLUDED.provider,
		  base_url = EXCLUDED.base_url,
		  api_key_enc = COALESCE($4, user_llm_settings.api_key_enc),
		  chat_model = EXCLUDED.chat_model,
		  embedding_model = EXCLUDED.embedding_model,
		  updated_at = now()`,
		userID,
		strings.TrimSpace(provider),
		strings.TrimSpace(baseURL),
		newAPIKeyEnc,
		strings.TrimSpace(chatModel),
		strings.TrimSpace(embModel),
	)
	return err
}
