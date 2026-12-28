package llm

import "testing"

func TestChooseRouteSkipsIncompatibleCandidate(t *testing.T) {
	got, err := ChooseRoute(OperationEmbeddings, []RouteCandidate{
		{ScopeType: "user", ProviderID: "p1", ModelID: "chat", Capabilities: []Capability{CapabilityChat}},
		{ScopeType: "platform", ProviderID: "p2", ModelID: "embed", Capabilities: []Capability{CapabilityEmbeddings}},
	})
	if err != nil {
		t.Fatal(err)
	}
	if got.ProviderID != "p2" {
		t.Fatalf("got %q", got.ProviderID)
	}
}
