package openrouter

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestEmbeddingEndpointNormalizesBaseURL(t *testing.T) {
	tests := []struct {
		name string
		base string
		want string
	}{
		{"openrouter base", "https://openrouter.ai/api/v1", "https://openrouter.ai/api/v1/embeddings"},
		{"trailing slash", "https://openrouter.ai/api/v1/", "https://openrouter.ai/api/v1/embeddings"},
		{"already endpoint", "https://api.example.test/v1/embeddings", "https://api.example.test/v1/embeddings"},
		{"openrouter host", "https://openrouter.ai", "https://openrouter.ai/api/v1/embeddings"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got, err := embeddingEndpoint(tt.base)
			if err != nil {
				t.Fatalf("embeddingEndpoint() error = %v", err)
			}
			if got != tt.want {
				t.Fatalf("embeddingEndpoint() = %q, want %q", got, tt.want)
			}
		})
	}
}

func TestEmbeddingEndpointRejectsCompletionURL(t *testing.T) {
	if _, err := embeddingEndpoint("https://api.example.test/v1/chat/completions"); err == nil {
		t.Fatal("embeddingEndpoint() accepted a chat completion URL")
	}
}

func TestEmbedErrorIncludesEndpointAndModelWithoutKey(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusForbidden)
		_, _ = w.Write([]byte(`{"error":"Access denied by security policy."}`))
	}))
	defer server.Close()
	client := NewEmbeddingClientRaw(server.URL+"/v1", "secret-key", "test-embedding", 1536)
	_, err := client.Embed(context.Background(), []string{"hello"})
	if err == nil || !strings.Contains(err.Error(), "test-embedding") || !strings.Contains(err.Error(), "/v1/embeddings") {
		t.Fatalf("Embed() error = %v, want endpoint and model", err)
	}
	if strings.Contains(err.Error(), "secret-key") {
		t.Fatalf("Embed() leaked API key: %v", err)
	}
}
