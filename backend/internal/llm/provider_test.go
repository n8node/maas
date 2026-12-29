package llm

import (
	"strings"
	"testing"
)

func TestCapabilityForOperation(t *testing.T) {
	cases := []struct {
		operation  Operation
		capability Capability
	}{
		{OperationExtraction, CapabilityChat}, {OperationEmbeddings, CapabilityEmbeddings},
		{OperationSearchIndexing, CapabilityEmbeddings}, {OperationAudio, CapabilityAudio},
		{OperationVision, CapabilityVision}, {OperationReranking, CapabilityReranking},
	}
	for _, tc := range cases {
		if got := CapabilityForOperation(tc.operation); got != tc.capability {
			t.Fatalf("%s: got %s, want %s", tc.operation, got, tc.capability)
		}
	}
}

func TestValidateRoutingRejectsMissingCapabilityMetadata(t *testing.T) {
	if err := ValidateRouting(string(OperationSynthesis), nil); err == nil || !strings.Contains(err.Error(), "metadata") {
		t.Fatalf("expected missing metadata error, got %v", err)
	}
}

func TestValidateRoutingRejectsMissingCapability(t *testing.T) {
	if err := ValidateRouting(string(OperationEmbeddings), []Capability{CapabilityChat}); err == nil {
		t.Fatal("expected embeddings capability error")
	}
	if err := ValidateRouting(string(OperationSynthesis), []Capability{CapabilityChat}); err != nil {
		t.Fatalf("chat routing should be valid: %v", err)
	}
}

func TestNormalizeProviderType(t *testing.T) {
	if got := NormalizeProviderType("Giga-Chat"); got != ProviderGigaChat {
		t.Fatalf("got %q", got)
	}
	if got := NormalizeProviderType("openai-compatible"); got != ProviderOpenAICompatible {
		t.Fatalf("got %q", got)
	}
}
