-- +goose Up
ALTER TABLE memory_file_ingest_tasks
  DROP CONSTRAINT IF EXISTS memory_file_ingest_tasks_status_check;

ALTER TABLE memory_file_ingest_tasks
  ADD CONSTRAINT memory_file_ingest_tasks_status_check
  CHECK (status IN ('queued', 'processing', 'completed', 'failed', 'cancelled'));

-- +goose Down
ALTER TABLE memory_file_ingest_tasks
  DROP CONSTRAINT IF EXISTS memory_file_ingest_tasks_status_check;

ALTER TABLE memory_file_ingest_tasks
  ADD CONSTRAINT memory_file_ingest_tasks_status_check
  CHECK (status IN ('queued', 'processing', 'completed', 'failed'));
