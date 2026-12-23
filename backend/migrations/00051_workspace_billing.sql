-- +goose Up

-- Financial ownership is independent from the legacy user_id lookup columns.
-- Existing rows remain personal; organization balances are never backfilled from
-- a creator's account.
ALTER TABLE subscriptions
    ALTER COLUMN user_id DROP NOT NULL,
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID;
UPDATE subscriptions SET owner_id = user_id WHERE owner_id IS NULL;
ALTER TABLE subscriptions ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_user_id_fkey;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_owner_type_check CHECK (owner_type IN ('user', 'organization'));
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_owner_shape_check CHECK (
    (owner_type = 'user' AND owner_id = user_id AND user_id IS NOT NULL)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL AND user_id IS NULL)
);
DROP INDEX IF EXISTS subscriptions_one_active_per_user;
CREATE UNIQUE INDEX subscriptions_one_active_per_owner ON subscriptions(owner_type, owner_id) WHERE status = 'active';
CREATE INDEX subscriptions_owner_idx ON subscriptions(owner_type, owner_id, created_at DESC);

ALTER TABLE token_balances
    ALTER COLUMN user_id DROP NOT NULL,
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID;
UPDATE token_balances SET owner_id = user_id WHERE owner_id IS NULL;
ALTER TABLE token_balances ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE token_balances DROP CONSTRAINT IF EXISTS token_balances_user_id_fkey;
ALTER TABLE token_balances ADD CONSTRAINT token_balances_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE token_balances ADD CONSTRAINT token_balances_owner_type_check CHECK (owner_type IN ('user', 'organization'));
ALTER TABLE token_balances ADD CONSTRAINT token_balances_owner_shape_check CHECK (
    (owner_type = 'user' AND owner_id = user_id AND user_id IS NOT NULL)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL AND user_id IS NULL)
);
CREATE INDEX token_balances_owner_consume_idx ON token_balances(owner_type, owner_id, bucket_type, created_at);

ALTER TABLE payments
    ALTER COLUMN user_id DROP NOT NULL,
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID,
    ADD COLUMN created_by_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
UPDATE payments SET owner_id = user_id, created_by_user_id = user_id WHERE owner_id IS NULL;
ALTER TABLE payments ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_user_id_fkey;
ALTER TABLE payments ADD CONSTRAINT payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE payments ADD CONSTRAINT payments_owner_type_check CHECK (owner_type IN ('user', 'organization'));
ALTER TABLE payments ADD CONSTRAINT payments_owner_shape_check CHECK (
    (owner_type = 'user' AND owner_id = user_id AND user_id IS NOT NULL)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL AND user_id IS NULL)
);
CREATE INDEX payments_owner_idx ON payments(owner_type, owner_id, created_at DESC);

ALTER TABLE usage_events
    ALTER COLUMN user_id DROP NOT NULL,
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID,
    ADD COLUMN actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
UPDATE usage_events SET owner_id = user_id, actor_user_id = user_id WHERE owner_id IS NULL;
ALTER TABLE usage_events ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE usage_events DROP CONSTRAINT IF EXISTS usage_events_user_id_fkey;
ALTER TABLE usage_events ADD CONSTRAINT usage_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
ALTER TABLE usage_events ADD CONSTRAINT usage_events_owner_type_check CHECK (owner_type IN ('user', 'organization'));
ALTER TABLE usage_events ADD CONSTRAINT usage_events_owner_shape_check CHECK (
    (owner_type = 'user' AND owner_id = user_id AND user_id IS NOT NULL)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL AND user_id IS NULL)
);
CREATE INDEX usage_events_owner_created_idx ON usage_events(owner_type, owner_id, created_at DESC);
CREATE INDEX usage_events_actor_created_idx ON usage_events(actor_user_id, created_at DESC);

-- Retain workspace identity for asynchronous file ingestion workers.
ALTER TABLE memory_file_ingest_tasks
    ADD COLUMN owner_type TEXT NOT NULL DEFAULT 'user',
    ADD COLUMN owner_id UUID,
    ADD COLUMN actor_user_id UUID REFERENCES users(id) ON DELETE SET NULL;
UPDATE memory_file_ingest_tasks SET owner_id = user_id, actor_user_id = user_id WHERE owner_id IS NULL;
ALTER TABLE memory_file_ingest_tasks ALTER COLUMN owner_id SET NOT NULL;
ALTER TABLE memory_file_ingest_tasks ADD CONSTRAINT memory_file_ingest_tasks_owner_type_check CHECK (owner_type IN ('user', 'organization'));
ALTER TABLE memory_file_ingest_tasks ADD CONSTRAINT memory_file_ingest_tasks_owner_shape_check CHECK (
    (owner_type = 'user' AND owner_id = user_id)
    OR (owner_type = 'organization' AND owner_id IS NOT NULL AND user_id IS NOT NULL)
);
CREATE INDEX memory_file_ingest_tasks_owner_idx ON memory_file_ingest_tasks(owner_type, owner_id, created_at DESC);

-- +goose Down
DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM subscriptions WHERE owner_type = 'organization')
       OR EXISTS (SELECT 1 FROM token_balances WHERE owner_type = 'organization')
       OR EXISTS (SELECT 1 FROM payments WHERE owner_type = 'organization')
       OR EXISTS (SELECT 1 FROM usage_events WHERE owner_type = 'organization')
       OR EXISTS (SELECT 1 FROM memory_file_ingest_tasks WHERE owner_type = 'organization') THEN
        RAISE EXCEPTION '00051_workspace_billing contains organization billing data; export it before rollback';
    END IF;
END $$;

DROP INDEX IF EXISTS memory_file_ingest_tasks_owner_idx;
ALTER TABLE memory_file_ingest_tasks DROP CONSTRAINT IF EXISTS memory_file_ingest_tasks_owner_shape_check;
ALTER TABLE memory_file_ingest_tasks DROP CONSTRAINT IF EXISTS memory_file_ingest_tasks_owner_type_check;
ALTER TABLE memory_file_ingest_tasks DROP COLUMN IF EXISTS actor_user_id;
ALTER TABLE memory_file_ingest_tasks DROP COLUMN IF EXISTS owner_id;
ALTER TABLE memory_file_ingest_tasks DROP COLUMN IF EXISTS owner_type;

DROP INDEX IF EXISTS usage_events_actor_created_idx;
DROP INDEX IF EXISTS usage_events_owner_created_idx;
ALTER TABLE usage_events DROP CONSTRAINT IF EXISTS usage_events_owner_shape_check;
ALTER TABLE usage_events DROP CONSTRAINT IF EXISTS usage_events_owner_type_check;
ALTER TABLE usage_events DROP CONSTRAINT IF EXISTS usage_events_user_id_fkey;
ALTER TABLE usage_events DROP COLUMN IF EXISTS actor_user_id;
ALTER TABLE usage_events DROP COLUMN IF EXISTS owner_id;
ALTER TABLE usage_events DROP COLUMN IF EXISTS owner_type;
ALTER TABLE usage_events ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE usage_events ADD CONSTRAINT usage_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

DROP INDEX IF EXISTS payments_owner_idx;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_owner_shape_check;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_owner_type_check;
ALTER TABLE payments DROP CONSTRAINT IF EXISTS payments_user_id_fkey;
ALTER TABLE payments DROP COLUMN IF EXISTS created_by_user_id;
ALTER TABLE payments DROP COLUMN IF EXISTS owner_id;
ALTER TABLE payments DROP COLUMN IF EXISTS owner_type;
ALTER TABLE payments ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE payments ADD CONSTRAINT payments_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

DROP INDEX IF EXISTS token_balances_owner_consume_idx;
ALTER TABLE token_balances DROP CONSTRAINT IF EXISTS token_balances_owner_shape_check;
ALTER TABLE token_balances DROP CONSTRAINT IF EXISTS token_balances_owner_type_check;
ALTER TABLE token_balances DROP CONSTRAINT IF EXISTS token_balances_user_id_fkey;
ALTER TABLE token_balances DROP COLUMN IF EXISTS owner_id;
ALTER TABLE token_balances DROP COLUMN IF EXISTS owner_type;
ALTER TABLE token_balances ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE token_balances ADD CONSTRAINT token_balances_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;

DROP INDEX IF EXISTS subscriptions_owner_idx;
DROP INDEX IF EXISTS subscriptions_one_active_per_owner;
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_owner_shape_check;
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_owner_type_check;
ALTER TABLE subscriptions DROP CONSTRAINT IF EXISTS subscriptions_user_id_fkey;
ALTER TABLE subscriptions DROP COLUMN IF EXISTS owner_id;
ALTER TABLE subscriptions DROP COLUMN IF EXISTS owner_type;
ALTER TABLE subscriptions ALTER COLUMN user_id SET NOT NULL;
ALTER TABLE subscriptions ADD CONSTRAINT subscriptions_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
CREATE UNIQUE INDEX subscriptions_one_active_per_user ON subscriptions(user_id) WHERE status = 'active';