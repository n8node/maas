package memory

import (
	"fmt"
	"strings"
)

const (
	defaultChunkSizeTokens = 512
	defaultOverlapTokens   = 64
	minChunkSizeTokens     = 128
	maxChunkSizeTokens     = 2048
	maxOverlapTokens       = 512
	runesPerTokenApprox    = 4
)

type chunkingConfig struct {
	ChunkSizeTokens int
	OverlapTokens   int
}

func defaultChunkingConfig() chunkingConfig {
	return chunkingConfig{
		ChunkSizeTokens: defaultChunkSizeTokens,
		OverlapTokens:   defaultOverlapTokens,
	}
}

func normalizeInstanceConfigByType(memoryType string, cfg map[string]any) (map[string]any, error) {
	out := cloneMapAny(cfg)
	switch memoryType {
	case "rag", "wiki":
		c, err := strictChunkingConfig(out)
		if err != nil {
			return nil, err
		}
		out["chunking"] = map[string]any{
			"chunk_size_tokens": c.ChunkSizeTokens,
			"overlap_tokens":    c.OverlapTokens,
		}
	case "graph":
		var err error
		out, err = normalizeGraphInstanceConfig(out)
		if err != nil {
			return nil, err
		}
	}
	return out, nil
}

func strictChunkingConfig(cfg map[string]any) (chunkingConfig, error) {
	c := defaultChunkingConfig()
	raw, ok := cfg["chunking"]
	if !ok || raw == nil {
		return c, nil
	}
	section, ok := raw.(map[string]any)
	if !ok {
		return c, fmt.Errorf("chunking must be an object")
	}
	if v, ok := section["chunk_size_tokens"]; ok {
		n, ok := numberToInt(v)
		if !ok {
			return c, fmt.Errorf("chunking.chunk_size_tokens must be a number")
		}
		c.ChunkSizeTokens = n
	}
	if v, ok := section["overlap_tokens"]; ok {
		n, ok := numberToInt(v)
		if !ok {
			return c, fmt.Errorf("chunking.overlap_tokens must be a number")
		}
		c.OverlapTokens = n
	}
	if c.ChunkSizeTokens < minChunkSizeTokens || c.ChunkSizeTokens > maxChunkSizeTokens {
		return c, fmt.Errorf("chunking.chunk_size_tokens must be between %d and %d", minChunkSizeTokens, maxChunkSizeTokens)
	}
	if c.OverlapTokens < 0 || c.OverlapTokens > maxOverlapTokens {
		return c, fmt.Errorf("chunking.overlap_tokens must be between 0 and %d", maxOverlapTokens)
	}
	if c.OverlapTokens >= c.ChunkSizeTokens {
		return c, fmt.Errorf("chunking.overlap_tokens must be less than chunk_size_tokens")
	}
	return c, nil
}

func effectiveChunkingConfig(cfg map[string]any) chunkingConfig {
	c, err := strictChunkingConfig(cfg)
	if err != nil {
		return defaultChunkingConfig()
	}
	return c
}

func splitChunks(text string) []string {
	return splitChunksWithConfig(text, defaultChunkingConfig())
}

func splitChunksWithConfig(text string, cfg chunkingConfig) []string {
	t := strings.TrimSpace(text)
	if t == "" {
		return nil
	}
	runes := []rune(t)
	chunkRunes := cfg.ChunkSizeTokens * runesPerTokenApprox
	overlapRunes := cfg.OverlapTokens * runesPerTokenApprox
	if chunkRunes < 1 {
		chunkRunes = defaultChunkSizeTokens * runesPerTokenApprox
	}
	if overlapRunes < 0 {
		overlapRunes = 0
	}
	if overlapRunes >= chunkRunes {
		overlapRunes = chunkRunes / 4
		if overlapRunes >= chunkRunes {
			overlapRunes = 0
		}
	}
	step := chunkRunes - overlapRunes
	if step < 1 {
		step = chunkRunes
	}
	if len(runes) <= chunkRunes {
		return []string{t}
	}
	out := make([]string, 0, len(runes)/step+1)
	for start := 0; start < len(runes); start += step {
		end := start + chunkRunes
		if end > len(runes) {
			end = len(runes)
		}
		chunk := strings.TrimSpace(string(runes[start:end]))
		if chunk != "" {
			out = append(out, chunk)
		}
		if end == len(runes) {
			break
		}
	}
	return out
}

func cloneMapAny(src map[string]any) map[string]any {
	if src == nil {
		return map[string]any{}
	}
	out := make(map[string]any, len(src))
	for k, v := range src {
		out[k] = v
	}
	return out
}

func numberToInt(v any) (int, bool) {
	switch n := v.(type) {
	case int:
		return n, true
	case int8:
		return int(n), true
	case int16:
		return int(n), true
	case int32:
		return int(n), true
	case int64:
		return int(n), true
	case float32:
		return int(n), true
	case float64:
		return int(n), true
	default:
		return 0, false
	}
}
