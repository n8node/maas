-- +goose Up

-- Record which provider/model produced each RAG vector. Existing rows remain
-- valid and are explicitly marked legacy until they are re-indexed.
ALTER TABLE rag_sources ADD COLUMN IF NOT EXISTS embedding_provider_id UUID REFERENCES llm_provider_configs(id) ON DELETE SET NULL;
ALTER TABLE rag_sources ADD COLUMN IF NOT EXISTS embedding_model_id UUID REFERENCES llm_models(id) ON DELETE SET NULL;
ALTER TABLE rag_sources ADD COLUMN IF NOT EXISTS embedding_dimensions INT;
ALTER TABLE rag_sources ADD COLUMN IF NOT EXISTS reindex_required BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS rag_sources_reindex_required_idx ON rag_sources(instance_id, reindex_required) WHERE reindex_required = true;

-- +goose Down
DROP INDEX IF EXISTS rag_sources_reindex_required_idx;
ALTER TABLE rag_sources DROP COLUMN IF EXISTS reindex_required;
ALTER TABLE rag_sources DROP COLUMN IF EXISTS embedding_dimensions;
ALTER TABLE rag_sources DROP COLUMN IF EXISTS embedding_model_id;
ALTER TABLE rag_sources DROP COLUMN IF EXISTS embedding_provider_id;
