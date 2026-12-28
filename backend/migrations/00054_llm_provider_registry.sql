-- +goose Up

-- Capability-aware provider registry. Existing platform_llm_settings and
-- user_llm_settings remain the compatibility source until callers migrate.
CREATE TABLE IF NOT EXISTS llm_provider_configs (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope_type TEXT NOT NULL CHECK (scope_type IN ('platform', 'user', 'organization')),
    scope_id UUID,
    display_name TEXT NOT NULL,
    provider_type TEXT NOT NULL,
    base_url TEXT NOT NULL DEFAULT '',
    auth_config_enc BYTEA,
    extra_config_enc BYTEA,
    enabled BOOLEAN NOT NULL DEFAULT true,
    proxy_id UUID,
    last_check_ok BOOLEAN,
    last_check_message TEXT NOT NULL DEFAULT '',
    last_check_latency_ms INT,
    last_checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((scope_type = 'platform' AND scope_id IS NULL) OR (scope_type <> 'platform' AND scope_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS llm_provider_configs_platform_name_uq
    ON llm_provider_configs(scope_type, display_name) WHERE scope_type = 'platform';
CREATE INDEX IF NOT EXISTS llm_provider_configs_scope_idx ON llm_provider_configs(scope_type, scope_id, enabled);

CREATE TABLE IF NOT EXISTS llm_models (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    provider_id UUID NOT NULL REFERENCES llm_provider_configs(id) ON DELETE CASCADE,
    model_id TEXT NOT NULL,
    display_name TEXT NOT NULL DEFAULT '',
    capabilities JSONB NOT NULL DEFAULT '[]'::jsonb,
    context_window BIGINT,
    embedding_dimensions INT,
    enabled BOOLEAN NOT NULL DEFAULT true,
    manual BOOLEAN NOT NULL DEFAULT false,
    last_check_ok BOOLEAN,
    last_checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(provider_id, model_id)
);
CREATE INDEX IF NOT EXISTS llm_models_provider_enabled_idx ON llm_models(provider_id, enabled);

CREATE TABLE IF NOT EXISTS llm_model_routing (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope_type TEXT NOT NULL CHECK (scope_type IN ('platform', 'user', 'organization')),
    scope_id UUID,
    operation TEXT NOT NULL,
    provider_id UUID NOT NULL REFERENCES llm_provider_configs(id) ON DELETE RESTRICT,
    model_id UUID NOT NULL REFERENCES llm_models(id) ON DELETE RESTRICT,
    fallback_provider_id UUID REFERENCES llm_provider_configs(id) ON DELETE RESTRICT,
    fallback_model_id UUID REFERENCES llm_models(id) ON DELETE RESTRICT,
    enabled BOOLEAN NOT NULL DEFAULT true,
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((scope_type = 'platform' AND scope_id IS NULL) OR (scope_type <> 'platform' AND scope_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS llm_model_routing_scope_operation_uq
    ON llm_model_routing(scope_type, scope_id, operation);

CREATE TABLE IF NOT EXISTS llm_proxies (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    scope_type TEXT NOT NULL CHECK (scope_type IN ('platform', 'user', 'organization')),
    scope_id UUID,
    display_name TEXT NOT NULL,
    protocol TEXT NOT NULL CHECK (protocol IN ('http', 'https')),
    host TEXT NOT NULL,
    port INT NOT NULL CHECK (port BETWEEN 1 AND 65535),
    username_enc BYTEA,
    password_enc BYTEA,
    enabled BOOLEAN NOT NULL DEFAULT true,
    last_check_ok BOOLEAN,
    last_check_message TEXT NOT NULL DEFAULT '',
    last_checked_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK ((scope_type = 'platform' AND scope_id IS NULL) OR (scope_type <> 'platform' AND scope_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS llm_proxies_scope_idx ON llm_proxies(scope_type, scope_id, enabled);
ALTER TABLE llm_provider_configs
    ADD CONSTRAINT llm_provider_configs_proxy_fk FOREIGN KEY (proxy_id) REFERENCES llm_proxies(id) ON DELETE SET NULL;

-- +goose Down
DROP TABLE IF EXISTS llm_model_routing;
DROP TABLE IF EXISTS llm_models;
DROP TABLE IF EXISTS llm_provider_configs;
DROP TABLE IF EXISTS llm_proxies;
