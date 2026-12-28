-- +goose Up

-- Optional LLM attribution metadata. Legacy usage rows remain valid with an empty object.
ALTER TABLE usage_events ADD COLUMN IF NOT EXISTS llm_metadata JSONB NOT NULL DEFAULT '{}'::jsonb;

-- +goose Down
ALTER TABLE usage_events DROP COLUMN IF EXISTS llm_metadata;
