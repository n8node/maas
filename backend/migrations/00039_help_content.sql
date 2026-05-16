-- +goose Up

CREATE TABLE help_articles (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    slug TEXT NOT NULL UNIQUE,
    title TEXT NOT NULL,
    locale TEXT NOT NULL DEFAULT 'en',
    status TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'published', 'archived')),
    content_html TEXT NOT NULL DEFAULT '',
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX help_articles_status_idx ON help_articles (status, locale, updated_at DESC);

CREATE TABLE help_article_assignments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    article_id UUID NOT NULL REFERENCES help_articles(id) ON DELETE CASCADE,
    match_type TEXT NOT NULL CHECK (match_type IN ('exact', 'template', 'prefix', 'global')),
    route_pattern TEXT NOT NULL DEFAULT '/',
    audience TEXT NOT NULL DEFAULT 'both' CHECK (audience IN ('user', 'superadmin', 'both')),
    priority INT NOT NULL DEFAULT 0,
    enabled BOOLEAN NOT NULL DEFAULT true,
    created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX help_assignments_lookup_idx
    ON help_article_assignments (enabled, audience, match_type, priority DESC, updated_at DESC);
CREATE INDEX help_assignments_article_idx
    ON help_article_assignments (article_id, updated_at DESC);

-- +goose Down

DROP TABLE IF EXISTS help_article_assignments;
DROP TABLE IF EXISTS help_articles;
