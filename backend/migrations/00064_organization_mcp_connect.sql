-- +goose Up

ALTER TABLE mcp_connections
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID;
UPDATE mcp_connections SET owner_id = user_id;
ALTER TABLE mcp_connections ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE mcp_connections ADD CONSTRAINT mcp_connections_owner_shape CHECK (
    (owner_type = 'user' AND owner_id = user_id)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL)
);
CREATE INDEX mcp_connections_workspace_idx ON mcp_connections(owner_type, owner_id, updated_at DESC);

ALTER TABLE mcp_call_logs
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID;
UPDATE mcp_call_logs SET owner_id = user_id;
ALTER TABLE mcp_call_logs ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE mcp_call_logs ADD CONSTRAINT mcp_call_logs_owner_shape CHECK (
    (owner_type = 'user' AND owner_id = user_id)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL)
);
CREATE INDEX mcp_call_logs_workspace_idx ON mcp_call_logs(owner_type, owner_id, created_at DESC);

-- +goose Down

DROP INDEX IF EXISTS mcp_call_logs_workspace_idx;
ALTER TABLE mcp_call_logs DROP CONSTRAINT IF EXISTS mcp_call_logs_owner_shape;
ALTER TABLE mcp_call_logs DROP COLUMN IF EXISTS owner_id, DROP COLUMN IF EXISTS owner_type;
DROP INDEX IF EXISTS mcp_connections_workspace_idx;
ALTER TABLE mcp_connections DROP CONSTRAINT IF EXISTS mcp_connections_owner_shape;
ALTER TABLE mcp_connections DROP COLUMN IF EXISTS owner_id, DROP COLUMN IF EXISTS owner_type;
