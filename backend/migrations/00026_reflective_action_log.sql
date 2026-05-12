-- +goose Up
CREATE TABLE reflective_action_log (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id UUID NOT NULL REFERENCES memory_instances(id) ON DELETE CASCADE,
    actor TEXT NOT NULL DEFAULT 'system',
    action TEXT NOT NULL,
    target_kind TEXT NOT NULL DEFAULT '',
    target_id UUID NULL,
    payload JSONB NOT NULL DEFAULT '{}',
    rationale TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX reflective_action_log_instance_idx ON reflective_action_log (instance_id, created_at DESC);

-- +goose Down
DROP TABLE IF EXISTS reflective_action_log;
