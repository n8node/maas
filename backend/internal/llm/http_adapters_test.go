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

func TestKieAdapterDoesNotClaimModelDiscovery(t *testing.T) {
	adapter := NewHTTPAdapter(ProviderKieAI, "https://api.kie.ai", Credentials{"api_key": "secret"}, http.DefaultClient)
	if _, err := adapter.ListModels(context.Background()); err == nil || !strings.Contains(err.Error(), "manually") {
		t.Fatalf("unexpected error %v", err)
	}
}
