package platformsettings

import (
	"context"
	"errors"
	"fmt"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// ErrGraphPromptTooShort / ErrGraphPromptTooLong wrap validation failures from SetGraphExtractSystemPrompt.
var (
	ErrGraphPromptTooShort = errors.New("graph extract system prompt: too short")
	ErrGraphPromptTooLong  = errors.New("graph extract system prompt: too long")
)

// KeyGraphExtractSystemPrompt is the platform_settings row for graph ingest extraction.
const KeyGraphExtractSystemPrompt = "graph_extract_system_prompt"

// DefaultGraphExtractSystemPrompt is used when the DB value is missing or empty.
// Keep in sync with migration 00018_platform_settings.sql seed.
const DefaultGraphExtractSystemPrompt = `You extract a small knowledge graph from the user's text.
Return ONLY a single JSON object (no markdown fences), shape:
{"entities":[{"name":"short unique label","entity_type":"e.g. person/product/component/organization/concept","description":"one sentence"}],
"relations":[{"from_name":"must match an entity name","to_name":"must match an entity name","relation_type":"snake_case e.g. depends_on, part_of, enables"}]}
Rules: at most 24 entities and 36 relations. Every relation must reference entity names exactly as in entities[].name. Use UTF-8. If no graph-like content, return {"entities":[],"relations":[]}.`

const (
	minGraphExtractPromptRunes = 32
	maxGraphExtractPromptRunes = 100_000
)

// ResolveGraphExtractSystemPrompt returns the configured prompt or the default.
func ResolveGraphExtractSystemPrompt(ctx context.Context, pool *pgxpool.Pool) string {
	var v string
	err := pool.QueryRow(ctx, `SELECT value FROM platform_settings WHERE key = $1`, KeyGraphExtractSystemPrompt).Scan(&v)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return DefaultGraphExtractSystemPrompt
		}
		return DefaultGraphExtractSystemPrompt
	}
	v = strings.TrimSpace(v)
	if v == "" {
		return DefaultGraphExtractSystemPrompt
	}
	return v
}

// SetGraphExtractSystemPrompt upserts the graph ingest system prompt.
func SetGraphExtractSystemPrompt(ctx context.Context, pool *pgxpool.Pool, value string) error {
	value = strings.TrimSpace(value)
	n := len([]rune(value))
	if n < minGraphExtractPromptRunes {
		return fmt.Errorf("%w (min %d runes)", ErrGraphPromptTooShort, minGraphExtractPromptRunes)
	}
	if n > maxGraphExtractPromptRunes {
		return fmt.Errorf("%w (max %d runes)", ErrGraphPromptTooLong, maxGraphExtractPromptRunes)
	}
	_, err := pool.Exec(ctx, `
		INSERT INTO platform_settings (key, value, updated_at)
		VALUES ($1, $2, now())
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()
	`, KeyGraphExtractSystemPrompt, value)
	return err
}
