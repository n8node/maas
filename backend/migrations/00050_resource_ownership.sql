-- +goose Up

-- A generic ownership registry for user- and organization-owned resources.
-- Existing user-owned memory rows are backfilled without moving or copying data.
CREATE TABLE resource_ownership (
    id BIGSERIAL PRIMARY KEY,
    resource_type TEXT NOT NULL,
    resource_id UUID NOT NULL,
    owner_type TEXT NOT NULL CHECK (owner_type IN ('user', 'organization')),
    owner_user_id UUID REFERENCES users(id) ON DELETE CASCADE,
    owner_organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    -- Kept as a stable legacy service lookup key; it is not a billing account.
    service_owner_id UUID NOT NULL,
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT resource_ownership_owner_shape CHECK (
        (owner_type = 'user' AND owner_user_id IS NOT NULL AND owner_organization_id IS NULL)
        OR (owner_type = 'organization' AND owner_user_id IS NULL AND owner_organization_id IS NOT NULL)
    ),
    CONSTRAINT resource_ownership_resource_unique UNIQUE (resource_type, resource_id)
);

CREATE INDEX resource_ownership_user_idx ON resource_ownership(owner_user_id, resource_type);
CREATE INDEX resource_ownership_organization_idx ON resource_ownership(owner_organization_id, resource_type);
CREATE INDEX resource_ownership_service_owner_idx ON resource_ownership(service_owner_id);

INSERT INTO resource_ownership (
    resource_type, resource_id, owner_type, owner_user_id, service_owner_id, created_by, created_at
)
SELECT 'memory_instance', id, 'user', user_id, user_id, user_id, created_at
FROM memory_instances
ON CONFLICT (resource_type, resource_id) DO NOTHING;

CREATE TABLE resource_activity_log (
    id BIGSERIAL PRIMARY KEY,
    resource_type TEXT NOT NULL,
    resource_id UUID NOT NULL,
    owner_type TEXT NOT NULL CHECK (owner_type IN ('user', 'organization')),
    owner_id UUID NOT NULL,
    actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX resource_activity_resource_idx ON resource_activity_log(resource_type, resource_id, created_at DESC);
CREATE INDEX resource_activity_owner_idx ON resource_activity_log(owner_type, owner_id, created_at DESC);

-- +goose Down
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM resource_ownership WHERE owner_type = 'organization')
       OR EXISTS (SELECT 1 FROM resource_activity_log) THEN
        RAISE EXCEPTION '00050_resource_ownership contains organization ownership or activity; export it before rollback';
    END IF;
END $$;

DROP TABLE IF EXISTS resource_activity_log;
DROP TABLE IF EXISTS resource_ownership;