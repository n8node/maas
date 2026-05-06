-- +goose Up
CREATE TABLE reflective_reactions (
    id BIGSERIAL PRIMARY KEY,
    instance_id UUID NOT NULL REFERENCES memory_instances(id) ON DELETE CASCADE,
    scope_user_id TEXT NOT NULL DEFAULT '',
    reaction_state TEXT NOT NULL,
    epistemic_status TEXT NOT NULL CHECK (epistemic_status IN ('explicit', 'inferred')),
    intensity REAL NOT NULL CHECK (intensity >= 0 AND intensity <= 1),
    valence TEXT NOT NULL DEFAULT 'neutral' CHECK (valence IN ('positive', 'negative', 'neutral')),
    content_preview TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT reflective_reactions_state_chk CHECK (reaction_state IN (
        'frustration', 'anxiety', 'exhaustion', 'clarity', 'inspiration', 'joy', 'confusion',
        'neutral', 'determination', 'overwhelmed', 'insight', 'other'
    ))
);

CREATE INDEX reflective_reactions_inst_created ON reflective_reactions (instance_id, created_at DESC);
CREATE INDEX reflective_reactions_inst_user ON reflective_reactions (instance_id, scope_user_id);

-- +goose Down
DROP TABLE IF EXISTS reflective_reactions;
