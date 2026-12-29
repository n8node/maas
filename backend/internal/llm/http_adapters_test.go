package llm

import (
	"context"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHTTPAdapterListsModelsWithoutExposingCredentials(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/models" {
			t.Fatalf("path %s", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer secret" {
			t.Fatalf("authorization not forwarded")
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"data":[{"id":"model-a"},{"id":"model-a"},{"id":"model-b"}]}`))
	}))
	defer server.Close()
	adapter := NewHTTPAdapter(ProviderOpenAI, server.URL, Credentials{"api_key": "secret"}, server.Client())
	models, err := adapter.ListModels(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if strings.Join(models, ",") != "model-a,model-b" {
		t.Fatalf("models %v", models)
	}
}

func TestOpenRouterModelDiscoveryMergesCapabilityCatalogs(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		switch r.URL.Path {
		case "/models":
			_, _ = w.Write([]byte(`{"data":[{"id":"openai/gpt-4o","architecture":{"input_modalities":["text","image"],"output_modalities":["text"]},"endpoints":["/api/v1/chat/completions"]}]}`))
		case "/embeddings/models":
			_, _ = w.Write([]byte(`{"data":[{"id":"openai/text-embedding-3-small","architecture":{"input_modalities":["text"],"output_modalities":["embeddings"]},"endpoints":["/api/v1/embeddings"]},{"id":"openai/gpt-4o","architecture":{"input_modalities":["text"],"output_modalities":["embeddings"]},"endpoints":["/api/v1/embeddings"]}]}`))
		case "/rerank/models", "/audio/transcriptions/models":
			_, _ = w.Write([]byte(`{"data":[]}`))
		default:
			t.Fatalf("unexpected path %s", r.URL.Path)
		}
	}))
	defer server.Close()
	adapter := NewHTTPAdapter(ProviderOpenRouter, server.URL, Credentials{"api_key": "secret"}, server.Client())
	models, err := adapter.ListDiscoveredModels(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(models) != 2 {
		t.Fatalf("expected duplicate IDs across catalogs to merge, got %#v", models)
	}
	var embedding, shared DiscoveredModel
	for _, model := range models {
		switch model.ID {
		case "openai/text-embedding-3-small":
			embedding = model
		case "openai/gpt-4o":
			shared = model
		}
	}
	if !Supports(embedding.Capabilities, CapabilityEmbeddings) {
		t.Fatalf("embedding capability missing: %#v", embedding)
	}
	if embedding.EmbeddingDimensions == nil || *embedding.EmbeddingDimensions != 1536 {
		t.Fatalf("known embedding dimensions missing: %#v", embedding)
	}
	if !Supports(shared.Capabilities, CapabilityChat) || !Supports(shared.Capabilities, CapabilityEmbeddings) {
		t.Fatalf("shared model capabilities were not merged: %#v", shared)
	}
}

func TestKieModelListUsesAuthenticatedCreditEndpoint(t *testing.T) {
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.URL.Path != "/api/v1/chat/credit" {
			t.Fatalf("path %s", r.URL.Path)
		}
		if r.Header.Get("Authorization") != "Bearer secret" {
			t.Fatalf("missing bearer")
		}
		_, _ = w.Write([]byte(`{"code":200,"msg":"success","data":12.5}`))
	}))
	defer server.Close()
	adapter := NewHTTPAdapter(ProviderKieAI, server.URL, Credentials{"api_key": "secret"}, server.Client())
	models, err := adapter.ListModels(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if len(models) < 20 || !strings.Contains(strings.Join(models, ","), "gpt-image-2-text-to-image") {
		t.Fatalf("unexpected model catalog: %v", models)
	}
}
