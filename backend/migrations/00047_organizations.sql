-- +goose Up

ALTER TABLE plans
    ADD COLUMN organizations_enabled BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN max_organizations INT NOT NULL DEFAULT 0,
    ADD CONSTRAINT plans_max_organizations_nonnegative CHECK (max_organizations >= 0);

CREATE TABLE organizations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (length(btrim(name)) BETWEEN 1 AND 120),
    description TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
    website TEXT NOT NULL DEFAULT '' CHECK (length(website) <= 500),
    created_by UUID REFERENCES users(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'suspended', 'archived')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX organizations_creator_idx ON organizations(created_by);
CREATE INDEX organizations_status_created_idx ON organizations(status, created_at DESC);

CREATE TABLE organization_members (
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL DEFAULT 'owner' CHECK (role IN ('owner', 'admin', 'member')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    PRIMARY KEY (organization_id, user_id)
);

CREATE INDEX organization_members_user_idx ON organization_members(user_id, created_at DESC);

CREATE TABLE organization_invitations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    email TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role = 'member'),
    token_hash TEXT NOT NULL UNIQUE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'accepted', 'revoked')),
    invited_by UUID REFERENCES users(id) ON DELETE SET NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    accepted_at TIMESTAMPTZ
);

CREATE INDEX organization_invitations_org_idx ON organization_invitations(organization_id, created_at DESC);
CREATE UNIQUE INDEX organization_invitations_pending_email_idx
    ON organization_invitations(organization_id, lower(email)) WHERE status = 'pending';

CREATE TABLE organization_audit_log (
    id BIGSERIAL PRIMARY KEY,
    organization_id UUID NOT NULL REFERENCES organizations(id) ON DELETE CASCADE,
    actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL,
    details JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX organization_audit_log_org_created_idx ON organization_audit_log(organization_id, created_at DESC);

-- +goose Down

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM organizations) THEN
        RAISE EXCEPTION '00047_organizations contains organization data; archive/export it before rollback';
    END IF;
    IF EXISTS (SELECT 1 FROM organization_audit_log) THEN
        RAISE EXCEPTION '00047_organizations contains organization audit data; export it before rollback';
    END IF;
END $$;

DROP INDEX IF EXISTS organization_invitations_pending_email_idx;
DROP INDEX IF EXISTS organization_invitations_org_idx;
DROP TABLE IF EXISTS organization_invitations;
DROP INDEX IF EXISTS organization_audit_log_org_created_idx;
DROP TABLE IF EXISTS organization_audit_log;
DROP TABLE IF EXISTS organization_members;
DROP TABLE IF EXISTS organizations;
ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_max_organizations_nonnegative;
ALTER TABLE plans DROP COLUMN IF EXISTS max_organizations;
ALTER TABLE plans DROP COLUMN IF EXISTS organizations_enabled;