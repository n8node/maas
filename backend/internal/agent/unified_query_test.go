package agent

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/n8node/maas/backend/internal/memory"
)

func TestDefaultAgentConfigJSON(t *testing.T) {
	b := DefaultAgentConfigJSON()
	var m map[string]any
	if err := json.Unmarshal(b, &m); err != nil {
		t.Fatal(err)
	}
	if m["merge_strategy"] != DefaultMergeStrategy {
		t.Fatalf("merge_strategy got %v want %q", m["merge_strategy"], DefaultMergeStrategy)
	}
	if int(m["max_context_tokens"].(float64)) != DefaultMaxContextTokens {
		t.Fatalf("max_context_tokens: %v", m["max_context_tokens"])
	}
	if m["final_synthesize"] != true {
		t.Fatalf("final_synthesize: %v", m["final_synthesize"])
	}
}

func TestParseAgentRuntimeConfig_emptyUsesDefaults(t *testing.T) {
	c := parseAgentRuntimeConfig(nil)
	if c.MergeStrategy != DefaultMergeStrategy || c.MaxContextTokens != DefaultMaxContextTokens || !c.FinalSynthesize {
		t.Fatalf("%+v", c)
	}
}

func TestParseAgentRuntimeConfig_overrides(t *testing.T) {
	raw := json.RawMessage(`{"merge_strategy":"all","max_context_tokens":4000,"final_synthesize":false,"layer_weights":{"rag":0.5}}`)
	c := parseAgentRuntimeConfig(raw)
	if c.MergeStrategy != "all" || c.MaxContextTokens != 4000 || c.FinalSynthesize {
		t.Fatalf("%+v", c)
	}
	if c.LayerWeights["rag"] != 0.5 {
		t.Fatalf("%+v", c.LayerWeights)
	}
}

func TestMaxCitationScore(t *testing.T) {
	if v := maxCitationScore([]memory.Citation{{Score: 0.3}, {Score: 0.8}}); v < 0.79 || v > 0.81 {
		t.Fatalf("got %v", v)
	}
	if v := maxCitationScore(nil); v != 0 {
		t.Fatalf("got %v", v)
	}
}

func TestTrimRunes(t *testing.T) {
	if trimRunes("abcde", 3) != "abc…" {
		t.Fatal(trimRunes("abcde", 3))
	}
	if trimRunes("hi", 10) != "hi" {
		t.Fatal()
	}
}

func TestSelectForMerge_weightedOrdersByScore(t *testing.T) {
	slots := []layerSlot{
		{
			detail: LayerDetail{MemoryType: "episodic", Priority: 2},
			ul:     UnifiedQueryLayer{Message: "low"},
			qr:     &memory.QueryResult{Citations: []memory.Citation{{Score: 0.2, Snippet: "x"}}},
		},
		{
			detail: LayerDetail{MemoryType: "rag", Priority: 9},
			ul:     UnifiedQueryLayer{Message: "high"},
			qr:     &memory.QueryResult{Citations: []memory.Citation{{Score: 0.95, Snippet: "y"}}},
		},
	}
	out := selectForMerge("weighted", slots, 8000, map[string]float64{})
	if len(out) < 2 {
		t.Fatalf("len %d", len(out))
	}
	if out[0].detail.MemoryType != "rag" {
		t.Fatalf("first is %s", out[0].detail.MemoryType)
	}
}

func TestMergedConcatMessage(t *testing.T) {
	s := mergedConcatMessage([]layerSlot{
		{detail: LayerDetail{MemoryType: "rag"}, ul: UnifiedQueryLayer{Message: "one"}},
	})
	if !strings.Contains(s, "Rag") || !strings.Contains(s, "one") {
		t.Fatal(s)
	}
}
