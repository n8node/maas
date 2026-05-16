-- +goose Up

CREATE TABLE help_assets (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    object_key TEXT NOT NULL UNIQUE,
    mime_type TEXT NOT NULL,
    byte_size BIGINT NOT NULL CHECK (byte_size > 0),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX help_assets_created_idx ON help_assets (created_at DESC);

-- +goose Down

DROP TABLE IF EXISTS help_assets;
