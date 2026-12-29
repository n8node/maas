package llm

import (
	"context"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestHTTPAdapterTestOperationEmbeddingsValidatesDimension(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/embeddings" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer secret" {
			t.Fatal("missing authorization")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"embedding":[0.1,0.2]}]}`))
	}))
	defer server.Close()

	dimensions := 2
	adapter := NewHTTPAdapter(ProviderOpenAI, server.URL+"/v1", Credentials{"api_key": "secret"}, server.Client())
	if err := adapter.TestOperation(context.Background(), OperationEmbeddings, "embedding-model", &dimensions); err != nil {
		t.Fatalf("embedding test failed: %v", err)
	}
	dimensions = 3
	if err := adapter.TestOperation(context.Background(), OperationEmbeddings, "embedding-model", &dimensions); err == nil {
		t.Fatal("expected dimension validation error")
	}
}

func TestHTTPAdapterTestOperationAnthropicChatUsesProviderWireFormat(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/v1/messages" {
			t.Fatalf("path = %s", r.URL.Path)
		}
		if r.Header.Get("x-api-key") != "secret" {
			t.Fatal("missing anthropic api key")
		}
		if r.Header.Get("anthropic-version") == "" {
			t.Fatal("missing anthropic version")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"content":[{"text":"ok"}]}`))
	}))
	defer server.Close()

	adapter := NewHTTPAdapter(ProviderAnthropic, server.URL+"/v1", Credentials{"api_key": "secret"}, server.Client())
	if err := adapter.TestOperation(context.Background(), OperationSynthesis, "claude-test", nil); err != nil {
		t.Fatalf("chat test failed: %v", err)
	}
}
