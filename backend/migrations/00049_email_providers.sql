-- +goose Up

CREATE TABLE email_smtp_providers (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
    host TEXT NOT NULL CHECK (length(host) BETWEEN 1 AND 255),
    port INT NOT NULL CHECK (port BETWEEN 1 AND 65535),
    username_enc BYTEA,
    password_enc BYTEA,
    encryption TEXT NOT NULL CHECK (encryption IN ('tls', 'starttls')),
    from_name TEXT NOT NULL CHECK (length(from_name) BETWEEN 1 AND 200),
    from_email TEXT NOT NULL,
    reply_to_email TEXT NOT NULL DEFAULT '',
    enabled BOOLEAN NOT NULL DEFAULT FALSE,
    is_default BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    CHECK (NOT is_default OR enabled),
    CHECK ((username_enc IS NULL) = (password_enc IS NULL))
);

CREATE UNIQUE INDEX email_smtp_providers_single_default_idx
    ON email_smtp_providers (is_default) WHERE is_default;
CREATE INDEX email_smtp_providers_enabled_updated_idx
    ON email_smtp_providers (enabled, updated_at DESC);

-- +goose Down

DO $$
BEGIN
    IF EXISTS (SELECT 1 FROM email_smtp_providers) THEN
        RAISE EXCEPTION '00049_email_providers contains SMTP settings; export them before rollback';
    END IF;
END $$;

DROP TABLE IF EXISTS email_smtp_providers;