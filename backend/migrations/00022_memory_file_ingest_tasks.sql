-- +goose Up
-- Background file ingest after browser upload to object storage (survives tab close / server uses async workers).
CREATE TABLE memory_file_ingest_tasks (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  instance_id UUID NOT NULL REFERENCES memory_instances(id) ON DELETE CASCADE,
  object_key TEXT NOT NULL,
  filename TEXT NOT NULL,
  mime_type TEXT NOT NULL DEFAULT '',
  byte_size BIGINT NOT NULL DEFAULT 0,
  scope_user_id TEXT,
  status TEXT NOT NULL DEFAULT 'queued' CHECK (status IN ('queued', 'processing', 'completed', 'failed')),
  progress REAL NOT NULL DEFAULT 0 CHECK (progress >= 0 AND progress <= 1),
  stage TEXT NOT NULL DEFAULT '',
  error_message TEXT,
  result JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  started_at TIMESTAMPTZ,
  completed_at TIMESTAMPTZ
);

CREATE INDEX memory_file_ingest_tasks_user_created_idx ON memory_file_ingest_tasks(user_id, created_at DESC);
CREATE INDEX memory_file_ingest_tasks_user_status_idx ON memory_file_ingest_tasks(user_id, status);

-- One active pipeline per user+object key (browser may retry complete; idempotent enqueue).
CREATE UNIQUE INDEX memory_file_ingest_tasks_active_object_uq
  ON memory_file_ingest_tasks(user_id, object_key)
  WHERE status IN ('queued', 'processing');

-- +goose Down
DROP TABLE IF EXISTS memory_file_ingest_tasks;
