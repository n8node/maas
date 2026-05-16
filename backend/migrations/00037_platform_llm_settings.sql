-- +goose Up
-- Platform-wide LLM gateway credentials (superadmin). Optional: when enabled, overrides OPENROUTER_* env for tenant "platform" traffic (non-BYOK users).
CREATE TABLE platform_llm_settings (
    id SMALLINT PRIMARY KEY DEFAULT 1 CHECK (id = 1),
    enabled BOOLEAN NOT NULL DEFAULT false,
    provider TEXT NOT NULL DEFAULT 'openrouter',
    base_url TEXT NOT NULL DEFAULT '',
    api_key_enc BYTEA,
    chat_model TEXT NOT NULL DEFAULT '',
    embedding_model TEXT NOT NULL DEFAULT '',
    extraction_model TEXT NOT NULL DEFAULT '',
    gardener_triage_model TEXT NOT NULL DEFAULT '',
    gardener_refactor_model TEXT NOT NULL DEFAULT '',
    compilation_model TEXT NOT NULL DEFAULT '',
    reflective_model TEXT NOT NULL DEFAULT '',
    audio_model TEXT NOT NULL DEFAULT '',
    vision_model TEXT NOT NULL DEFAULT '',
    last_test_ok BOOLEAN,
    last_test_latency_ms INT,
    last_test_at TIMESTAMPTZ,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO platform_llm_settings (id) VALUES (1);

-- +goose Down
DROP TABLE IF EXISTS platform_llm_settings;
