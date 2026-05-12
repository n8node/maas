-- +goose Up
ALTER TABLE reflective_reactions
    ADD COLUMN IF NOT EXISTS confidence REAL NOT NULL DEFAULT 0.5 CHECK (confidence >= 0 AND confidence <= 1),
    ADD COLUMN IF NOT EXISTS topic_tags TEXT[] NOT NULL DEFAULT '{}',
    ADD COLUMN IF NOT EXISTS observed_cues JSONB NOT NULL DEFAULT '[]'::jsonb,
    ADD COLUMN IF NOT EXISTS features JSONB NOT NULL DEFAULT '{}'::jsonb;

CREATE INDEX IF NOT EXISTS reflective_reactions_confidence_idx
    ON reflective_reactions (instance_id, confidence DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS reflective_reactions_topic_tags_gin
    ON reflective_reactions USING gin (topic_tags);

-- +goose Down
DROP INDEX IF EXISTS reflective_reactions_topic_tags_gin;
DROP INDEX IF EXISTS reflective_reactions_confidence_idx;

ALTER TABLE reflective_reactions
    DROP COLUMN IF EXISTS features,
    DROP COLUMN IF EXISTS observed_cues,
    DROP COLUMN IF EXISTS topic_tags,
    DROP COLUMN IF EXISTS confidence;
