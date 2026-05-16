-- +goose Up
-- Decouple uploaded file library from per-instance attachments.
ALTER TABLE memory_stored_files
  ALTER COLUMN instance_id DROP NOT NULL;

CREATE TABLE memory_file_attachments (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  file_id UUID NOT NULL REFERENCES memory_stored_files(id) ON DELETE CASCADE,
  instance_id UUID NOT NULL REFERENCES memory_instances(id) ON DELETE CASCADE,
  rag_source_id UUID,
  wiki_source_id UUID,
  status TEXT NOT NULL DEFAULT 'attached' CHECK (status IN ('attached')),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT memory_file_attachments_unique UNIQUE (file_id, instance_id)
);

CREATE INDEX memory_file_attachments_user_idx ON memory_file_attachments(user_id, created_at DESC);
CREATE INDEX memory_file_attachments_instance_idx ON memory_file_attachments(instance_id, created_at DESC);
CREATE INDEX memory_file_attachments_file_idx ON memory_file_attachments(file_id);
CREATE INDEX memory_stored_files_user_idx ON memory_stored_files(user_id, created_at DESC);

-- Backfill existing file-to-instance links so previously ingested files remain attached.
INSERT INTO memory_file_attachments (user_id, file_id, instance_id, rag_source_id, wiki_source_id)
SELECT user_id, id, instance_id, rag_source_id, wiki_source_id
FROM memory_stored_files
WHERE instance_id IS NOT NULL
ON CONFLICT (file_id, instance_id) DO NOTHING;

-- +goose Down
DROP TABLE IF EXISTS memory_file_attachments;
DROP INDEX IF EXISTS memory_stored_files_user_idx;
ALTER TABLE memory_stored_files
  ALTER COLUMN instance_id SET NOT NULL;
