-- +goose Up
-- Снимки контекста для быстрого чтения (reasoning read-path)

CREATE TABLE agent_context_snapshots (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    agent_id UUID NOT NULL REFERENCES agents(id) ON DELETE CASCADE,
    user_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope_user_id TEXT,
    scope_session_id TEXT,
    
    -- Содержимое снимка
    combined_context TEXT NOT NULL DEFAULT '',
    total_tokens INT NOT NULL DEFAULT 0,
    max_context_tokens INT NOT NULL DEFAULT 8000,
    truncated BOOLEAN NOT NULL DEFAULT false,
    
    -- Метаданные слоёв
    layers_used TEXT[] NOT NULL DEFAULT '{}',
    layers_skipped TEXT[] NOT NULL DEFAULT '{}',
    layer_details JSONB NOT NULL DEFAULT '[]',
    
    -- Статус freshness
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    is_stale BOOLEAN NOT NULL DEFAULT false,
    stale_reason TEXT,
    
    -- Версионирование для отката
    version INT NOT NULL DEFAULT 1,
    parent_snapshot_id UUID REFERENCES agent_context_snapshots(id) ON DELETE SET NULL,
    
    -- Уникальный индекс на комбинацию (agent, user, session)
    CONSTRAINT agent_context_snapshots_unique_scope 
        UNIQUE (agent_id, scope_user_id, scope_session_id)
);

-- Индексы для быстрого поиска
CREATE INDEX agent_context_snapshots_agent_idx 
    ON agent_context_snapshots (agent_id, is_stale, updated_at DESC);
    
CREATE INDEX agent_context_snapshots_user_idx 
    ON agent_context_snapshots (user_id, updated_at DESC);
    
CREATE INDEX agent_context_snapshots_stale_idx 
    ON agent_context_snapshots (is_stale, updated_at) 
    WHERE is_stale = true;

-- Триггер для автоматического обновления updated_at.
-- Goose по умолчанию режет SQL по ";" — тело функции нужно обернуть в StatementBegin/StatementEnd.
-- +goose StatementBegin
CREATE OR REPLACE FUNCTION update_snapshot_timestamp()
RETURNS TRIGGER AS $fn$
BEGIN
    NEW.updated_at = now();
    RETURN NEW;
END;
$fn$ LANGUAGE plpgsql;
-- +goose StatementEnd

CREATE TRIGGER trigger_update_snapshot_timestamp
    BEFORE UPDATE ON agent_context_snapshots
    FOR EACH ROW
    EXECUTE PROCEDURE update_snapshot_timestamp();

-- Таблица истории версий снимков (для отката)
CREATE TABLE agent_context_snapshot_history (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    snapshot_id UUID NOT NULL REFERENCES agent_context_snapshots(id) ON DELETE CASCADE,
    version INT NOT NULL,
    combined_context TEXT NOT NULL,
    total_tokens INT NOT NULL,
    layers_used TEXT[] NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    rollback_reason TEXT
);

CREATE INDEX agent_context_snapshot_history_snapshot_idx 
    ON agent_context_snapshot_history (snapshot_id, version DESC);

-- +goose Down

DROP TRIGGER IF EXISTS trigger_update_snapshot_timestamp ON agent_context_snapshots;
DROP FUNCTION IF EXISTS update_snapshot_timestamp();

DROP TABLE IF EXISTS agent_context_snapshot_history;
DROP TABLE IF EXISTS agent_context_snapshots;
