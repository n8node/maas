-- +goose Up

ALTER TABLE agents
  ALTER COLUMN config SET DEFAULT '{"merge_strategy":"weighted","max_context_tokens":8000,"final_synthesize":true}'::jsonb;

CREATE TABLE agent_query_events (
    id BIGSERIAL PRIMARY KEY,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    tokens_used BIGINT NOT NULL DEFAULT 0 CHECK (tokens_used >= 0),
    merge_strategy TEXT NOT NULL DEFAULT '',
    synthesized BOOLEAN NOT NULL DEFAULT false,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX agent_query_events_agent_user_created_idx ON agent_query_events (agent_id, user_id, created_at DESC);

-- +goose Down

DROP INDEX IF EXISTS agent_query_events_agent_user_created_idx;
DROP TABLE IF EXISTS agent_query_events;

ALTER TABLE agents
  ALTER COLUMN config SET DEFAULT '{"merge_strategy": "all", "max_context_tokens": 8000}'::jsonb;
