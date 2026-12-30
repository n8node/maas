-- +goose Up

-- Keep usage ledger entries attributable to their source job. One job can record
-- multiple distinct operations, while a retried worker cannot bill an operation twice.
ALTER TABLE usage_events ADD COLUMN ingest_task_id UUID REFERENCES memory_file_ingest_tasks(id) ON DELETE SET NULL;
CREATE UNIQUE INDEX usage_events_ingest_task_operation_uq
    ON usage_events(ingest_task_id, operation)
    WHERE ingest_task_id IS NOT NULL;
CREATE INDEX usage_events_ingest_task_idx ON usage_events(ingest_task_id) WHERE ingest_task_id IS NOT NULL;

-- +goose Down
DROP INDEX IF EXISTS usage_events_ingest_task_idx;
DROP INDEX IF EXISTS usage_events_ingest_task_operation_uq;
ALTER TABLE usage_events DROP COLUMN IF EXISTS ingest_task_id;
