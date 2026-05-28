-- +goose Up
-- Incremental RAG document registry: content hash, external key, sync status.
ALTER TABLE rag_sources
  ADD COLUMN IF NOT EXISTS content_hash TEXT,
  ADD COLUMN IF NOT EXISTS external_key TEXT,
  ADD COLUMN IF NOT EXISTS sync_status TEXT NOT NULL DEFAULT 'indexed'
    CHECK (sync_status IN ('pending', 'indexed', 'pending_reindex')),
  ADD COLUMN IF NOT EXISTS indexed_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS content_updated_at TIMESTAMPTZ;

UPDATE rag_sources
SET indexed_at = created_at,
    content_updated_at = created_at
WHERE indexed_at IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS rag_sources_instance_external_key_uq
  ON rag_sources (instance_id, external_key)
  WHERE external_key IS NOT NULL;

CREATE INDEX IF NOT EXISTS rag_sources_instance_content_hash_idx
  ON rag_sources (instance_id, content_hash)
  WHERE content_hash IS NOT NULL;

-- +goose Down
DROP INDEX IF EXISTS rag_sources_instance_content_hash_idx;
DROP INDEX IF EXISTS rag_sources_instance_external_key_uq;
ALTER TABLE rag_sources
  DROP COLUMN IF EXISTS content_updated_at,
  DROP COLUMN IF EXISTS indexed_at,
  DROP COLUMN IF EXISTS sync_status,
  DROP COLUMN IF EXISTS external_key,
  DROP COLUMN IF EXISTS content_hash;
