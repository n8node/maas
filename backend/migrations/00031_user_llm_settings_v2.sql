-- +goose Up

ALTER TABLE user_llm_settings
    ADD COLUMN IF NOT EXISTS extraction_model TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS gardener_model TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS compilation_model TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS reflective_model TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS audio_model TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS vision_model TEXT NOT NULL DEFAULT '',
    ADD COLUMN IF NOT EXISTS fallback_to_platform BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS alert_on_provider_error BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN IF NOT EXISTS last_test_ok BOOLEAN,
    ADD COLUMN IF NOT EXISTS last_test_latency_ms INT,
    ADD COLUMN IF NOT EXISTS last_test_at TIMESTAMPTZ;

-- +goose Down

ALTER TABLE user_llm_settings
    DROP COLUMN IF EXISTS last_test_at,
    DROP COLUMN IF EXISTS last_test_latency_ms,
    DROP COLUMN IF EXISTS last_test_ok,
    DROP COLUMN IF EXISTS alert_on_provider_error,
    DROP COLUMN IF EXISTS fallback_to_platform,
    DROP COLUMN IF EXISTS vision_model,
    DROP COLUMN IF EXISTS audio_model,
    DROP COLUMN IF EXISTS reflective_model,
    DROP COLUMN IF EXISTS compilation_model,
    DROP COLUMN IF EXISTS gardener_model,
    DROP COLUMN IF EXISTS extraction_model;
