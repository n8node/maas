-- +goose Up

ALTER TABLE api_keys
    ALTER COLUMN user_id DROP NOT NULL,
    ADD COLUMN organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    ADD COLUMN created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    ADD COLUMN permissions TEXT[] NOT NULL DEFAULT ARRAY['*']::text[];

UPDATE api_keys SET created_by = user_id, permissions = ARRAY['*']::text[];

ALTER TABLE api_keys
    ADD CONSTRAINT api_keys_exactly_one_owner CHECK (
        (user_id IS NOT NULL AND organization_id IS NULL)
        OR (user_id IS NULL AND organization_id IS NOT NULL)
    );

CREATE INDEX api_keys_organization_idx ON api_keys(organization_id, created_at DESC)
    WHERE organization_id IS NOT NULL;

-- +goose Down

DROP INDEX IF EXISTS api_keys_organization_idx;
ALTER TABLE api_keys DROP CONSTRAINT IF EXISTS api_keys_exactly_one_owner;
ALTER TABLE api_keys DROP COLUMN IF EXISTS permissions;
ALTER TABLE api_keys DROP COLUMN IF EXISTS created_by;
ALTER TABLE api_keys DROP COLUMN IF EXISTS organization_id;
ALTER TABLE api_keys ALTER COLUMN user_id SET NOT NULL;
