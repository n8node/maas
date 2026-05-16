-- +goose Up
ALTER TABLE plans
    ADD COLUMN IF NOT EXISTS max_agents INT NOT NULL DEFAULT 1;

UPDATE plans
SET max_agents = GREATEST(1, max_instances)
WHERE max_agents < 1;

-- +goose Down
ALTER TABLE plans
    DROP COLUMN IF EXISTS max_agents;
