-- +goose Up
ALTER TABLE llm_model_routing ADD COLUMN IF NOT EXISTS proxy_id UUID REFERENCES llm_proxies(id) ON DELETE SET NULL;
-- +goose Down
ALTER TABLE llm_model_routing DROP COLUMN IF EXISTS proxy_id;
