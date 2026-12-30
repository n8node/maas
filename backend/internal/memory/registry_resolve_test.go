package memory

import (
	"errors"
	"testing"

	"github.com/n8node/maas/backend/internal/openrouter"
)

func TestSelectChatForRoleDoesNotFallbackWhenRouteIsSelected(t *testing.T) {
	fallbackCalls := 0
	fallback := func() *openrouter.ChatClient {
		fallbackCalls++
		return &openrouter.ChatClient{BaseURL: "https://platform.example"}
	}

	if client := selectChatForRole(true, false, nil, fallback); client != nil {
		t.Fatalf("selectChatForRole() = %#v, want nil when selected route client is unavailable", client)
	}
	if fallbackCalls != 0 {
		t.Fatalf("fallback was called %d times, want 0", fallbackCalls)
	}
}

func TestSelectChatForRoleUsesFallbackWhenNoRouteExists(t *testing.T) {
	want := &openrouter.ChatClient{BaseURL: "https://platform.example"}
	if got := selectChatForRole(false, false, nil, func() *openrouter.ChatClient { return want }); got != want {
		t.Fatalf("selectChatForRole() = %#v, want fallback client", got)
	}
}

func TestSelectDocumentExtractionClientUsesSelectedVisionAndExtractionRoutes(t *testing.T) {
	visionClient := &openrouter.ChatClient{BaseURL: "https://vision-proxy.example"}
	extractionClient := &openrouter.ChatClient{BaseURL: "https://extraction-proxy.example"}
	legacyClient := &openrouter.ChatClient{BaseURL: "https://legacy-direct.example"}
	fallbackCalls := 0
	fallback := func() (*openrouter.ChatClient, string) {
		fallbackCalls++
		return legacyClient, "legacy-model"
	}

	client, model := selectDocumentExtractionClient(true, visionClient, "vision-model", true, extractionClient, "extraction-model", fallback)
	if client != visionClient || model != "vision-model" || fallbackCalls != 0 {
		t.Fatalf("vision route result = (%p, %q), fallback calls=%d", client, model, fallbackCalls)
	}

	client, model = selectDocumentExtractionClient(false, nil, "", true, extractionClient, "extraction-model", fallback)
	if client != extractionClient || model != "extraction-model" || fallbackCalls != 0 {
		t.Fatalf("extraction route result = (%p, %q), fallback calls=%d", client, model, fallbackCalls)
	}
}

func TestSelectDocumentExtractionClientFailsClosedForBrokenSelectedRoute(t *testing.T) {
	fallbackCalls := 0
	fallback := func() (*openrouter.ChatClient, string) {
		fallbackCalls++
		return &openrouter.ChatClient{BaseURL: "https://legacy-direct.example"}, "legacy-model"
	}

	client, model := selectDocumentExtractionClient(true, nil, "", false, nil, "", fallback)
	if client != nil || model != "" || fallbackCalls != 0 {
		t.Fatalf("broken vision route result = (%p, %q), fallback calls=%d", client, model, fallbackCalls)
	}
}

func TestPlatformEmbeddingsUseRegistryWhenConfiguredOrLookupFails(t *testing.T) {
	if !platformEmbeddingsUseRegistry("platform", true, nil) {
		t.Fatal("configured platform route must use the registry")
	}
	if !platformEmbeddingsUseRegistry("platform", false, errors.New("database unavailable")) {
		t.Fatal("registry lookup errors must not enable legacy fallback")
	}
	if platformEmbeddingsUseRegistry("platform", false, nil) {
		t.Fatal("unconfigured platform route should preserve legacy fallback")
	}
	if platformEmbeddingsUseRegistry("byok", true, nil) {
		t.Fatal("BYOK mode must not be forced through the platform registry")
	}
}

func TestRegistryEmbeddingOutputDimensionUsesDatabaseVectorWidth(t *testing.T) {
	defaultDimension := openrouter.DefaultEmbedDim()
	otherDimension := defaultDimension * 2

	tests := []struct {
		name     string
		modelDim *int
		want     int
	}{
		{name: "unknown model dimension", want: defaultDimension},
		{name: "matching model dimension", modelDim: &defaultDimension, want: defaultDimension},
		{name: "provider metadata does not match vector column", modelDim: &otherDimension, want: defaultDimension},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := registryEmbeddingOutputDimension(test.modelDim); got != test.want {
				t.Fatalf("registryEmbeddingOutputDimension() = %d, want %d", got, test.want)
			}
		})
	}
}
