-- +goose Up

CREATE TABLE IF NOT EXISTS mcp_connections (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_type TEXT NOT NULL CHECK (target_type IN ('agent', 'instance')),
    target_id UUID NOT NULL,
    target_name TEXT NOT NULL DEFAULT '',
    client_name TEXT NOT NULL DEFAULT '',
    transport TEXT NOT NULL DEFAULT 'http' CHECK (transport IN ('http', 'sse')),
    key_prefix TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'revoked')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    revoked_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS mcp_connections_user_idx ON mcp_connections(user_id, updated_at DESC);
CREATE INDEX IF NOT EXISTS mcp_connections_target_idx ON mcp_connections(user_id, target_type, target_id);

CREATE TABLE IF NOT EXISTS mcp_call_logs (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    connection_id UUID REFERENCES mcp_connections(id) ON DELETE SET NULL,
    target_type TEXT NOT NULL CHECK (target_type IN ('agent', 'instance')),
    target_id UUID NOT NULL,
    client_name TEXT NOT NULL DEFAULT '',
    tool_name TEXT NOT NULL,
    duration_ms INT NOT NULL DEFAULT 0,
    status_code INT NOT NULL DEFAULT 200,
    error_message TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS mcp_call_logs_user_idx ON mcp_call_logs(user_id, created_at DESC);
CREATE INDEX IF NOT EXISTS mcp_call_logs_target_idx ON mcp_call_logs(user_id, target_type, target_id, created_at DESC);
CREATE INDEX IF NOT EXISTS mcp_call_logs_connection_idx ON mcp_call_logs(connection_id, created_at DESC);

-- +goose Down

DROP INDEX IF EXISTS mcp_call_logs_connection_idx;
DROP INDEX IF EXISTS mcp_call_logs_target_idx;
DROP INDEX IF EXISTS mcp_call_logs_user_idx;
DROP TABLE IF EXISTS mcp_call_logs;

DROP INDEX IF EXISTS mcp_connections_target_idx;
DROP INDEX IF EXISTS mcp_connections_user_idx;
DROP TABLE IF EXISTS mcp_connections;
