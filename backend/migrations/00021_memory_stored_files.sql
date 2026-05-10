-- +goose Up
-- Original files for memory ingest (RAG/Wiki/others) when S3-compatible storage is enabled.
CREATE TABLE memory_stored_files (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instance_id UUID NOT NULL REFERENCES memory_instances(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT '',
  byte_size BIGINT NOT NULL DEFAULT 0,
  rag_source_id UUID,
  wiki_source_id UUID,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT memory_stored_files_object_key_uq UNIQUE (object_key)
);

CREATE INDEX memory_stored_files_instance_idx ON memory_stored_files(instance_id);
CREATE INDEX memory_stored_files_rag_source_idx ON memory_stored_files(rag_source_id) WHERE rag_source_id IS NOT NULL;
CREATE INDEX memory_stored_files_wiki_source_idx ON memory_stored_files(wiki_source_id) WHERE wiki_source_id IS NOT NULL;

-- +goose Down
DROP TABLE IF EXISTS memory_stored_files;
