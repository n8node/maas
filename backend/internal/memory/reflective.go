package memory

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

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
	PatternsCount    int     `json:"patterns_count"`
	PatternsSub      string  `json:"patterns_sub"`
	TensionsCount    int     `json:"tensions_count"`
	TensionsSub      string  `json:"tensions_sub"`
	ReactionsCount   int     `json:"reactions_count"`
	UsersTracked     int     `json:"users_tracked"`
	ReactionsSub     string  `json:"reactions_sub"`
	AvgConfidence    float64 `json:"avg_confidence"`
	PctInferred      int     `json:"pct_inferred"`
	AvgConfidenceSub string  `json:"avg_confidence_sub"`
	RepairQueue      int     `json:"repair_queue"`
	RepairQueueSub   string  `json:"repair_queue_sub"`
}

// ReflectivePattern is a cross-episode aggregate: same reaction_state for one user_id at least 3 times.
type ReflectivePattern struct {
	ID              string    `json:"id"`
	UserID          string    `json:"user_id"`
	ReactionState   string    `json:"reaction_state"`
	EpisodeCount    int       `json:"episode_count"`
	FirstSeen       time.Time `json:"first_seen"`
	LastSeen        time.Time `json:"last_seen"`
	Title           string    `json:"title"`
	Summary         string    `json:"summary"`
	Confidence      float64   `json:"confidence"`
}

// ReflectiveTension flags a scope where both stressful and uplifting states appear often (heuristic).
type ReflectiveTension struct {
	ID              string    `json:"id"`
	UserID          string    `json:"user_id"`
	Title           string    `json:"title"`
	Summary         string    `json:"summary"`
	NegativeCount   int       `json:"negative_count"`
	PositiveCount   int       `json:"positive_count"`
	Status          string    `json:"status"`
	LastSeen        time.Time `json:"last_seen"`
}

// ReflectiveActionLogEntry mirrors wiki-style audit rows for ingest and future tools.
type ReflectiveActionLogEntry struct {
	ID        string         `json:"id"`
	Actor     string         `json:"actor"`
	Action    string         `json:"action"`
	Payload   map[string]any `json:"payload"`
	Rationale string         `json:"rationale"`
	CreatedAt time.Time      `json:"created_at"`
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
	if err := s.billPlatformTokens(ctx, userID, tokCost, &billing.UsageLedger{
		Operation:  "ingest",
		InstanceID: &instPtr,
		MemoryType: "reflective",
	}); err != nil {
		return nil, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var reactionID int64
	err = tx.QueryRow(ctx, `
		INSERT INTO reflective_reactions (
			instance_id, scope_user_id, reaction_state, epistemic_status, intensity, valence, content_preview
		) VALUES ($1,$2,$3,$4,$5,$6,$7) RETURNING id`,
		instanceID, uid, state, epistemic, intensity, valence, preview,
	).Scan(&reactionID)
	if err != nil {
		return nil, err
	}
	payload := map[string]any{
		"reaction_id":     reactionID,
		"reaction_state":  state,
		"epistemic_status": epistemic,
		"scope_user_id":   uid,
		"intensity":       intensity,
		"valence":         valence,
	}
	payloadBytes, err := json.Marshal(payload)
	if err != nil {
		return nil, err
	}
	rationale := preview
	if len([]rune(rationale)) > 500 {
		r := []rune(rationale)
		rationale = string(r[:500]) + "…"
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO reflective_action_log (instance_id, actor, action, target_kind, payload, rationale)
		VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
		instanceID, "ingest", "reaction_ingest", "reaction", string(payloadBytes), rationale,
	)
	if err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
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

// ReflectiveStats returns KPI aggregates including pattern/tension counts derived from reactions.
func (s *Service) ReflectiveStats(ctx context.Context, userID, instanceID uuid.UUID) (*ReflectiveStats, error) {
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "reflective" {
		return nil, fmt.Errorf("not a reflective instance")
	}
	var reactions, users, repair, inferredN, patN, tenN int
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
	err = s.pool.QueryRow(ctx, `
		SELECT COUNT(*)::int FROM (
			SELECT 1
			FROM reflective_reactions
			WHERE instance_id = $1
			GROUP BY COALESCE(NULLIF(TRIM(scope_user_id), ''), ''), reaction_state
			HAVING COUNT(*) >= 3
		) t`,
		instanceID,
	).Scan(&patN)
	if err != nil {
		return nil, err
	}
	err = s.pool.QueryRow(ctx, `
		SELECT COUNT(*)::int FROM (
			SELECT 1
			FROM reflective_reactions
			WHERE instance_id = $1
			GROUP BY COALESCE(NULLIF(TRIM(scope_user_id), ''), '')
			HAVING COUNT(*) FILTER (WHERE reaction_state IN ('frustration','anxiety','exhaustion','confusion','overwhelmed')) >= 2
			   AND COUNT(*) FILTER (WHERE reaction_state IN ('clarity','inspiration','joy','insight','determination')) >= 2
		) u`,
		instanceID,
	).Scan(&tenN)
	if err != nil {
		return nil, err
	}
	pct := 0
	if reactions > 0 {
		pct = (inferredN * 100) / reactions
	}
	patSub := "≥3 identical states per user"
	if patN > 0 {
		patSub = fmt.Sprintf("%d cross-episode aggregates", patN)
	}
	tenSub := "stress + uplift both frequent"
	if tenN == 0 {
		tenSub = "needs mixed signals per user_id"
	}
	return &ReflectiveStats{
		PatternsCount:    patN,
		PatternsSub:      patSub,
		TensionsCount:    tenN,
		TensionsSub:      tenSub,
		ReactionsCount:   reactions,
		UsersTracked:     users,
		ReactionsSub:     fmt.Sprintf("%d users tracked", users),
		AvgConfidence:    avg,
		PctInferred:      pct,
		AvgConfidenceSub: fmt.Sprintf("%d%% inferred", pct),
		RepairQueue:      repair,
		RepairQueueSub:   "intensity < 0.25",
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

func reflectivePatternStableID(instanceID uuid.UUID, userKey, reactionState string) string {
	h := sha256.Sum256([]byte(instanceID.String() + "\x00" + userKey + "\x00" + reactionState))
	return "pat_" + hex.EncodeToString(h[:10])
}

func reflectiveTensionStableID(instanceID uuid.UUID, userKey string) string {
	h := sha256.Sum256([]byte(instanceID.String() + "\x00" + userKey + "\x00" + "tension"))
	return "ten_" + hex.EncodeToString(h[:10])
}

// ListReflectivePatterns returns user_id × reaction_state groups with ≥3 rows (cross-episode pattern).
func (s *Service) ListReflectivePatterns(ctx context.Context, userID, instanceID uuid.UUID, limit int) ([]ReflectivePattern, error) {
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "reflective" {
		return nil, fmt.Errorf("not a reflective instance")
	}
	if limit < 1 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	rows, err := s.pool.Query(ctx, `
		SELECT
			COALESCE(NULLIF(TRIM(scope_user_id), ''), '') AS user_key,
			reaction_state,
			COUNT(*)::int,
			MIN(created_at),
			MAX(created_at)
		FROM reflective_reactions
		WHERE instance_id = $1
		GROUP BY 1, reaction_state
		HAVING COUNT(*) >= 3
		ORDER BY COUNT(*) DESC, MAX(created_at) DESC
		LIMIT $2`,
		instanceID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ReflectivePattern, 0)
	for rows.Next() {
		var userKey, st string
		var n int
		var first, last time.Time
		if err := rows.Scan(&userKey, &st, &n, &first, &last); err != nil {
			return nil, err
		}
		displayUser := userKey
		if displayUser == "" {
			displayUser = "(no user_id)"
		}
		conf := float64(n) / 10
		if conf > 1 {
			conf = 1
		}
		out = append(out, ReflectivePattern{
			ID:            reflectivePatternStableID(instanceID, userKey, st),
			UserID:        userKey,
			ReactionState: st,
			EpisodeCount:  n,
			FirstSeen:     first,
			LastSeen:      last,
			Title:         fmt.Sprintf("Repeated %s", st),
			Summary:       fmt.Sprintf("%d episodes for %s (first %s → last %s)", n, displayUser, first.UTC().Format(time.RFC3339), last.UTC().Format(time.RFC3339)),
			Confidence:    conf,
		})
	}
	return out, rows.Err()
}

// ListReflectiveTensions lists scope_* buckets where stressful and uplifting states both appear often (heuristic).
func (s *Service) ListReflectiveTensions(ctx context.Context, userID, instanceID uuid.UUID, limit int) ([]ReflectiveTension, error) {
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "reflective" {
		return nil, fmt.Errorf("not a reflective instance")
	}
	if limit < 1 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	rows, err := s.pool.Query(ctx, `
		SELECT
			COALESCE(NULLIF(TRIM(scope_user_id), ''), '') AS user_key,
			COUNT(*) FILTER (WHERE reaction_state IN ('frustration','anxiety','exhaustion','confusion','overwhelmed'))::int,
			COUNT(*) FILTER (WHERE reaction_state IN ('clarity','inspiration','joy','insight','determination'))::int,
			MAX(created_at)
		FROM reflective_reactions
		WHERE instance_id = $1
		GROUP BY 1
		HAVING COUNT(*) FILTER (WHERE reaction_state IN ('frustration','anxiety','exhaustion','confusion','overwhelmed')) >= 2
		   AND COUNT(*) FILTER (WHERE reaction_state IN ('clarity','inspiration','joy','insight','determination')) >= 2
		ORDER BY (
			COUNT(*) FILTER (WHERE reaction_state IN ('frustration','anxiety','exhaustion','confusion','overwhelmed')) +
			COUNT(*) FILTER (WHERE reaction_state IN ('clarity','inspiration','joy','insight','determination'))
		) DESC, MAX(created_at) DESC
		LIMIT $2`,
		instanceID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ReflectiveTension, 0)
	for rows.Next() {
		var userKey string
		var negN, posN int
		var last time.Time
		if err := rows.Scan(&userKey, &negN, &posN, &last); err != nil {
			return nil, err
		}
		displayUser := userKey
		if displayUser == "" {
			displayUser = "(no user_id)"
		}
		status := "quiet"
		if time.Since(last) < 7*24*time.Hour {
			status = "monitoring"
		}
		out = append(out, ReflectiveTension{
			ID:            reflectiveTensionStableID(instanceID, userKey),
			UserID:        userKey,
			Title:         "Mixed emotional signals",
			Summary:       fmt.Sprintf("For %s: %d stressful-type vs %d uplifting-type rows (latest %s).", displayUser, negN, posN, last.UTC().Format(time.RFC3339)),
			NegativeCount: negN,
			PositiveCount: posN,
			Status:        status,
			LastSeen:      last,
		})
	}
	return out, rows.Err()
}

// ListReflectiveActionLog returns recent reflective_action_log rows for the dashboard.
func (s *Service) ListReflectiveActionLog(ctx context.Context, userID, instanceID uuid.UUID, limit int) ([]ReflectiveActionLogEntry, error) {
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
	rows, err := s.pool.Query(ctx, `
		SELECT id, actor, action, payload, rationale, created_at
		FROM reflective_action_log
		WHERE instance_id = $1
		ORDER BY created_at DESC
		LIMIT $2`,
		instanceID, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]ReflectiveActionLogEntry, 0)
	for rows.Next() {
		var id uuid.UUID
		var actor, action, rationale string
		var payloadBytes []byte
		var created time.Time
		if err := rows.Scan(&id, &actor, &action, &payloadBytes, &rationale, &created); err != nil {
			return nil, err
		}
		var payload map[string]any
		if len(payloadBytes) > 0 {
			_ = json.Unmarshal(payloadBytes, &payload)
		}
		if payload == nil {
			payload = map[string]any{}
		}
		out = append(out, ReflectiveActionLogEntry{
			ID:        id.String(),
			Actor:     actor,
			Action:    action,
			Payload:   payload,
			Rationale: rationale,
			CreatedAt: created,
		})
	}
	return out, rows.Err()
}

func reflectiveQuerySnippet(state, preview string, max int) string {
	preview = strings.TrimSpace(preview)
	if max <= 0 {
		max = 220
	}
	state = strings.TrimSpace(state)
	line := state
	if preview != "" {
		line = state + ": " + preview
	}
	r := []rune(line)
	if len(r) <= max {
		return string(r)
	}
	return string(r[:max]) + "…"
}

// queryReflective runs lexical / FTS search over stored reaction rows (preview + state).
func (s *Service) queryReflective(
	ctx context.Context,
	userID, instanceID uuid.UUID,
	_ *models.MemoryInstance,
	in QueryInput,
) (*QueryResult, error) {
	q := strings.TrimSpace(in.Query)
	if q == "" {
		return nil, ErrEmptyQuery
	}
	topK := in.TopK
	if topK < 1 {
		topK = 5
	}
	if topK > 20 {
		topK = 20
	}
	_ = s.bill.EnsureWelcomeSubscription(ctx, userID)
	tokCost := int64(80 + utf8.RuneCountInString(q)/5)
	if tokCost < 40 {
		tokCost = 40
	}
	instPtr := instanceID
	if err := s.billPlatformTokens(ctx, userID, tokCost, &billing.UsageLedger{
		Operation:  "query",
		InstanceID: &instPtr,
		MemoryType: "reflective",
	}); err != nil {
		return nil, err
	}

	limitFetch := topK * 4
	if limitFetch < 12 {
		limitFetch = 12
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, reaction_state, content_preview, intensity::float8, created_at
		FROM reflective_reactions
		WHERE instance_id = $1
		  AND ($2::text IS NULL OR TRIM(scope_user_id) = '' OR scope_user_id = $2)
		  AND (
		    (char_length(trim($3)) >= 2 AND (
		      to_tsvector('simple', coalesce(content_preview,'') || ' ' || coalesce(reaction_state,'')) @@ plainto_tsquery('simple', $3)
		      OR content_preview ILIKE '%' || $3 || '%'
		      OR reaction_state ILIKE '%' || $3 || '%'
		    ))
		    OR (char_length(trim($3)) < 2 AND (
		      content_preview ILIKE '%' || $3 || '%'
		      OR reaction_state ILIKE '%' || $3 || '%'
		    ))
		  )
		ORDER BY created_at DESC
		LIMIT $4`,
		instanceID, in.UserScope, q, limitFetch,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	now := time.Now().UTC()
	type rowItem struct {
		id        int64
		state     string
		preview   string
		intensity float64
		createdAt time.Time
		score     float64
	}
	items := make([]rowItem, 0, limitFetch)
	for rows.Next() {
		var id int64
		var state, preview string
		var intensity float64
		var createdAt time.Time
		if err := rows.Scan(&id, &state, &preview, &intensity, &createdAt); err != nil {
			return nil, err
		}
		ageDays := now.Sub(createdAt).Hours() / 24
		if ageDays < 0 {
			ageDays = 0
		}
		decay := math.Exp(-0.03 * ageDays)
		score := clamp01(intensity*0.55 + 0.45*decay)
		items = append(items, rowItem{id, state, preview, intensity, createdAt, score})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	for i := 0; i < len(items)-1; i++ {
		for j := i + 1; j < len(items); j++ {
			if items[j].score > items[i].score {
				items[i], items[j] = items[j], items[i]
			}
		}
	}
	if len(items) > topK {
		items = items[:topK]
	}
	cites := make([]Citation, 0, len(items))
	for _, it := range items {
		idStr := strconv.FormatInt(it.id, 10)
		cites = append(cites, Citation{
			ChunkID: idStr,
			Snippet: reflectiveQuerySnippet(it.state, it.preview, 260),
			Score:   float32(it.score),
		})
	}
	msg := "No matching reflective reactions found."
	if len(cites) > 0 {
		msg = fmt.Sprintf("Found %d reaction row(s). Top match: [Ref:%s] (%s).", len(cites), cites[0].ChunkID, items[0].state)
	}
	return &QueryResult{
		Message:    msg,
		Citations:  cites,
		TokensUsed: tokCost,
	}, nil
}
