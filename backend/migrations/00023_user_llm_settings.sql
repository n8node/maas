-- +goose Up

-- Per-user BYOK (bring-your-own-key) for OpenAI-compatible chat + embeddings endpoints.
CREATE TABLE IF NOT EXISTS user_llm_settings (
    user_id UUID PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    mode TEXT NOT NULL DEFAULT 'platform' CHECK (mode IN ('platform', 'byok')),
    provider TEXT NOT NULL DEFAULT 'openai_compatible',
    base_url TEXT NOT NULL DEFAULT '',
    api_key_enc BYTEA,
    chat_model TEXT NOT NULL DEFAULT '',
    embedding_model TEXT NOT NULL DEFAULT '',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS user_llm_settings_mode_idx ON user_llm_settings (mode);

-- Demo instances and BYOK previously inserted 0 tokens; align constraint with reality.
ALTER TABLE usage_events DROP CONSTRAINT IF EXISTS usage_events_tokens_check;
ALTER TABLE usage_events ADD CONSTRAINT usage_events_tokens_nonnegative CHECK (tokens >= 0);

-- +goose Down

ALTER TABLE usage_events DROP CONSTRAINT IF EXISTS usage_events_tokens_nonnegative;
ALTER TABLE usage_events ADD CONSTRAINT usage_events_tokens_check CHECK (tokens > 0);

DROP INDEX IF EXISTS user_llm_settings_mode_idx;
DROP TABLE IF EXISTS user_llm_settings;
