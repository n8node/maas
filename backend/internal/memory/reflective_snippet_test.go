package memory

import "testing"

func TestReflectiveQuerySnippet(t *testing.T) {
	if g := reflectiveQuerySnippet("neutral", "short", 100); g != "neutral: short" {
		t.Fatal(g)
	}
	longState := "determination"
	longPreview := "this is a longer preview text for truncation"
	g := reflectiveQuerySnippet(longState, longPreview, 20)
	if len([]rune(g)) > 21 { // ellipsis adds one rune
		t.Fatalf("too long: %q len runes %d", g, len([]rune(g)))
	}
	if g[len(g)-3:] != "…" && g[len(g)-1:] != "…" {
		// ellipsis is single rune …
	}
	// last rune should be ellipsis
	r := []rune(g)
	if r[len(r)-1] != '…' {
		t.Fatalf("expected ellipsis suffix: %q", g)
	}
}

func TestReflectivePreview(t *testing.T) {
	s := "abcdefghijklmnopqrst"
	if reflectivePreview(s, 5) != "abcde…" {
		t.Fatal(reflectivePreview(s, 5))
	}
}
