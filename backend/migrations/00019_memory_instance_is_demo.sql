-- +goose Up
ALTER TABLE memory_instances ADD COLUMN IF NOT EXISTS is_demo BOOLEAN NOT NULL DEFAULT false;

-- +goose Down
ALTER TABLE memory_instances DROP COLUMN IF EXISTS is_demo;
