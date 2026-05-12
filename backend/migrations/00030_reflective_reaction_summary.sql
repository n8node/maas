-- +goose Up
ALTER TABLE reflective_reactions
    ADD COLUMN IF NOT EXISTS reaction_summary TEXT NOT NULL DEFAULT '';

-- +goose Down
ALTER TABLE reflective_reactions
    DROP COLUMN IF EXISTS reaction_summary;
