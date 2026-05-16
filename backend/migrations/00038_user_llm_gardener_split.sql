-- +goose Up
-- Split BYOK gardener into Phase 0 triage (cheaper) vs Phase 1 refactor (capable model).
ALTER TABLE user_llm_settings
  ADD COLUMN IF NOT EXISTS gardener_triage_model TEXT NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS gardener_refactor_model TEXT NOT NULL DEFAULT '';

UPDATE user_llm_settings
SET gardener_refactor_model = trim(gardener_model)
WHERE gardener_refactor_model = '' AND trim(COALESCE(gardener_model, '')) <> '';

-- Keep legacy column aligned with refactor for any direct SQL readers.
UPDATE user_llm_settings
SET gardener_model = gardener_refactor_model
WHERE trim(COALESCE(gardener_refactor_model, '')) <> '';

-- +goose Down
ALTER TABLE user_llm_settings DROP COLUMN IF EXISTS gardener_triage_model;
ALTER TABLE user_llm_settings DROP COLUMN IF EXISTS gardener_refactor_model;
