-- +goose Up

CREATE TABLE agent_conversation_sessions (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    tenant_user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope_user_id TEXT NOT NULL,
    scope_session_id TEXT NOT NULL DEFAULT '',
    channel TEXT NOT NULL DEFAULT 'api' CHECK (channel IN ('api', 'sdk', 'dashboard_chat', 'mcp')),
    preview TEXT NOT NULL DEFAULT '',
    message_count INT NOT NULL DEFAULT 0,
    tokens_total BIGINT NOT NULL DEFAULT 0,
    latency_ms_sum BIGINT NOT NULL DEFAULT 0,
    latency_ms_count INT NOT NULL DEFAULT 0,
    flagged_for_review BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    last_message_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX agent_conversation_sessions_scope_uniq
    ON agent_conversation_sessions (agent_id, tenant_user_id, scope_user_id, scope_session_id, channel);

CREATE INDEX agent_conversation_sessions_list_idx
    ON agent_conversation_sessions (agent_id, tenant_user_id, last_message_at DESC);

CREATE INDEX agent_conversation_sessions_user_search_idx
    ON agent_conversation_sessions (agent_id, tenant_user_id, scope_user_id text_pattern_ops);

CREATE TABLE agent_conversation_messages (
    id BIGSERIAL PRIMARY KEY,
    session_id UUID NOT NULL REFERENCES agent_conversation_sessions(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant')),
    content TEXT NOT NULL DEFAULT '',
    meta JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX agent_conversation_messages_session_idx
    ON agent_conversation_messages (session_id, id ASC);

-- +goose Down

DROP INDEX IF EXISTS agent_conversation_messages_session_idx;
DROP TABLE IF EXISTS agent_conversation_messages;

DROP INDEX IF EXISTS agent_conversation_sessions_user_search_idx;
DROP INDEX IF EXISTS agent_conversation_sessions_list_idx;
DROP INDEX IF EXISTS agent_conversation_sessions_scope_uniq;
DROP TABLE IF EXISTS agent_conversation_sessions;
