package agent

import "encoding/json"

// Defaults for agent JSON config — keep in sync with DB column default (see migrations).
const (
	DefaultMergeStrategy    = "weighted"
	DefaultMaxContextTokens = 8000
)

// DefaultFinalSynthesize is the default for the final LLM merge pass after layer retrieval.
func DefaultFinalSynthesize() bool { return true }

// DefaultAgentConfigJSON returns canonical JSON for a newly created agent (single source of truth).
func DefaultAgentConfigJSON() []byte {
	m := map[string]any{
		"merge_strategy":     DefaultMergeStrategy,
		"max_context_tokens": DefaultMaxContextTokens,
		"final_synthesize":   DefaultFinalSynthesize(),
	}
	b, _ := json.Marshal(m)
	return b
}
