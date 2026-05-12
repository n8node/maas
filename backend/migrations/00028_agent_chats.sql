-- +goose Up

CREATE TABLE agent_chats (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '',
    scope_user_id TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX agent_chats_agent_user_updated_idx ON agent_chats (agent_id, user_id, updated_at DESC);

CREATE TABLE agent_chat_messages (
    id BIGSERIAL PRIMARY KEY,
    chat_id UUID NOT NULL REFERENCES agent_chats(id) ON DELETE CASCADE,
    role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
    content TEXT NOT NULL DEFAULT '',
    meta JSONB NOT NULL DEFAULT '{}',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX agent_chat_messages_chat_id_idx ON agent_chat_messages (chat_id, id ASC);

-- +goose Down

DROP INDEX IF EXISTS agent_chat_messages_chat_id_idx;
DROP TABLE IF EXISTS agent_chat_messages;

DROP INDEX IF EXISTS agent_chats_agent_user_updated_idx;
DROP TABLE IF EXISTS agent_chats;
