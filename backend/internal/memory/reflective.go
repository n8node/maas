package memory

import (
	"context"
	"fmt"
	"strconv"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/models"
)

var reflectiveAllowedStates = map[string]struct{}{
	"frustration": {}, "anxiety": {}, "exhaustion": {}, "clarity": {}, "inspiration": {}, "joy": {},
	"confusion": {}, "neutral": {}, "determination": {}, "overwhelmed": {}, "insight": {}, "other": {},
}

// ReflectiveReaction is a stored per-episode reaction row (dashboard table).
type ReflectiveReaction struct {
	ID              string    `json:"id"`
	ReactionState   string    `json:"reaction_state"`
	EpistemicStatus string    `json:"epistemic"`
	ScopeUserID     string    `json:"user_id"`
	Intensity       float64   `json:"intensity"`
	Valence         string    `json:"valence,omitempty"`
	CreatedAt       time.Time `json:"created_at"`
}

// ReflectiveStats aggregates dashboard KPIs for a reflective instance.
type ReflectiveStats struct {
	PatternsCount     int     `json:"patterns_count"`
	PatternsSub       string  `json:"patterns_sub"`
	TensionsCount     int     `json:"tensions_count"`
	TensionsSub       string  `json:"tensions_sub"`
	ReactionsCount    int     `json:"reactions_count"`
	UsersTracked      int     `json:"users_tracked"`
	ReactionsSub      string  `json:"reactions_sub"`
	AvgConfidence     float64 `json:"avg_confidence"`
	PctInferred       int     `json:"pct_inferred"`
	AvgConfidenceSub  string  `json:"avg_confidence_sub"`
	RepairQueue       int     `json:"repair_queue"`
	RepairQueueSub    string  `json:"repair_queue_sub"`
}

func reflectivePreview(s string, max int) string {
	s = strings.TrimSpace(s)
	if max <= 0 {
		max = 280
	}
	r := []rune(s)
	if len(r) <= max {
		return string(r)
	}
	return string(r[:max]) + "…"
}

func reflectiveConsentRequired(inst *models.MemoryInstance) bool {
	raw, ok := inst.Config["privacy"]
	if !ok {
		return false
	}
	m, ok := raw.(map[string]any)
	if !ok {
		return false
	}
	v, ok := m["consent_required_on_ingest"].(bool)
	return ok && v
}

func (s *Service) ingestReflective(
	ctx context.Context,
	userID, instanceID uuid.UUID,
	inst *models.MemoryInstance,
	in IngestInput,
) (*IngestResult, error) {
	text := strings.TrimSpace(in.Text)
	if text == "" {
		return nil, ErrEmptyContent
	}
	if reflectiveConsentRequired(inst) {
		if in.Consent == nil || !*in.Consent {
			return nil, fmt.Errorf("consent required: set consent to true for this reflective instance")
		}
	}
	state := strings.ToLower(strings.TrimSpace(ptrStr(in.ReactionState)))
	if state == "" {
		state = "neutral"
	}
	if _, ok := reflectiveAllowedStates[state]; !ok {
		return nil, fmt.Errorf("invalid reaction_state")
	}
	epistemic := strings.ToLower(strings.TrimSpace(ptrStr(in.Epistemic)))
	if epistemic != "explicit" && epistemic != "inferred" {
		epistemic = "inferred"
	}
	intensity := 0.5
	if in.Intensity != nil {
		intensity = clamp01(*in.Intensity)
	}
	valence := strings.ToLower(strings.TrimSpace(ptrStr(in.Valence)))
	if valence != "positive" && valence != "negative" && valence != "neutral" {
		valence = "neutral"
	}
	uid := ""
	if in.UserScope != nil {
		uid = strings.TrimSpace(*in.UserScope)
	}
	preview := reflectivePreview(text, 400)
	_ = s.bill.EnsureWelcomeSubscription(ctx, userID)
	tokCost := estimateTokens(text)
	instPtr := instanceID
	if err := s.bill.ConsumeTokensWithUsage(ctx, userID, tokCost, &billing.UsageLedger{
		Operation:  "ingest",
		InstanceID: &instPtr,
		MemoryType: "reflective",
	}); err != nil {
		return nil, err
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO reflective_reactions (
			instance_id, scope_user_id, reaction_state, epistemic_status, intensity, valence, content_preview
		) VALUES ($1,$2,$3,$4,$5,$6,$7)`,
		instanceID, uid, state, epistemic, intensity, valence, preview,
	)
	if err != nil {
		return nil, err
	}
	return &IngestResult{ChunksAdded: 1, TokensConsumed: tokCost}, nil
}

func ptrStr(p *string) string {
	if p == nil {
		return ""
	}
	return *p
}

// ReflectiveStats returns KPI aggregates; patterns/tensions remain 0 until dedicated tables exist.
func (s *Service) ReflectiveStats(ctx context.Context, userID, instanceID uuid.UUID) (*ReflectiveStats, error) {
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "reflective" {
		return nil, fmt.Errorf("not a reflective instance")
	}
	var reactions, users, repair, inferredN int
	var avg float64
	err = s.pool.QueryRow(ctx, `
		SELECT
			COUNT(*)::int,
			COUNT(DISTINCT NULLIF(TRIM(scope_user_id), ''))::int,
			COALESCE(AVG(intensity)::float8, 0),
			COUNT(*) FILTER (WHERE epistemic_status = 'inferred')::int,
			COUNT(*) FILTER (WHERE intensity < 0.25)::int
		FROM reflective_reactions
		WHERE instance_id = $1`,
		instanceID,
	).Scan(&reactions, &users, &avg, &inferredN, &repair)
	if err != nil {
		return nil, err
	}
	pct := 0
	if reactions > 0 {
		pct = (inferredN * 100) / reactions
	}
	return &ReflectiveStats{
		PatternsCount:    0,
		PatternsSub:      "≥3 episodes each",
		TensionsCount:    0,
		TensionsSub:      "0 unresolved",
		ReactionsCount:   reactions,
		UsersTracked:     users,
		ReactionsSub:     fmt.Sprintf("%d users tracked", users),
		AvgConfidence:    avg,
		PctInferred:      pct,
		AvgConfidenceSub: fmt.Sprintf("%d%% inferred", pct),
		RepairQueue:      repair,
		RepairQueueSub:   "low intensity",
	}, nil
}

// ListReflectiveReactions returns recent reactions for the dashboard table.
func (s *Service) ListReflectiveReactions(ctx context.Context, userID, instanceID uuid.UUID, userScope *string, limit int) ([]ReflectiveReaction, error) {
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "reflective" {
		return nil, fmt.Errorf("not a reflective instance")
	}
	if limit < 1 {
		limit = 100
	}
	if limit > 500 {
		limit = 500
	}
	var rows pgx.Rows
	if userScope != nil && strings.TrimSpace(*userScope) != "" {
		u := strings.TrimSpace(*userScope)
		rows, err = s.pool.Query(ctx, `
			SELECT id, reaction_state, epistemic_status, scope_user_id, intensity, valence, created_at
			FROM reflective_reactions
			WHERE instance_id = $1 AND scope_user_id = $2
			ORDER BY created_at DESC
			LIMIT $3`,
			instanceID, u, limit)
	} else {
		rows, err = s.pool.Query(ctx, `
			SELECT id, reaction_state, epistemic_status, scope_user_id, intensity, valence, created_at
			FROM reflective_reactions
			WHERE instance_id = $1
			ORDER BY created_at DESC
			LIMIT $2`,
			instanceID, limit)
	}
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ReflectiveReaction, 0)
	for rows.Next() {
		var rid int64
		var r ReflectiveReaction
		if err := rows.Scan(&rid, &r.ReactionState, &r.EpistemicStatus, &r.ScopeUserID, &r.Intensity, &r.Valence, &r.CreatedAt); err != nil {
			return nil, err
		}
		r.ID = strconv.FormatInt(rid, 10)
		out = append(out, r)
	}
	return out, rows.Err()
}
