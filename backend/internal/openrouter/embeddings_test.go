package openrouter

import (
	"context"
	"io"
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

func TestEmbedSendsOpenAICompatibleRequest(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/embeddings" {
			t.Errorf("path = %q, want /api/v1/embeddings", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer secret-key" {
			t.Errorf("authorization header was not sent")
		}
		if r.Header.Get("HTTP-Referer") != "" || r.Header.Get("X-Title") != "" {
			t.Errorf("unexpected optional attribution headers: referer=%q title=%q", r.Header.Get("HTTP-Referer"), r.Header.Get("X-Title"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"embedding":[0.1,0.2]}]}`))
	}))
	defer server.Close()

	client := NewEmbeddingClientRaw(server.URL+"/api/v1", "secret-key", "test-embedding", 2)
	vectors, err := client.Embed(context.Background(), []string{"hello"})
	if err != nil {
		t.Fatalf("Embed() error = %v", err)
	}
	if len(vectors) != 1 || len(vectors[0]) != 2 {
		t.Fatalf("Embed() = %v, want one two-dimensional vector", vectors)
	}
}

type roundTripFunc func(*http.Request) (*http.Response, error)

func (f roundTripFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return f(request)
}

func TestOpenRouterEmbedSendsAttributionHeaders(t *testing.T) {
	client := NewEmbeddingClientRaw("https://openrouter.ai/api/v1", "secret-key", "test-embedding", 2)
	client.HTTP = &http.Client{Transport: roundTripFunc(func(request *http.Request) (*http.Response, error) {
		if request.Header.Get("HTTP-Referer") != "https://mnemoniqa.com" || request.Header.Get("X-Title") != "Mnemoniqa" {
			t.Errorf("OpenRouter attribution headers = (%q, %q)", request.Header.Get("HTTP-Referer"), request.Header.Get("X-Title"))
		}
		return &http.Response{
			StatusCode: http.StatusOK,
			Header:     make(http.Header),
			Body:       io.NopCloser(strings.NewReader(`{"data":[{"embedding":[0.1,0.2]}]}`)),
			Request:    request,
		}, nil
	})}
	if _, err := client.Embed(context.Background(), []string{"route test"}); err != nil {
		t.Fatalf("Embed() error = %v", err)
	}
}

func TestExtractDocumentTextMatchesRouteTestAuthorizationHeaders(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/chat/completions" {
			t.Errorf("path = %q, want /api/v1/chat/completions", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer secret-key" {
			t.Errorf("authorization header was not sent")
		}
		if r.Header.Get("HTTP-Referer") != "" || r.Header.Get("X-Title") != "" {
			t.Errorf("unexpected optional attribution headers: referer=%q title=%q", r.Header.Get("HTTP-Referer"), r.Header.Get("X-Title"))
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"choices":[{"message":{"content":"document text"}}]}`))
	}))
	defer server.Close()

	client := NewChatClientRaw(server.URL+"/api/v1", "secret-key", "vision-model")
	text, _, err := client.ExtractDocumentText(context.Background(), "vision-model", "sample.pdf", "application/pdf", []byte("test"))
	if err != nil {
		t.Fatalf("ExtractDocumentText() error = %v", err)
	}
	if text != "document text" {
		t.Fatalf("ExtractDocumentText() = %q, want document text", text)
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
