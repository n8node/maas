-- +goose Up

ALTER TABLE user_llm_settings DROP CONSTRAINT IF EXISTS user_llm_settings_mode_check;
ALTER TABLE user_llm_settings ADD CONSTRAINT user_llm_settings_mode_check CHECK (mode IN ('platform', 'byok', 'registry'));

-- +goose Down

UPDATE user_llm_settings SET mode = 'platform' WHERE mode = 'registry';
ALTER TABLE user_llm_settings DROP CONSTRAINT IF EXISTS user_llm_settings_mode_check;
ALTER TABLE user_llm_settings ADD CONSTRAINT user_llm_settings_mode_check CHECK (mode IN ('platform', 'byok'));