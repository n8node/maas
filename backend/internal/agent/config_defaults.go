package agent

import (
	"encoding/json"
	"strings"
)

// OpenRouter model IDs for dashboard presets (NewAgentWizard smart-* values).
const (
	SynthModelSmartDefault  = "anthropic/claude-sonnet-4"
	SynthModelSmartBalanced = "anthropic/claude-3.5-sonnet"
	SynthModelSmartFast     = "openai/gpt-4o-mini"
)

// ResolveSynthesisModel maps UI presets to OpenRouter model IDs; other values are trimmed and passed through.
func ResolveSynthesisModel(m string) string {
	s := strings.ToLower(strings.TrimSpace(m))
	switch s {
	case "smart-default":
		return SynthModelSmartDefault
	case "smart-balanced":
		return SynthModelSmartBalanced
	case "smart-fast":
		return SynthModelSmartFast
	default:
		return strings.TrimSpace(m)
	}
}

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
