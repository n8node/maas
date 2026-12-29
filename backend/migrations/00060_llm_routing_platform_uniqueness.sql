-- +goose Up
-- PostgreSQL treats NULLs as distinct in ordinary unique indexes. Platform
-- routes use a NULL scope_id, so normalize that value for route uniqueness.
DELETE FROM llm_model_routing
WHERE id IN (
    SELECT id
    FROM (
        SELECT id,
               row_number() OVER (
                   PARTITION BY scope_type,
                                COALESCE(scope_id, '00000000-0000-0000-0000-000000000000'::uuid),
                                operation
                   ORDER BY updated_at DESC, id DESC
               ) AS duplicate_rank
        FROM llm_model_routing
        WHERE scope_type = 'platform'
    ) AS duplicates
    WHERE duplicate_rank > 1
);

DROP INDEX IF EXISTS llm_model_routing_scope_operation_uq;
CREATE UNIQUE INDEX llm_model_routing_scope_operation_uq
    ON llm_model_routing(
        scope_type,
        (COALESCE(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)),
        operation
    );

-- +goose Down
DROP INDEX IF EXISTS llm_model_routing_scope_operation_uq;
CREATE UNIQUE INDEX llm_model_routing_scope_operation_uq
    ON llm_model_routing(scope_type, scope_id, operation);
