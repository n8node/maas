package llm

import "fmt"

// RouteCandidate is an already-authorized provider/model pair. Resolver code
// can order candidates by user, organization, platform, then explicit fallback.
type RouteCandidate struct {
	ScopeType    string
	ProviderID   string
	ModelID      string
	Capabilities []Capability
	Fallback     bool
}

func ChooseRoute(operation Operation, candidates []RouteCandidate) (RouteCandidate, error) {
	required := CapabilityForOperation(operation)
	for _, candidate := range candidates {
		if !Supports(candidate.Capabilities, required) {
			continue
		}
		if candidate.ProviderID == "" || candidate.ModelID == "" {
			continue
		}
		return candidate, nil
	}
	return RouteCandidate{}, fmt.Errorf("no configured model supports %s", operation)
}
