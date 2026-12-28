-- +goose Up
ALTER TABLE plans ADD COLUMN IF NOT EXISTS personal_proxy_enabled BOOLEAN NOT NULL DEFAULT false;
-- +goose Down
ALTER TABLE plans DROP COLUMN IF EXISTS personal_proxy_enabled;
