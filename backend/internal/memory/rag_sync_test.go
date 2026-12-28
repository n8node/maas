package memory

import (
	"strings"
	"testing"
)

func TestContentHashText_normalizesWhitespace(t *testing.T) {
	a := ContentHashText("  hello world  \n")
	b := ContentHashText("hello world")
	if a != b {
		t.Fatalf("expected same hash after trim, got %q vs %q", a, b)
	}
	if len(a) != 64 {
		t.Fatalf("expected sha256 hex length 64, got %d", len(a))
	}
}

func TestContentHashText_differsOnContent(t *testing.T) {
	a := ContentHashText("alpha")
	b := ContentHashText("beta")
	if a == b {
		t.Fatal("expected different hashes for different content")
	}
}

func TestContentHashEqual(t *testing.T) {
	h := ContentHashText("doc")
	stored := h
	if !contentHashEqual(&stored, h) {
		t.Fatal("expected equal hashes")
	}
	wrong := "deadbeef"
	if contentHashEqual(&wrong, h) {
		t.Fatal("expected mismatch")
	}
	if contentHashEqual(nil, h) {
		t.Fatal("nil stored hash should not match")
	}
}

func TestContentHashText_emptyAfterTrim(t *testing.T) {
	h := ContentHashText("   \t\n  ")
	if h == "" {
		t.Fatal("hash of whitespace-only should still be deterministic non-empty")
	}
	if strings.TrimSpace("   ") == "" && len(h) != 64 {
		t.Fatal("expected valid sha256 hex")
	}
}

func TestIngestBatchProgress(t *testing.T) {
	tests := []struct {
		name      string
		completed int
		total     int
		want      float32
	}{
		{name: "nothing started", completed: 0, total: 4, want: 0},
		{name: "half complete", completed: 2, total: 4, want: 0.5},
		{name: "complete", completed: 4, total: 4, want: 1},
		{name: "clamped", completed: 5, total: 4, want: 1},
		{name: "no total", completed: 1, total: 0, want: 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := ingestBatchProgress(tt.completed, tt.total); got != tt.want {
				t.Fatalf("ingestBatchProgress(%d, %d) = %v, want %v", tt.completed, tt.total, got, tt.want)
			}
		})
	}
}
