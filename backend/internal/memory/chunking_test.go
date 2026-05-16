package memory

import (
	"strings"
	"testing"
)

func TestStrictChunkingConfigDefaults(t *testing.T) {
	cfg, err := strictChunkingConfig(map[string]any{})
	if err != nil {
		t.Fatalf("strictChunkingConfig returned error: %v", err)
	}
	if cfg.ChunkSizeTokens != defaultChunkSizeTokens {
		t.Fatalf("unexpected chunk size: got %d want %d", cfg.ChunkSizeTokens, defaultChunkSizeTokens)
	}
	if cfg.OverlapTokens != defaultOverlapTokens {
		t.Fatalf("unexpected overlap: got %d want %d", cfg.OverlapTokens, defaultOverlapTokens)
	}
}

func TestStrictChunkingConfigValidatesBounds(t *testing.T) {
	_, err := strictChunkingConfig(map[string]any{
		"chunking": map[string]any{
			"chunk_size_tokens": 64,
			"overlap_tokens":    8,
		},
	})
	if err == nil {
		t.Fatalf("expected error for too small chunk_size_tokens")
	}

	_, err = strictChunkingConfig(map[string]any{
		"chunking": map[string]any{
			"chunk_size_tokens": 256,
			"overlap_tokens":    256,
		},
	})
	if err == nil {
		t.Fatalf("expected error when overlap_tokens >= chunk_size_tokens")
	}
}

func TestSplitChunksWithConfigOverlap(t *testing.T) {
	text := strings.Repeat("abcd", 2000)
	cfg := chunkingConfig{
		ChunkSizeTokens: 256,
		OverlapTokens:   64,
	}
	chunks := splitChunksWithConfig(text, cfg)
	if len(chunks) < 2 {
		t.Fatalf("expected multiple chunks, got %d", len(chunks))
	}

	noOverlap := splitChunksWithConfig(text, chunkingConfig{
		ChunkSizeTokens: 256,
		OverlapTokens:   0,
	})
	if len(chunks) <= len(noOverlap) {
		t.Fatalf("expected overlap to produce more chunks: with overlap=%d without=%d", len(chunks), len(noOverlap))
	}
}
