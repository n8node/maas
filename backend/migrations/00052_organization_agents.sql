-- +goose Up

ALTER TABLE agents
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_organization_id UUID REFERENCES organizations(id) ON DELETE CASCADE,
    ADD CONSTRAINT agents_owner_type_check CHECK (owner_type IN ('user', 'organization')),
    ADD CONSTRAINT agents_owner_shape_check CHECK (
        (owner_type = 'user' AND owner_organization_id IS NULL)
        OR (owner_type = 'organization' AND owner_organization_id IS NOT NULL)
    );

CREATE INDEX agents_organization_idx ON agents(owner_organization_id, created_at DESC)
    WHERE owner_type = 'organization';

ALTER TABLE agent_chats
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID;
UPDATE agent_chats SET owner_id = user_id WHERE owner_id IS NULL;
ALTER TABLE agent_chats ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE agent_chats ADD CONSTRAINT agent_chats_owner_type_check CHECK (owner_type IN ('user', 'organization'));
ALTER TABLE agent_chats ADD CONSTRAINT agent_chats_owner_shape_check CHECK (
    (owner_type = 'user' AND owner_id = user_id)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL)
);
CREATE INDEX agent_chats_owner_updated_idx ON agent_chats(agent_id, owner_type, owner_id, updated_at DESC);

-- Backfill generic ownership for all existing personal agents without changing
-- their user_id or moving their data.
INSERT INTO resource_ownership (
    resource_type, resource_id, owner_type, owner_user_id, service_owner_id, created_by, created_at
)
SELECT 'agent', id, 'user', user_id, user_id, user_id, created_at
FROM agents
ON CONFLICT (resource_type, resource_id) DO NOTHING;

ALTER TABLE agent_query_events
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID,
    ADD COLUMN actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
UPDATE agent_query_events SET owner_id = user_id WHERE owner_id IS NULL;
ALTER TABLE agent_query_events ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE agent_query_events ADD CONSTRAINT agent_query_events_owner_type_check CHECK (owner_type IN ('user', 'organization'));
ALTER TABLE agent_query_events ADD CONSTRAINT agent_query_events_owner_shape_check CHECK (
    (owner_type = 'user' AND owner_id = user_id)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL)
);
CREATE INDEX agent_query_events_owner_created_idx ON agent_query_events(owner_type, owner_id, created_at DESC);

ALTER TABLE agent_conversation_sessions
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID;
UPDATE agent_conversation_sessions SET owner_id = tenant_user_id WHERE owner_id IS NULL;
ALTER TABLE agent_conversation_sessions ALTER COLUMN owner_id SET NOT NULL;
DROP INDEX IF EXISTS agent_conversation_sessions_scope_uniq;
ALTER TABLE agent_conversation_sessions ADD CONSTRAINT agent_conversation_sessions_owner_type_check CHECK (owner_type IN ('user', 'organization'));
ALTER TABLE agent_conversation_sessions ADD CONSTRAINT agent_conversation_sessions_owner_shape_check CHECK (
    (owner_type = 'user' AND owner_id = tenant_user_id)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL)
);
CREATE UNIQUE INDEX agent_conversation_sessions_scope_uniq
    ON agent_conversation_sessions(agent_id, owner_type, owner_id, scope_user_id, scope_session_id, channel);
CREATE INDEX agent_conversation_sessions_owner_idx ON agent_conversation_sessions(agent_id, owner_type, owner_id, last_message_at DESC);

ALTER TABLE agent_context_snapshots
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID;
UPDATE agent_context_snapshots SET owner_id = user_id WHERE owner_id IS NULL;
ALTER TABLE agent_context_snapshots ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE agent_context_snapshots ADD CONSTRAINT agent_context_snapshots_owner_type_check CHECK (owner_type IN ('user', 'organization'));
ALTER TABLE agent_context_snapshots ADD CONSTRAINT agent_context_snapshots_owner_shape_check CHECK (
    (owner_type = 'user' AND owner_id = user_id)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL)
);
CREATE INDEX agent_context_snapshots_owner_idx ON agent_context_snapshots(agent_id, owner_type, owner_id, updated_at DESC);

-- +goose Down
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM agents WHERE owner_type = 'organization') THEN
        RAISE EXCEPTION '00052_organization_agents contains organization-owned agents; export them before rollback';
    END IF;
    IF EXISTS (SELECT 1 FROM agent_query_events WHERE owner_type = 'organization')
       OR EXISTS (SELECT 1 FROM agent_conversation_sessions WHERE owner_type = 'organization')
       OR EXISTS (SELECT 1 FROM agent_context_snapshots WHERE owner_type = 'organization') THEN
        RAISE EXCEPTION '00052_organization_agents contains organization agent activity; export it before rollback';
    END IF;
END $$;

DROP INDEX IF EXISTS agent_chats_owner_updated_idx;
ALTER TABLE agent_chats DROP CONSTRAINT IF EXISTS agent_chats_owner_shape_check, DROP CONSTRAINT IF EXISTS agent_chats_owner_type_check;
ALTER TABLE agent_chats DROP COLUMN IF EXISTS owner_id, DROP COLUMN IF EXISTS owner_type;
DROP INDEX IF EXISTS agent_context_snapshots_owner_idx;
ALTER TABLE agent_context_snapshots DROP CONSTRAINT IF EXISTS agent_context_snapshots_owner_shape_check, DROP CONSTRAINT IF EXISTS agent_context_snapshots_owner_type_check;
ALTER TABLE agent_context_snapshots DROP COLUMN IF EXISTS owner_id, DROP COLUMN IF EXISTS owner_type;
DROP INDEX IF EXISTS agent_conversation_sessions_owner_idx;
DROP INDEX IF EXISTS agent_conversation_sessions_scope_uniq;
ALTER TABLE agent_conversation_sessions DROP CONSTRAINT IF EXISTS agent_conversation_sessions_owner_shape_check, DROP CONSTRAINT IF EXISTS agent_conversation_sessions_owner_type_check;
ALTER TABLE agent_conversation_sessions DROP COLUMN IF EXISTS owner_id, DROP COLUMN IF EXISTS owner_type;
CREATE UNIQUE INDEX agent_conversation_sessions_scope_uniq
    ON agent_conversation_sessions (agent_id, tenant_user_id, scope_user_id, scope_session_id, channel);
DROP INDEX IF EXISTS agent_query_events_owner_created_idx;
ALTER TABLE agent_query_events DROP CONSTRAINT IF EXISTS agent_query_events_owner_shape_check, DROP CONSTRAINT IF EXISTS agent_query_events_owner_type_check;
ALTER TABLE agent_query_events DROP COLUMN IF EXISTS actor_user_id, DROP COLUMN IF EXISTS owner_id, DROP COLUMN IF EXISTS owner_type;
DELETE FROM resource_ownership WHERE resource_type = 'agent';
DROP INDEX IF EXISTS agents_organization_idx;
ALTER TABLE agents
    DROP CONSTRAINT IF EXISTS agents_owner_shape_check,
    DROP CONSTRAINT IF EXISTS agents_owner_type_check,
    DROP COLUMN IF EXISTS owner_organization_id,
    DROP COLUMN IF EXISTS owner_type;