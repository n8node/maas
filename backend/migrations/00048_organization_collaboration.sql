-- +goose Up

ALTER TABLE plans
    ADD COLUMN max_members_per_organization INT NOT NULL DEFAULT 0,
    ADD CONSTRAINT plans_max_members_per_organization_nonnegative CHECK (max_members_per_organization >= 0);

ALTER TABLE organizations
    ADD COLUMN invitation_expiry_days INT NOT NULL DEFAULT 7,
    ADD CONSTRAINT organizations_invitation_expiry_days_positive CHECK (invitation_expiry_days >= 1);

ALTER TABLE users ADD COLUMN email_verified_at TIMESTAMPTZ;

CREATE TABLE user_email_verification_tokens (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TIMESTAMPTZ NOT NULL,
    consumed_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX user_email_verification_tokens_user_created_idx
    ON user_email_verification_tokens(user_id, created_at DESC);

ALTER TABLE organization_invitations
    DROP CONSTRAINT organization_invitations_role_check,
    DROP CONSTRAINT organization_invitations_status_check,
    ADD CONSTRAINT organization_invitations_role_check CHECK (role IN ('member', 'admin')),
    ADD CONSTRAINT organization_invitations_status_check CHECK (status IN ('pending', 'accepted', 'declined', 'revoked', 'expired')),
    ADD COLUMN expires_at TIMESTAMPTZ NOT NULL DEFAULT (now() + interval '7 days'),
    ADD COLUMN declined_at TIMESTAMPTZ,
    ADD COLUMN resent_at TIMESTAMPTZ,
    ADD COLUMN resend_count INT NOT NULL DEFAULT 0 CHECK (resend_count >= 0),
    ADD COLUMN delivery_status TEXT NOT NULL DEFAULT 'pending' CHECK (delivery_status IN ('pending', 'sent', 'failed'));

UPDATE organization_invitations
SET expires_at = created_at + interval '7 days',
    status = CASE WHEN status = 'pending' AND created_at + interval '7 days' <= now() THEN 'expired' ELSE status END,
    delivery_status = CASE WHEN status IN ('accepted', 'revoked') THEN 'sent' ELSE 'pending' END;

CREATE TABLE organization_invitation_events (
    id BIGSERIAL PRIMARY KEY,
    invitation_id UUID NOT NULL REFERENCES organization_invitations(id) ON DELETE CASCADE,
    actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL,
    action TEXT NOT NULL CHECK (action IN ('created', 'resent', 'accepted', 'declined', 'revoked', 'expired')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX organization_invitation_events_invitation_created_idx
    ON organization_invitation_events(invitation_id, created_at DESC);
CREATE INDEX organization_invitations_expiry_idx ON organization_invitations(expires_at) WHERE status = 'pending';

-- +goose Down

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM organization_invitation_events)
       OR EXISTS (SELECT 1 FROM organization_invitations WHERE status IN ('declined', 'expired') OR role = 'admin') THEN
        RAISE EXCEPTION '00048_organization_collaboration contains invitation history; export it before rollback';
    END IF;
    IF EXISTS (SELECT 1 FROM user_email_verification_tokens)
       OR EXISTS (SELECT 1 FROM users WHERE email_verified_at IS NOT NULL) THEN
        RAISE EXCEPTION '00048_organization_collaboration contains verified email data; export it before rollback';
    END IF;
    IF EXISTS (SELECT 1 FROM organizations WHERE invitation_expiry_days <> 7)
       OR EXISTS (SELECT 1 FROM plans WHERE max_members_per_organization <> 0) THEN
        RAISE EXCEPTION '00048_organization_collaboration contains saved organization entitlements; export them before rollback';
    END IF;
END $$;

DROP INDEX IF EXISTS organization_invitations_expiry_idx;
DROP INDEX IF EXISTS organization_invitation_events_invitation_created_idx;
DROP TABLE IF EXISTS organization_invitation_events;
ALTER TABLE organization_invitations
    DROP COLUMN IF EXISTS delivery_status,
    DROP COLUMN IF EXISTS resend_count,
    DROP COLUMN IF EXISTS resent_at,
    DROP COLUMN IF EXISTS declined_at,
    DROP COLUMN IF EXISTS expires_at;
ALTER TABLE organization_invitations
    DROP CONSTRAINT IF EXISTS organization_invitations_status_check,
    DROP CONSTRAINT IF EXISTS organization_invitations_role_check,
    ADD CONSTRAINT organization_invitations_role_check CHECK (role = 'member'),
    ADD CONSTRAINT organization_invitations_status_check CHECK (status IN ('pending', 'accepted', 'revoked'));
DROP INDEX IF EXISTS user_email_verification_tokens_user_created_idx;
DROP TABLE IF EXISTS user_email_verification_tokens;
ALTER TABLE users DROP COLUMN IF EXISTS email_verified_at;
ALTER TABLE organizations DROP CONSTRAINT IF EXISTS organizations_invitation_expiry_days_positive;
ALTER TABLE organizations DROP COLUMN IF EXISTS invitation_expiry_days;
ALTER TABLE plans DROP CONSTRAINT IF EXISTS plans_max_members_per_organization_nonnegative;
ALTER TABLE plans DROP COLUMN IF EXISTS max_members_per_organization;
