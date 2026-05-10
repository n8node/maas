-- +goose Up
ALTER TABLE webhook_deliveries
  ADD COLUMN IF NOT EXISTS next_retry_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_attempt_at TIMESTAMPTZ;

ALTER TABLE webhook_deliveries
  ALTER COLUMN attempts SET DEFAULT 0;

UPDATE webhook_deliveries
SET attempts = GREATEST(attempts, 1),
    next_retry_at = NULL,
    last_attempt_at = COALESCE(last_attempt_at, created_at)
WHERE status IN ('delivered', 'failed');

UPDATE webhook_deliveries
SET attempts = GREATEST(attempts, 0),
    next_retry_at = COALESCE(next_retry_at, created_at),
    last_attempt_at = COALESCE(last_attempt_at, created_at)
WHERE status = 'pending';

CREATE INDEX IF NOT EXISTS webhook_deliveries_pending_retry_idx
  ON webhook_deliveries (status, next_retry_at)
  WHERE status = 'pending';

-- +goose Down
DROP INDEX IF EXISTS webhook_deliveries_pending_retry_idx;

ALTER TABLE webhook_deliveries
  ALTER COLUMN attempts SET DEFAULT 1;

ALTER TABLE webhook_deliveries
  DROP COLUMN IF EXISTS last_attempt_at,
  DROP COLUMN IF EXISTS next_retry_at;
