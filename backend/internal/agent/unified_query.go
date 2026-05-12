package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"sync"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/memory"
)

type UnifiedQueryLayer struct {
	InstanceID       uuid.UUID `json:"instance_id"`
	MemoryType       string    `json:"memory_type"`
	Role             string    `json:"role"`
	Message          string    `json:"message"`
	TokensUsed       int64     `json:"tokens_used"`
	Error            string    `json:"error,omitempty"`
	RetrievalScore   float64   `json:"retrieval_score,omitempty"`
	LayerSynthesized bool      `json:"layer_synthesized,omitempty"`
}

type UnifiedQueryResult struct {
	Query             string               `json:"query"`
	Message           string               `json:"message"`
	Layers            []UnifiedQueryLayer  `json:"layers"`
	LayersUsed        []string             `json:"layers_used"`
	LayersSkip        []string             `json:"layers_skipped"`
	TotalTokens       int64                `json:"tokens_used"`
	MergeStrategy     string               `json:"merge_strategy"`
	Synthesized       bool                 `json:"synthesized"`
	SynthesisModel    string               `json:"synthesis_model,omitempty"`
	MaxContextTokens  int                  `json:"max_context_tokens"`
}

type agentQueryRuntimeConfig struct {
	MergeStrategy    string
	MaxContextTokens int
	SynthesisModel   string
	LayerWeights     map[string]float64
	FinalSynthesize  bool
}

func parseAgentRuntimeConfig(raw json.RawMessage) agentQueryRuntimeConfig {
	out := agentQueryRuntimeConfig{
		MergeStrategy:    DefaultMergeStrategy,
		MaxContextTokens: DefaultMaxContextTokens,
		SynthesisModel:   "",
		LayerWeights:     map[string]float64{},
		FinalSynthesize:  DefaultFinalSynthesize(),
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil || m == nil {
		return out
	}
	if v, ok := m["merge_strategy"].(string); ok {
		s := strings.ToLower(strings.TrimSpace(v))
		if s == "weighted" || s == "priority" || s == "all" {
			out.MergeStrategy = s
		}
	}
	if v, ok := m["max_context_tokens"].(float64); ok && v > 0 {
		out.MaxContextTokens = int(v)
	}
	if v, ok := m["max_context_tokens"].(int); ok && v > 0 {
		out.MaxContextTokens = v
	}
	for _, key := range []string{"synthesis_model", "synthesisModel"} {
		if v, ok := m[key].(string); ok && strings.TrimSpace(v) != "" {
			out.SynthesisModel = strings.TrimSpace(v)
			break
		}
	}
	if v, ok := m["final_synthesize"].(bool); ok {
		out.FinalSynthesize = v
	}
	if v, ok := m["finalSynthesize"].(bool); ok {
		out.FinalSynthesize = v
	}
	if lw, ok := m["layer_weights"].(map[string]any); ok {
		for k, val := range lw {
			kk := strings.ToLower(strings.TrimSpace(k))
			switch x := val.(type) {
			case float64:
				out.LayerWeights[kk] = x
			case int:
				out.LayerWeights[kk] = float64(x)
			}
		}
	}
	out.SynthesisModel = ResolveSynthesisModel(out.SynthesisModel)
	return out
}

func maxCitationScore(cites []memory.Citation) float64 {
	var m float64
	for _, c := range cites {
		if float64(c.Score) > m {
			m = float64(c.Score)
		}
	}
	return m
}

func buildLayerExcerpt(msg string, qr *memory.QueryResult) string {
	msg = strings.TrimSpace(msg)
	var b strings.Builder
	b.WriteString(msg)
	if qr != nil && len(qr.Citations) > 0 {
		b.WriteString("\n")
		n := len(qr.Citations)
		if n > 4 {
			n = 4
		}
		for i := 0; i < n; i++ {
			sn := strings.TrimSpace(qr.Citations[i].Snippet)
			if sn == "" {
				continue
			}
			b.WriteString("- ")
			b.WriteString(sn)
			b.WriteString("\n")
		}
	}
	return strings.TrimSpace(b.String())
}

func runeBudgetFromTokens(maxTok int) int {
	if maxTok < 512 {
		maxTok = 512
	}
	return maxTok * 4
}

func trimRunes(s string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	r := []rune(s)
	if len(r) <= maxRunes {
		return s
	}
	return string(r[:maxRunes]) + "…"
}

type layerSlot struct {
	detail LayerDetail
	ul     UnifiedQueryLayer
	qr     *memory.QueryResult
}

func layerWeight(wmap map[string]float64, memoryType string) float64 {
	w := wmap[strings.ToLower(strings.TrimSpace(memoryType))]
	if w <= 0 {
		return 1
	}
	return w
}

func selectForMerge(strategy string, slots []layerSlot, maxTok int, wmap map[string]float64) []layerSlot {
	budget := runeBudgetFromTokens(maxTok)
	// successful = no error and some content
	ok := make([]layerSlot, 0, len(slots))
	for _, s := range slots {
		if strings.TrimSpace(s.ul.Error) != "" {
			continue
		}
		ex := buildLayerExcerpt(s.ul.Message, s.qr)
		if ex == "" {
			continue
		}
		ok = append(ok, s)
	}
	if len(ok) == 0 {
		return nil
	}
	switch strings.ToLower(strings.TrimSpace(strategy)) {
	case "weighted":
		type scored struct {
			s layerSlot
			v float64
		}
		var xs []scored
		for _, s := range ok {
			mt := strings.ToLower(strings.TrimSpace(s.detail.MemoryType))
			var base float64
			if s.qr != nil {
				base = maxCitationScore(s.qr.Citations)
			}
			if base <= 0 {
				base = 0.1
			}
			xs = append(xs, scored{s: s, v: base * layerWeight(wmap, mt)})
		}
		sort.Slice(xs, func(i, j int) bool {
			if xs[i].v != xs[j].v {
				return xs[i].v > xs[j].v
			}
			return xs[i].s.detail.Priority < xs[j].s.detail.Priority
		})
		out := make([]layerSlot, 0, len(xs))
		used := 0
		for _, x := range xs {
			s2 := x.s
			ex := buildLayerExcerpt(s2.ul.Message, s2.qr)
			rn := utf8.RuneCountInString(ex)
			if used+rn > budget {
				remain := budget - used
				if remain < 80 {
					break
				}
				s2.ul.Message = trimRunes(ex, remain)
				rn = utf8.RuneCountInString(s2.ul.Message)
			}
			out = append(out, s2)
			used += rn
		}
		return out
	case "priority":
		out := make([]layerSlot, 0, len(ok))
		used := 0
		for _, s := range ok {
			s2 := s
			ex := buildLayerExcerpt(s2.ul.Message, s2.qr)
			rn := utf8.RuneCountInString(ex)
			if used+rn > budget {
				remain := budget - used
				if remain < 80 {
					break
				}
				s2.ul.Message = trimRunes(ex, remain)
				rn = utf8.RuneCountInString(s2.ul.Message)
			}
			out = append(out, s2)
			used += rn
		}
		return out
	default: // all — include every successful layer; split context budget across them
		out := make([]layerSlot, 0, len(ok))
		per := budget / len(ok)
		if per < 120 {
			per = 120
		}
		for _, s := range ok {
			s2 := s
			ex := buildLayerExcerpt(s2.ul.Message, s2.qr)
			s2.ul.Message = trimRunes(ex, per)
			out = append(out, s2)
		}
		return out
	}
}

func mergedConcatMessage(selected []layerSlot) string {
	var parts []string
	for _, s := range selected {
		label := s.detail.MemoryType
		if len(label) > 0 {
			label = strings.ToUpper(label[:1]) + label[1:]
		}
		parts = append(parts, fmt.Sprintf("[%s] %s", label, strings.TrimSpace(s.ul.Message)))
	}
	return strings.Join(parts, "\n")
}

// retrieveAgentLayerSlots runs parallel memory.Query for enabled layers (unified query retrieval phase).
func (s *Service) retrieveAgentLayerSlots(ctx context.Context, agentID, userID uuid.UUID, q string, topK int, userScope, sessScope *string) (agentQueryRuntimeConfig, []layerSlot, []string, error) {
	a, layers, err := s.GetWithLayers(ctx, agentID, userID)
	if err != nil {
		return agentQueryRuntimeConfig{}, nil, nil, err
	}
	q = strings.TrimSpace(q)
	if q == "" {
		return agentQueryRuntimeConfig{}, nil, nil, memory.ErrEmptyQuery
	}
	cfg := parseAgentRuntimeConfig(a.Config)

	var skipped []string
	type job struct{ d LayerDetail }
	active := make([]job, 0)
	for _, d := range layers {
		if !d.Enabled {
			skipped = append(skipped, strings.ToLower(d.MemoryType)+":"+d.InstanceID.String())
			continue
		}
		active = append(active, job{d: d})
	}
	sort.Slice(active, func(i, j int) bool {
		pi := active[i].d.Priority
		pj := active[j].d.Priority
		if pi != pj {
			return pi < pj
		}
		return active[i].d.MemoryType < active[j].d.MemoryType
	})

	synthOff := false
	slots := make([]layerSlot, len(active))
	var wg sync.WaitGroup
	for idx, j := range active {
		idx, j := idx, j
		wg.Add(1)
		go func() {
			defer wg.Done()
			d := j.d
			mt := strings.ToLower(strings.TrimSpace(d.MemoryType))
			ul := UnifiedQueryLayer{InstanceID: d.InstanceID, MemoryType: d.MemoryType, Role: d.Role}
			if mt == "working" {
				ul.Message = fmt.Sprintf(`Working layer "%s": use PUT /instances/{instance_id}/working/sessions/{{session}}/keys/{{key}} to read/write; text query API does not apply.`, strings.TrimSpace(d.Role))
				ul.TokensUsed = 0
				slots[idx] = layerSlot{detail: d, ul: ul, qr: nil}
				return
			}
			res, err := s.mem.Query(ctx, userID, d.InstanceID, memory.QueryInput{
				Query:        q,
				TopK:         topK,
				UserScope:    userScope,
				SessionScope: sessScope,
				Synthesize:   &synthOff,
			})
			if err != nil {
				ul.Error = err.Error()
				slots[idx] = layerSlot{detail: d, ul: ul, qr: nil}
				return
			}
			ul.Message = res.Message
			ul.TokensUsed = res.TokensUsed
			ul.RetrievalScore = maxCitationScore(res.Citations)
			ul.LayerSynthesized = res.Synthesized
			slots[idx] = layerSlot{detail: d, ul: ul, qr: res}
		}()
	}
	wg.Wait()
	return cfg, slots, skipped, nil
}

// UnifiedQuery runs parallel memory.Query per layer, merges per agent config, optionally synthesizes one answer.
func (s *Service) UnifiedQuery(ctx context.Context, agentID uuid.UUID, userID uuid.UUID, q string, topK int, userScope *string, sessScope *string) (*UnifiedQueryResult, error) {
	cfg, slots, skipped, err := s.retrieveAgentLayerSlots(ctx, agentID, userID, q, topK, userScope, sessScope)
	if err != nil {
		return nil, err
	}
	q = strings.TrimSpace(q)

	out := make([]UnifiedQueryLayer, len(slots))
	for i := range slots {
		out[i] = slots[i].ul
	}

	var used []string
	var total int64
	for _, slot := range slots {
		if strings.TrimSpace(slot.ul.Error) != "" {
			skipped = append(skipped, slot.ul.MemoryType+":"+slot.ul.InstanceID.String()+" (error)")
			continue
		}
		if strings.TrimSpace(slot.ul.Message) == "" && (slot.qr == nil || len(slot.qr.Citations) == 0) {
			continue
		}
		used = append(used, slot.ul.MemoryType+":"+slot.ul.InstanceID.String())
		total += slot.ul.TokensUsed
	}

	selected := selectForMerge(cfg.MergeStrategy, slots, cfg.MaxContextTokens, cfg.LayerWeights)
	merged := mergedConcatMessage(selected)
	if strings.TrimSpace(merged) == "" {
		merged = "No layer returned a substantive answer."
		for _, slot := range slots {
			if slot.ul.Error != "" {
				skipped = append(skipped, slot.ul.MemoryType+" (error)")
			}
		}
	}

	finalMsg := merged
	synth := false
	if cfg.FinalSynthesize && len(selected) > 0 && s.mem != nil {
		synLayers := make([]memory.AgentSynthLayer, 0, len(selected))
		for _, sli := range selected {
			ex := buildLayerExcerpt(sli.ul.Message, sli.qr)
			if ex == "" {
				continue
			}
			synLayers = append(synLayers, memory.AgentSynthLayer{
				MemoryType: sli.detail.MemoryType,
				Role:       sli.detail.Role,
				Content:    ex,
			})
		}
		if len(synLayers) > 0 {
			ans, synthTok, errSyn := s.mem.AgentSynthesizeUnifiedAnswer(ctx, userID, q, synLayers, cfg.SynthesisModel)
			if errSyn == nil && strings.TrimSpace(ans) != "" {
				finalMsg = ans
				synth = true
				total += synthTok
			}
		}
	}

	s.recordAgentQuery(ctx, userID, agentID, total, cfg.MergeStrategy, synth)

	return &UnifiedQueryResult{
		Query:            q,
		Message:          finalMsg,
		Layers:           out,
		LayersUsed:       used,
		LayersSkip:       skipped,
		TotalTokens:      total,
		MergeStrategy:    cfg.MergeStrategy,
		Synthesized:      synth,
		SynthesisModel:   cfg.SynthesisModel,
		MaxContextTokens: cfg.MaxContextTokens,
	}, nil
}
