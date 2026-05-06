-- +goose Up
CREATE TABLE platform_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

INSERT INTO platform_settings (key, value) VALUES (
    'graph_extract_system_prompt',
    $p$You extract a small knowledge graph from the user's text.
Return ONLY a single JSON object (no markdown fences), shape:
{"entities":[{"name":"short unique label","entity_type":"e.g. person/product/component/organization/concept","description":"one sentence"}],
"relations":[{"from_name":"must match an entity name","to_name":"must match an entity name","relation_type":"snake_case e.g. depends_on, part_of, enables"}]}
Rules: at most 24 entities and 36 relations. Every relation must reference entity names exactly as in entities[].name. Use UTF-8. If no graph-like content, return {"entities":[],"relations":[]}.$p$
);

-- +goose Down
DROP TABLE IF EXISTS platform_settings;
