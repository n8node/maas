package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"math"
	"strings"

	"github.com/google/uuid"
)

// AgentLayerHealth is a per-layer snapshot for GET /agents/:id/health.
type AgentLayerHealth struct {
	InstanceID uuid.UUID       `json:"instance_id"`
	MemoryType string          `json:"memory_type"`
	Role       string          `json:"role"`
	Enabled    bool            `json:"enabled"`
	Priority   int             `json:"priority"`
	Name       string          `json:"name"`
	OK         bool            `json:"ok"`
	Score      *float64        `json:"score,omitempty"`
	Detail     json.RawMessage `json:"detail,omitempty"`
	Error      string          `json:"error,omitempty"`
}

// UnifiedHealthReport aggregates memory-type-specific stats for each agent layer.
type UnifiedHealthReport struct {
	AgentID          uuid.UUID          `json:"agent_id"`
	Layers           []AgentLayerHealth `json:"layers"`
	Summary          string             `json:"summary"`
	QueriesLast24h   int64              `json:"queries_last_24h"`
	QueriesLast7d    int64              `json:"queries_last_7d"`
}

func ptrF64Health(v float64) *float64 {
	x := v
	return &x
}

// UnifiedHealth loads best-effort health metrics from each attached instance.
func (s *Service) UnifiedHealth(ctx context.Context, agentID, userID uuid.UUID) (*UnifiedHealthReport, error) {
	a, layers, err := s.GetWithLayers(ctx, agentID, userID)
	if err != nil {
		return nil, err
	}
	out := make([]AgentLayerHealth, 0, len(layers))
	var okN, badN int
	for _, d := range layers {
		h := AgentLayerHealth{
			InstanceID: d.InstanceID,
			MemoryType: d.MemoryType,
			Role:       d.Role,
			Enabled:    d.Enabled,
			Priority:   d.Priority,
			Name:       d.Name,
		}
		if !d.Enabled {
			h.OK = true
			h.Score = ptrF64Health(0)
			raw, _ := json.Marshal(map[string]any{"status": "layer_disabled"})
			h.Detail = raw
			out = append(out, h)
			okN++
			continue
		}
		mt := strings.ToLower(strings.TrimSpace(d.MemoryType))
		switch mt {
		case "rag":
			st, err := s.mem.RAGDashboardStats(ctx, userID, d.InstanceID)
			if err != nil {
				h.Error = err.Error()
				badN++
			} else {
				h.OK = true
				sc := math.Min(1, math.Log10(float64(st.ChunkCount+1))/3)
				if st.SourceCount > 0 && st.ChunkCount == 0 {
					sc *= 0.6
				}
				h.Score = ptrF64Health(sc)
				raw, _ := json.Marshal(st)
				h.Detail = raw
				okN++
			}
		case "wiki":
			wh, err := s.mem.WikiHealth(ctx, userID, d.InstanceID)
			if err != nil {
				h.Error = err.Error()
				badN++
			} else {
				h.OK = true
				sc := wh.Purity * (1.0 - wh.StaleRatio*0.7)
				if sc < 0 {
					sc = 0
				}
				if sc > 1 {
					sc = 1
				}
				h.Score = ptrF64Health(sc)
				raw, _ := json.Marshal(wh)
				h.Detail = raw
				okN++
			}
		case "episodic":
			eh, err := s.mem.EpisodicStats(ctx, userID, d.InstanceID)
			if err != nil {
				h.Error = err.Error()
				badN++
			} else {
				h.OK = true
				sc := math.Min(1, float64(eh.EpisodesCount)/80+0.15)
				h.Score = ptrF64Health(sc)
				raw, _ := json.Marshal(eh)
				h.Detail = raw
				okN++
			}
		case "graph":
			gs, err := s.mem.GraphStats(ctx, userID, d.InstanceID)
			if err != nil {
				h.Error = err.Error()
				badN++
			} else {
				h.OK = true
				sc := gs.AvgConfidence
				if gs.RepairOpenCount > 0 {
					sc *= 0.82
				}
				if gs.DisputedCount > 0 {
					sc *= 0.88
				}
				if gs.EntitiesCount == 0 {
					sc = 0.15
				}
				h.Score = ptrF64Health(math.Max(0, math.Min(1, sc)))
				raw, _ := json.Marshal(gs)
				h.Detail = raw
				okN++
			}
		case "working":
			ws, err := s.mem.WorkingStats(ctx, userID, d.InstanceID)
			if err != nil {
				h.Error = err.Error()
				badN++
			} else {
				h.OK = true
				sc := 0.55
				if ws.KeysTotal > 0 {
					sc = math.Min(1, 0.45+math.Log10(float64(ws.KeysTotal+1))/5)
				}
				h.Score = ptrF64Health(sc)
				raw, _ := json.Marshal(ws)
				h.Detail = raw
				okN++
			}
		case "reflective":
			rs, err := s.mem.ReflectiveStats(ctx, userID, d.InstanceID)
			if err != nil {
				h.Error = err.Error()
				badN++
			} else {
				h.OK = true
				sc := rs.AvgConfidence
				if rs.ReactionsCount == 0 {
					sc = 0.1
				}
				h.Score = ptrF64Health(math.Max(0, math.Min(1, sc)))
				raw, _ := json.Marshal(rs)
				h.Detail = raw
				okN++
			}
		default:
			h.Error = fmt.Sprintf("unknown memory_type %q", mt)
			badN++
		}
		out = append(out, h)
	}

	summary := fmt.Sprintf("%d layer(s) reported metrics", okN)
	if badN > 0 {
		summary = fmt.Sprintf("%d ok, %d failed to load health", okN, badN)
	}
	var q24, q7 int64
	if n24, n7, qerr := s.agentQueryCounts(ctx, userID, agentID); qerr == nil {
		q24, q7 = n24, n7
	}
	return &UnifiedHealthReport{
		AgentID:        a.ID,
		Layers:         out,
		Summary:        summary,
		QueriesLast24h: q24,
		QueriesLast7d:  q7,
	}, nil
}
