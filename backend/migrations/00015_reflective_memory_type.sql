-- +goose Up
ALTER TABLE memory_instances DROP CONSTRAINT IF EXISTS memory_instances_memory_type_check;
ALTER TABLE memory_instances ADD CONSTRAINT memory_instances_memory_type_check
    CHECK (memory_type IN ('rag', 'wiki', 'episodic', 'working', 'graph', 'reflective'));

UPDATE plans SET reflective_enabled = TRUE
WHERE slug IN ('starter', 'pro', 'business')
   OR price_monthly_rub > 0;

UPDATE plans SET allowed_memory_types = CASE
    WHEN reflective_enabled AND NOT ('reflective' = ANY (allowed_memory_types))
    THEN allowed_memory_types || ARRAY['reflective']::TEXT[]
    ELSE allowed_memory_types
END;

-- +goose Down
UPDATE plans SET allowed_memory_types = array_remove(allowed_memory_types, 'reflective');

ALTER TABLE memory_instances DROP CONSTRAINT IF EXISTS memory_instances_memory_type_check;
ALTER TABLE memory_instances ADD CONSTRAINT memory_instances_memory_type_check
    CHECK (memory_type IN ('rag', 'wiki', 'episodic', 'working', 'graph'));
