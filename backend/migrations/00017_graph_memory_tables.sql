-- +goose Up
CREATE TABLE graph_entities (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id UUID NOT NULL REFERENCES memory_instances(id) ON DELETE CASCADE,
    user_scope TEXT,
    name TEXT NOT NULL,
    entity_type TEXT NOT NULL DEFAULT 'entity',
    description TEXT NOT NULL DEFAULT '',
    source_label TEXT NOT NULL DEFAULT '',
    source_excerpt TEXT NOT NULL DEFAULT '',
    confidence REAL NOT NULL DEFAULT 0.75 CHECK (confidence >= 0 AND confidence <= 1),
    state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'weak', 'disputed', 'archived')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX graph_entities_inst_scope_idx ON graph_entities (instance_id, user_scope);
CREATE INDEX graph_entities_inst_lower_name ON graph_entities (instance_id, lower(name));

CREATE TABLE graph_relations (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id UUID NOT NULL REFERENCES memory_instances(id) ON DELETE CASCADE,
    from_entity_id UUID NOT NULL REFERENCES graph_entities(id) ON DELETE CASCADE,
    to_entity_id UUID NOT NULL REFERENCES graph_entities(id) ON DELETE CASCADE,
    relation_type TEXT NOT NULL,
    source_excerpt TEXT NOT NULL DEFAULT '',
    confidence REAL NOT NULL DEFAULT 0.75 CHECK (confidence >= 0 AND confidence <= 1),
    state TEXT NOT NULL DEFAULT 'active' CHECK (state IN ('active', 'weak', 'disputed', 'archived')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CONSTRAINT graph_rel_no_self CHECK (from_entity_id <> to_entity_id)
);

CREATE UNIQUE INDEX graph_rel_edge_unique ON graph_relations (instance_id, from_entity_id, to_entity_id, relation_type);
CREATE INDEX graph_rel_from_idx ON graph_relations (from_entity_id);
CREATE INDEX graph_rel_to_idx ON graph_relations (to_entity_id);

CREATE TABLE graph_repair_queue (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    instance_id UUID NOT NULL REFERENCES memory_instances(id) ON DELETE CASCADE,
    entity_id UUID REFERENCES graph_entities(id) ON DELETE CASCADE,
    relation_id UUID REFERENCES graph_relations(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    priority TEXT NOT NULL DEFAULT 'medium' CHECK (priority IN ('low', 'medium', 'high')),
    status TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'resolved', 'dismissed')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX graph_repair_inst_idx ON graph_repair_queue (instance_id, status);

-- +goose Down
DROP TABLE IF EXISTS graph_repair_queue;
DROP TABLE IF EXISTS graph_relations;
DROP TABLE IF EXISTS graph_entities;
