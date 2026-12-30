-- +goose Up
ALTER TABLE webhooks
    ALTER COLUMN user_id DROP NOT NULL;

ALTER TABLE webhooks
    DROP CONSTRAINT IF EXISTS webhooks_user_id_fkey,
    ADD CONSTRAINT webhooks_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID,
    ADD COLUMN owner_organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    ADD COLUMN created_by UUID REFERENCES users(id) ON DELETE SET NULL;

UPDATE webhooks
SET owner_id = user_id,
    created_by = user_id;

ALTER TABLE webhooks
    ALTER COLUMN owner_id SET NOT NULL,
    ADD CONSTRAINT webhooks_owner_shape_check CHECK (
        (owner_type = 'user' AND owner_id = user_id AND owner_organization_id IS NULL)
        OR (owner_type = 'organization' AND owner_id = owner_organization_id AND owner_organization_id IS NOT NULL AND user_id IS NULL)
    );

CREATE INDEX webhooks_workspace_idx ON webhooks (owner_type, owner_id, created_at DESC);

UPDATE webhook_deliveries d
SET payload = jsonb_set(d.payload, '{workspace}', jsonb_build_object('type', w.owner_type, 'id', w.owner_id::text), true)
FROM webhooks w
WHERE w.id = d.webhook_id AND w.owner_type = 'user' AND NOT (d.payload ? 'workspace');

-- +goose Down
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM webhooks WHERE owner_type = 'organization') THEN
        RAISE EXCEPTION '00065_organization_webhooks contains organization-owned webhooks; export them before rollback';
    END IF;
END $$;

DROP INDEX IF EXISTS webhooks_workspace_idx;
ALTER TABLE webhooks
    DROP CONSTRAINT IF EXISTS webhooks_owner_shape_check,
    DROP COLUMN IF EXISTS created_by,
    DROP COLUMN IF EXISTS owner_organization_id,
    DROP COLUMN IF EXISTS owner_id,
    DROP COLUMN IF EXISTS owner_type;
ALTER TABLE webhooks
    DROP CONSTRAINT IF EXISTS webhooks_user_id_fkey,
    ADD CONSTRAINT webhooks_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
    ALTER COLUMN user_id SET NOT NULL;
