package memory

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/models"
	"github.com/n8node/maas/backend/internal/openrouter"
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
	Confidence      float64   `json:"confidence"`
	Valence         string    `json:"valence,omitempty"`
	TopicTags       []string  `json:"topic_tags,omitempty"`
	ObservedCues    []string  `json:"observed_cues,omitempty"`
	Features        any       `json:"features,omitempty"`
	ContentPreview  string    `json:"content_preview,omitempty"`
	ReactionSummary string    `json:"reaction_summary,omitempty"`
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
	ID                string    `json:"id"`
	UserID            string    `json:"user_id"`
	ReactionState     string    `json:"reaction_state"`
	EpisodeCount      int       `json:"episode_count"`
	FirstSeen         time.Time `json:"first_seen"`
	LastSeen          time.Time `json:"last_seen"`
	Title             string    `json:"title"`
	Summary           string    `json:"summary"`
	Confidence        float64   `json:"confidence"`
	Evidence          []string  `json:"evidence,omitempty"`
	TopTags           []string  `json:"top_tags,omitempty"`
	RecommendedAction string    `json:"recommended_action,omitempty"`
}

// ReflectiveTension flags a scope where both stressful and uplifting states appear often (heuristic).
type ReflectiveTension struct {
	ID                string    `json:"id"`
	UserID            string    `json:"user_id"`
	Title             string    `json:"title"`
	Summary           string    `json:"summary"`
	NegativeCount     int       `json:"negative_count"`
	PositiveCount     int       `json:"positive_count"`
	Status            string    `json:"status"`
	LastSeen          time.Time `json:"last_seen"`
	Confidence        float64   `json:"confidence"`
	Evidence          []string  `json:"evidence,omitempty"`
	TopTags           []string  `json:"top_tags,omitempty"`
	RecommendedAction string    `json:"recommended_action,omitempty"`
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

type reflectiveSignals struct {
	State        string
	Epistemic    string
	Intensity    float64
	Valence      string
	Confidence   float64
	TopicTags    []string
	ObservedCues []string
	Features     map[string]float64
}

func inferReflectiveSignals(text string) reflectiveSignals {
	lower := strings.ToLower(strings.TrimSpace(text))
	score := map[string]float64{
		"neutral": 0.2,
	}
	inc := func(state string, v float64, cue string, cues *[]string) {
		score[state] += v
		if cue != "" {
			*cues = append(*cues, cue)
		}
	}

	cues := make([]string, 0, 8)
	topics := make(map[string]int)
	addTopic := func(t string) { topics[t]++ }

	if strings.Contains(lower, "дедлайн") || strings.Contains(lower, "deadline") || strings.Contains(lower, "срок") {
		inc("anxiety", 0.7, "deadline pressure", &cues)
		addTopic("deadlines")
	}
	if strings.Contains(lower, "бюджет") || strings.Contains(lower, "budget") || strings.Contains(lower, "cost") {
		inc("anxiety", 0.35, "budget pressure", &cues)
		addTopic("budget")
	}
	if strings.Contains(lower, "ошиб") || strings.Contains(lower, "bug") || strings.Contains(lower, "сломал") {
		inc("frustration", 0.65, "error/failure event", &cues)
		addTopic("incidents")
	}
	if strings.Contains(lower, "не понимаю") || strings.Contains(lower, "confus") || strings.Contains(lower, "неясно") {
		inc("confusion", 0.8, "understanding gap", &cues)
		addTopic("learning")
	}
	if strings.Contains(lower, "устал") || strings.Contains(lower, "выгор") || strings.Contains(lower, "tired") {
		inc("exhaustion", 0.8, "fatigue marker", &cues)
		addTopic("energy")
	}
	if strings.Contains(lower, "перегруз") || strings.Contains(lower, "overwhelm") {
		inc("overwhelmed", 0.85, "overload marker", &cues)
		addTopic("load")
	}
	if strings.Contains(lower, "понял") || strings.Contains(lower, "ясно") || strings.Contains(lower, "clarity") {
		inc("clarity", 0.65, "clarity statement", &cues)
		addTopic("understanding")
	}
	if strings.Contains(lower, "идея") || strings.Contains(lower, "inspir") || strings.Contains(lower, "вдохнов") {
		inc("inspiration", 0.75, "creative spark", &cues)
		addTopic("ideas")
	}
	if strings.Contains(lower, "рад") || strings.Contains(lower, "happy") || strings.Contains(lower, "классно") {
		inc("joy", 0.7, "positive affect", &cues)
		addTopic("wellbeing")
	}
	if strings.Contains(lower, "смогу") || strings.Contains(lower, "сделаю") || strings.Contains(lower, "determ") {
		inc("determination", 0.7, "commitment language", &cues)
		addTopic("execution")
	}
	if strings.Contains(lower, "инсайт") || strings.Contains(lower, "осознал") {
		inc("insight", 0.8, "insight marker", &cues)
		addTopic("insights")
	}

	explicit := strings.Contains(lower, "я чувствую") || strings.Contains(lower, "i feel") || strings.Contains(lower, "мне тревожно") || strings.Contains(lower, "i am anxious")
	epistemic := "inferred"
	if explicit {
		epistemic = "explicit"
	}

	intensity := 0.42
	if strings.Contains(text, "!") {
		intensity += 0.15
	}
	if strings.Contains(lower, "очень") || strings.Contains(lower, "really") || strings.Contains(lower, "extremely") {
		intensity += 0.15
	}
	if strings.Contains(lower, "немного") || strings.Contains(lower, "slightly") {
		intensity -= 0.08
	}
	intensity = clamp01(intensity)

	type pair struct {
		state string
		score float64
	}
	best := pair{state: "neutral", score: 0}
	for st, sc := range score {
		if sc > best.score {
			best = pair{state: st, score: sc}
		}
	}

	valence := "neutral"
	switch best.state {
	case "clarity", "inspiration", "joy", "determination", "insight":
		valence = "positive"
	case "frustration", "anxiety", "exhaustion", "confusion", "overwhelmed":
		valence = "negative"
	}

	conf := 0.35 + best.score*0.25
	if explicit {
		conf += 0.2
	}
	conf = clamp01(conf)

	tagPairs := make([]pair, 0, len(topics))
	for t, c := range topics {
		tagPairs = append(tagPairs, pair{state: t, score: float64(c)})
	}
	sort.Slice(tagPairs, func(i, j int) bool { return tagPairs[i].score > tagPairs[j].score })
	tags := make([]string, 0, 4)
	for i := 0; i < len(tagPairs) && i < 4; i++ {
		tags = append(tags, tagPairs[i].state)
	}

	features := map[string]float64{
		"affect":    intensity,
		"certainty": map[bool]float64{true: 0.8, false: 0.45}[explicit],
		"arousal":   clamp01(intensity + map[string]float64{"overwhelmed": 0.15, "anxiety": 0.1, "frustration": 0.08}[best.state]),
		"control":   map[string]float64{"determination": 0.8, "clarity": 0.75, "insight": 0.7, "overwhelmed": 0.2, "anxiety": 0.3, "confusion": 0.25}[best.state],
		"time_horizon": map[string]float64{
			"anxiety": 0.8, "determination": 0.7, "clarity": 0.6, "neutral": 0.5,
		}[best.state],
	}

	return reflectiveSignals{
		State:        best.state,
		Epistemic:    epistemic,
		Intensity:    intensity,
		Valence:      valence,
		Confidence:   conf,
		TopicTags:    tags,
		ObservedCues: uniqueStrings(cues, 6),
		Features:     features,
	}
}

func uniqueStrings(items []string, max int) []string {
	if max < 1 {
		max = len(items)
	}
	seen := make(map[string]struct{}, len(items))
	out := make([]string, 0, max)
	for _, it := range items {
		it = strings.TrimSpace(it)
		if it == "" {
			continue
		}
		if _, ok := seen[it]; ok {
			continue
		}
		seen[it] = struct{}{}
		out = append(out, it)
		if len(out) >= max {
			break
		}
	}
	return out
}

func minInt(a, b int) int {
	if a < b {
		return a
	}
	return b
}

func fallbackReflectiveSummary(sig reflectiveSignals) string {
	ep := "inferred from context"
	if sig.Epistemic == "explicit" {
		ep = "explicitly stated by user"
	}
	cues := "general conversational cues"
	if len(sig.ObservedCues) > 0 {
		cues = strings.Join(sig.ObservedCues[:minInt(2, len(sig.ObservedCues))], ", ")
	}
	return fmt.Sprintf("Detected %s (%s, confidence %.2f, intensity %.2f) based on %s.", sig.State, ep, sig.Confidence, sig.Intensity, cues)
}

func (s *Service) rewriteReflectiveSummary(ctx context.Context, userID uuid.UUID, text string, sig reflectiveSignals) (string, int64, error) {
	chat := s.chatForRole(ctx, userID, "synthesis")
	if chat == nil {
		return fallbackReflectiveSummary(sig), 0, nil
	}
	system := "Write one concise, empathetic analytical summary for a detected user reaction. Return plain text only, one sentence, no markdown."
	user := fmt.Sprintf(
		"Reaction state: %s\nEpistemic: %s\nConfidence: %.2f\nIntensity: %.2f\nValence: %s\nObserved cues: %s\nTopic tags: %s\nMessage snippet: %s\n\nWrite a human-readable summary (max 190 chars) for dashboard.",
		sig.State,
		sig.Epistemic,
		sig.Confidence,
		sig.Intensity,
		sig.Valence,
		strings.Join(sig.ObservedCues, ", "),
		strings.Join(sig.TopicTags, ", "),
		reflectivePreview(text, 320),
	)
	override := s.chatOverrideForLLMRole(ctx, userID, "reflective")
	var out string
	var usage openrouter.ChatUsage
	var err error
	if strings.TrimSpace(override) != "" {
		out, usage, err = chat.CompleteWithModel(ctx, override, system, user)
	} else {
		out, usage, err = chat.Complete(ctx, system, user)
	}
	if err != nil {
		return fallbackReflectiveSummary(sig), 0, err
	}
	summary := strings.TrimSpace(strings.Trim(out, `"'`))
	if summary == "" {
		summary = fallbackReflectiveSummary(sig)
	}
	summary = reflectivePreview(summary, 190)
	return summary, usage.TotalTokens, nil
}

func topTagsFromRows(rows []string, max int) []string {
	m := map[string]int{}
	for _, t := range rows {
		t = strings.TrimSpace(t)
		if t == "" {
			continue
		}
		m[t]++
	}
	type kv struct {
		k string
		v int
	}
	pairs := make([]kv, 0, len(m))
	for k, v := range m {
		pairs = append(pairs, kv{k: k, v: v})
	}
	sort.Slice(pairs, func(i, j int) bool { return pairs[i].v > pairs[j].v })
	out := make([]string, 0, max)
	for i := 0; i < len(pairs) && i < max; i++ {
		out = append(out, pairs[i].k)
	}
	return out
}

func (s *Service) ingestReflective(
	ctx context.Context,
	userID, instanceID uuid.UUID,
	inst *models.MemoryInstance,
	in IngestInput,
) (*IngestResult, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return nil, err
	}
	text := strings.TrimSpace(in.Text)
	if text == "" {
		return nil, ErrEmptyContent
	}
	if reflectiveConsentRequired(inst) {
		if in.Consent == nil || !*in.Consent {
			return nil, fmt.Errorf("consent required: set consent to true for this reflective instance")
		}
	}
	inferred := inferReflectiveSignals(text)
	state := strings.ToLower(strings.TrimSpace(ptrStr(in.ReactionState)))
	if state == "" {
		state = inferred.State
	}
	if _, ok := reflectiveAllowedStates[state]; !ok {
		return nil, fmt.Errorf("invalid reaction_state")
	}
	epistemic := strings.ToLower(strings.TrimSpace(ptrStr(in.Epistemic)))
	if epistemic != "explicit" && epistemic != "inferred" {
		epistemic = inferred.Epistemic
	}
	intensity := inferred.Intensity
	if in.Intensity != nil {
		intensity = clamp01(*in.Intensity)
	}
	valence := strings.ToLower(strings.TrimSpace(ptrStr(in.Valence)))
	if valence != "positive" && valence != "negative" && valence != "neutral" {
		valence = inferred.Valence
	}
	confidence := inferred.Confidence
	if in.ReactionState != nil || in.Intensity != nil || in.Valence != nil || in.Epistemic != nil {
		confidence = clamp01(confidence + 0.12)
	}
	featuresBytes, _ := json.Marshal(inferred.Features)
	cuesBytes, _ := json.Marshal(inferred.ObservedCues)
	tags := inferred.TopicTags
	summary, summaryTok, summaryErr := s.rewriteReflectiveSummary(ctx, userID, text, inferred)
	uid := ""
	if in.UserScope != nil {
		uid = strings.TrimSpace(*in.UserScope)
	}
	preview := reflectivePreview(text, 400)
	_ = s.bill.EnsureWelcomeSubscription(ctx, userID)
	baseTok := estimateTokens(text)
	instPtr := instanceID
	var refBillLines []billing.UsageSplitLine
	if summaryTok > 0 {
		refBillLines = append(refBillLines, billing.UsageSplitLine{Operation: "reflective_synthesis", Tokens: summaryTok})
	}
	if baseTok > 0 {
		refBillLines = append(refBillLines, billing.UsageSplitLine{Operation: "reflective_ingest", Tokens: baseTok})
	}
	if err := s.billPlatformTokensSplit(ctx, userID, &instPtr, "reflective", refBillLines); err != nil {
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
			instance_id, scope_user_id, reaction_state, epistemic_status, intensity, valence, content_preview, confidence, topic_tags, observed_cues, features, reaction_summary
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11::jsonb,$12) RETURNING id`,
		instanceID, uid, state, epistemic, intensity, valence, preview, confidence, tags, string(cuesBytes), string(featuresBytes), summary,
	).Scan(&reactionID)
	if err != nil {
		return nil, err
	}
	payload := map[string]any{
		"reaction_id":      reactionID,
		"reaction_state":   state,
		"epistemic_status": epistemic,
		"scope_user_id":    uid,
		"intensity":        intensity,
		"valence":          valence,
		"confidence":       confidence,
		"topic_tags":       tags,
		"observed_cues":    inferred.ObservedCues,
		"features":         inferred.Features,
		"reaction_summary": summary,
	}
	if summaryErr != nil {
		payload["summary_error"] = summaryErr.Error()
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
	return &IngestResult{ChunksAdded: 1, TokensConsumed: baseTok + summaryTok}, nil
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
			COALESCE(AVG(confidence)::float8, 0),
			COUNT(*) FILTER (WHERE epistemic_status = 'inferred')::int,
			COUNT(*) FILTER (WHERE confidence < 0.35)::int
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
		RepairQueueSub:   "confidence < 0.35",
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
			SELECT id, reaction_state, epistemic_status, scope_user_id, intensity, confidence, valence, COALESCE(topic_tags,'{}'::text[]), COALESCE(observed_cues,'[]'::jsonb), COALESCE(features,'{}'::jsonb), content_preview, reaction_summary, created_at
			FROM reflective_reactions
			WHERE instance_id = $1 AND scope_user_id = $2
			ORDER BY created_at DESC
			LIMIT $3`,
			instanceID, u, limit)
	} else {
		rows, err = s.pool.Query(ctx, `
			SELECT id, reaction_state, epistemic_status, scope_user_id, intensity, confidence, valence, COALESCE(topic_tags,'{}'::text[]), COALESCE(observed_cues,'[]'::jsonb), COALESCE(features,'{}'::jsonb), content_preview, reaction_summary, created_at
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
		var cuesBytes []byte
		var featuresBytes []byte
		if err := rows.Scan(&rid, &r.ReactionState, &r.EpistemicStatus, &r.ScopeUserID, &r.Intensity, &r.Confidence, &r.Valence, &r.TopicTags, &cuesBytes, &featuresBytes, &r.ContentPreview, &r.ReactionSummary, &r.CreatedAt); err != nil {
			return nil, err
		}
		if len(cuesBytes) > 0 {
			_ = json.Unmarshal(cuesBytes, &r.ObservedCues)
		}
		if len(featuresBytes) > 0 {
			var f map[string]float64
			_ = json.Unmarshal(featuresBytes, &f)
			r.Features = f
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
		WITH base AS (
			SELECT
				COALESCE(NULLIF(TRIM(scope_user_id), ''), '') AS user_key,
				reaction_state,
				created_at,
				confidence,
				content_preview,
				COALESCE(topic_tags, ARRAY[]::text[]) AS topic_tags
			FROM reflective_reactions
			WHERE instance_id = $1
		),
		agg AS (
			SELECT
				user_key,
				reaction_state,
				COUNT(*)::int AS n_rows,
				MIN(created_at) AS first_seen,
				MAX(created_at) AS last_seen,
				COALESCE(AVG(confidence)::float8, 0) AS avg_conf,
				COALESCE(array_agg(content_preview ORDER BY confidence DESC, created_at DESC), ARRAY[]::text[]) AS previews
			FROM base
			GROUP BY user_key, reaction_state
			HAVING COUNT(*) >= 3
		),
		tag_agg AS (
			SELECT
				b.user_key,
				b.reaction_state,
				COALESCE(array_agg(t.tag ORDER BY b.confidence DESC, b.created_at DESC), ARRAY[]::text[]) AS flat_tags
			FROM base b
			CROSS JOIN LATERAL unnest(b.topic_tags) AS t(tag)
			WHERE COALESCE(array_length(b.topic_tags, 1), 0) > 0
			GROUP BY b.user_key, b.reaction_state
		)
		SELECT
			a.user_key,
			a.reaction_state,
			a.n_rows,
			a.first_seen,
			a.last_seen,
			a.avg_conf,
			a.previews,
			COALESCE(t.flat_tags, ARRAY[]::text[])
		FROM agg a
		LEFT JOIN tag_agg t
			ON t.user_key = a.user_key AND t.reaction_state = a.reaction_state
		ORDER BY a.n_rows DESC, a.last_seen DESC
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
		var avgConf float64
		var previews []string
		var topicRows []string
		if err := rows.Scan(&userKey, &st, &n, &first, &last, &avgConf, &previews, &topicRows); err != nil {
			return nil, err
		}
		displayUser := userKey
		if displayUser == "" {
			displayUser = "(no user_id)"
		}
		conf := clamp01(avgConf*0.7 + (float64(n)/10)*0.3)
		if conf > 1 {
			conf = 1
		}
		evidence := make([]string, 0, 2)
		for i := 0; i < len(previews) && i < 2; i++ {
			p := strings.TrimSpace(previews[i])
			if p != "" {
				evidence = append(evidence, reflectivePreview(p, 160))
			}
		}
		topTags := topTagsFromRows(topicRows, 3)
		out = append(out, ReflectivePattern{
			ID:                reflectivePatternStableID(instanceID, userKey, st),
			UserID:            userKey,
			ReactionState:     st,
			EpisodeCount:      n,
			FirstSeen:         first,
			LastSeen:          last,
			Title:             fmt.Sprintf("Repeated %s", st),
			Summary:           fmt.Sprintf("%d episodes for %s (first %s → last %s).", n, displayUser, first.UTC().Format(time.RFC3339), last.UTC().Format(time.RFC3339)),
			Confidence:        conf,
			Evidence:          evidence,
			TopTags:           topTags,
			RecommendedAction: "Use this pattern to personalize tone and next-step planning; keep collecting confirming episodes.",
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
		WITH base AS (
			SELECT
				COALESCE(NULLIF(TRIM(scope_user_id), ''), '') AS user_key,
				reaction_state,
				created_at,
				confidence,
				content_preview,
				COALESCE(topic_tags, ARRAY[]::text[]) AS topic_tags
			FROM reflective_reactions
			WHERE instance_id = $1
		),
		agg AS (
			SELECT
				user_key,
				COUNT(*) FILTER (WHERE reaction_state IN ('frustration','anxiety','exhaustion','confusion','overwhelmed'))::int AS neg_n,
				COUNT(*) FILTER (WHERE reaction_state IN ('clarity','inspiration','joy','insight','determination'))::int AS pos_n,
				MAX(created_at) AS last_seen,
				COALESCE(AVG(confidence)::float8, 0) AS avg_conf,
				COALESCE(array_agg(content_preview ORDER BY confidence DESC, created_at DESC), ARRAY[]::text[]) AS previews
			FROM base
			GROUP BY user_key
			HAVING COUNT(*) FILTER (WHERE reaction_state IN ('frustration','anxiety','exhaustion','confusion','overwhelmed')) >= 2
			   AND COUNT(*) FILTER (WHERE reaction_state IN ('clarity','inspiration','joy','insight','determination')) >= 2
		),
		tag_agg AS (
			SELECT
				b.user_key,
				COALESCE(array_agg(t.tag ORDER BY b.confidence DESC, b.created_at DESC), ARRAY[]::text[]) AS flat_tags
			FROM base b
			CROSS JOIN LATERAL unnest(b.topic_tags) AS t(tag)
			WHERE COALESCE(array_length(b.topic_tags, 1), 0) > 0
			GROUP BY b.user_key
		)
		SELECT
			a.user_key,
			a.neg_n,
			a.pos_n,
			a.last_seen,
			a.avg_conf,
			a.previews,
			COALESCE(t.flat_tags, ARRAY[]::text[])
		FROM agg a
		LEFT JOIN tag_agg t
			ON t.user_key = a.user_key
		ORDER BY (a.neg_n + a.pos_n) DESC, a.last_seen DESC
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
		var avgConf float64
		var previews []string
		var topicRows []string
		if err := rows.Scan(&userKey, &negN, &posN, &last, &avgConf, &previews, &topicRows); err != nil {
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
		evidence := make([]string, 0, 2)
		for i := 0; i < len(previews) && i < 2; i++ {
			p := strings.TrimSpace(previews[i])
			if p != "" {
				evidence = append(evidence, reflectivePreview(p, 160))
			}
		}
		topTags := topTagsFromRows(topicRows, 3)
		conf := clamp01(avgConf*0.75 + 0.25*clamp01(float64(negN+posN)/10))
		out = append(out, ReflectiveTension{
			ID:                reflectiveTensionStableID(instanceID, userKey),
			UserID:            userKey,
			Title:             "Mixed emotional signals",
			Summary:           fmt.Sprintf("For %s: %d stressful-type vs %d uplifting-type rows (latest %s).", displayUser, negN, posN, last.UTC().Format(time.RFC3339)),
			NegativeCount:     negN,
			PositiveCount:     posN,
			Status:            status,
			LastSeen:          last,
			Confidence:        conf,
			Evidence:          evidence,
			TopTags:           topTags,
			RecommendedAction: "Add a clarifying prompt to separate context triggers before giving advice.",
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
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return nil, err
	}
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
		Operation:  "memory_query",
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
		SELECT id, reaction_state, content_preview, intensity::float8, confidence::float8, COALESCE(topic_tags,'{}'::text[]), created_at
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
		var intensity, confidence float64
		var tags []string
		var createdAt time.Time
		if err := rows.Scan(&id, &state, &preview, &intensity, &confidence, &tags, &createdAt); err != nil {
			return nil, err
		}
		ageDays := now.Sub(createdAt).Hours() / 24
		if ageDays < 0 {
			ageDays = 0
		}
		decay := math.Exp(-0.03 * ageDays)
		score := clamp01(intensity*0.4 + confidence*0.35 + 0.25*decay)
		if len(tags) > 0 && strings.Contains(strings.ToLower(strings.Join(tags, " ")), strings.ToLower(q)) {
			score = clamp01(score + 0.08)
		}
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
