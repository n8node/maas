-- +goose Up
ALTER TABLE llm_proxies ADD COLUMN IF NOT EXISTS proxy_urls_enc BYTEA;
ALTER TABLE llm_proxies ADD COLUMN IF NOT EXISTS active_url_enc BYTEA;
ALTER TABLE llm_proxies ADD COLUMN IF NOT EXISTS auto_failover BOOLEAN NOT NULL DEFAULT true;

-- +goose Down
ALTER TABLE llm_proxies DROP COLUMN IF EXISTS auto_failover;
ALTER TABLE llm_proxies DROP COLUMN IF EXISTS active_url_enc;
ALTER TABLE llm_proxies DROP COLUMN IF EXISTS proxy_urls_enc;
