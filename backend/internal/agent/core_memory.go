package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"sort"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/memory"
)

var ErrCoreMemoryWorkingLayerMissing = fmt.Errorf("agent has no working memory layer")

var defaultCoreMemorySections = []string{
	"user_profile",
	"preferences",
	"important_facts",
	"current_context",
}

type CoreMemoryUserSummary struct {
	ScopeUserID string    `json:"scope_user_id"`
	Preview     string    `json:"preview"`
	Status      string    `json:"status"`
	UpdatedAt   time.Time `json:"updated_at"`
	OpsTotal    int       `json:"ops_total"`
	Ops7d       int       `json:"ops_7d"`
	TokenCount  int       `json:"token_count"`
}

type CoreMemorySnapshotSummary struct {
	Key        string    `json:"key"`
	UpdatedAt  time.Time `json:"updated_at"`
	TokenCount int       `json:"token_count"`
}

type CoreMemoryAuditEvent struct {
	ID             uuid.UUID       `json:"id"`
	Actor          string          `json:"actor"`
	Action         string          `json:"action"`
	TargetKind     string          `json:"target_kind"`
	Rationale      string          `json:"rationale"`
	CreatedAt      time.Time       `json:"created_at"`
	Payload        json.RawMessage `json:"payload"`
	Section        string          `json:"section,omitempty"`
	Before         string          `json:"before,omitempty"`
	After          string          `json:"after,omitempty"`
	SnapshotKey    string          `json:"snapshot_key,omitempty"`
	PreSnapshotKey string          `json:"pre_snapshot_key,omitempty"`
}

type CoreMemoryDetail struct {
	AgentID           uuid.UUID                   `json:"agent_id"`
	WorkingInstanceID uuid.UUID                   `json:"working_instance_id"`
	ScopeUserID       string                      `json:"scope_user_id"`
	Sections          map[string]string           `json:"sections"`
	SectionOrder      []string                    `json:"section_order"`
	SectionTokens     map[string]int              `json:"section_tokens"`
	TokenCount        int                         `json:"token_count"`
	MaxTokens         int                         `json:"max_tokens"`
	UpdatedAt         *time.Time                  `json:"updated_at,omitempty"`
	SelfEditingActive bool                        `json:"self_editing_active"`
	UsersWithCore     int                         `json:"users_with_core"`
	SelfEditOps7d     int                         `json:"self_edit_ops_7d"`
	AvgCoreSize       int                         `json:"avg_core_size"`
	SnapshotsStored   int                         `json:"snapshots_stored"`
	UserOpsTotal      int                         `json:"user_ops_total"`
	UserOps7d         int                         `json:"user_ops_7d"`
	Snapshots         []CoreMemorySnapshotSummary `json:"snapshots"`
}

type CoreMemoryStats struct {
	UsersWithCore   int  `json:"users_with_core"`
	SelfEditOps7d   int  `json:"self_edit_ops_7d"`
	AvgCoreSize     int  `json:"avg_core_size"`
	SnapshotsStored int  `json:"snapshots_stored"`
	SelfEditingOn   bool `json:"self_editing_on"`
}

func (s *Service) coreWorkingInstance(ctx context.Context, agentID, userID uuid.UUID) (uuid.UUID, error) {
	_, err := s.ownerAgent(ctx, agentID, userID)
	if err != nil {
		return uuid.Nil, err
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	var workingID uuid.UUID
	err = s.pool.QueryRow(ctx, `
		SELECT al.instance_id
		FROM agent_layers al
		JOIN memory_instances mi ON mi.id = al.instance_id
		WHERE al.agent_id = $1
		  AND mi.user_id = $2
		  AND EXISTS (SELECT 1 FROM resource_ownership agent_owner WHERE agent_owner.resource_type = 'agent' AND agent_owner.resource_id = al.agent_id AND agent_owner.owner_type = $3 AND (($3 = 'user' AND agent_owner.owner_user_id = $4) OR ($3 = 'organization' AND agent_owner.owner_organization_id = $4)))
		  AND EXISTS (SELECT 1 FROM resource_ownership instance_owner WHERE instance_owner.resource_type = 'memory_instance' AND instance_owner.resource_id = mi.id AND instance_owner.owner_type = $3 AND (($3 = 'user' AND instance_owner.owner_user_id = $4) OR ($3 = 'organization' AND instance_owner.owner_organization_id = $4)))
		  AND lower(mi.memory_type) = 'working'
		ORDER BY al.priority ASC, al.created_at ASC
		LIMIT 1`,
		agentID, userID, ownerType, ownerID,
	).Scan(&workingID)
	if err == pgx.ErrNoRows {
		return uuid.Nil, ErrCoreMemoryWorkingLayerMissing
	}
	if err != nil {
		return uuid.Nil, err
	}
	return workingID, nil
}

func decodeCoreSections(raw []byte) map[string]string {
	out := make(map[string]string)
	if len(raw) == 0 || !json.Valid(raw) {
		return out
	}
	var payload map[string]any
	if err := json.Unmarshal(raw, &payload); err != nil {
		return out
	}
	for k, v := range payload {
		k = strings.TrimSpace(k)
		if k == "" {
			continue
		}
		switch vv := v.(type) {
		case string:
			out[k] = vv
		default:
			b, _ := json.Marshal(vv)
			out[k] = string(b)
		}
	}
	return out
}

func encodeCoreSections(sections map[string]string) []byte {
	if sections == nil {
		return []byte(`{}`)
	}
	b, err := json.Marshal(sections)
	if err != nil {
		return []byte(`{}`)
	}
	return b
}

func sectionOrder(sections map[string]string) []string {
	seen := make(map[string]struct{}, len(sections))
	out := make([]string, 0, len(sections))
	for _, key := range defaultCoreMemorySections {
		if _, ok := sections[key]; ok {
			seen[key] = struct{}{}
			out = append(out, key)
		}
	}
	var rest []string
	for k := range sections {
		if _, ok := seen[k]; ok {
			continue
		}
		rest = append(rest, k)
	}
	sort.Strings(rest)
	out = append(out, rest...)
	for _, key := range defaultCoreMemorySections {
		if _, ok := seen[key]; ok {
			continue
		}
		// Preserve empty configured sections in UI order.
		out = append(out, key)
	}
	return out
}

func estimateTokensRoughText(s string) int {
	n := len([]rune(s))
	if n == 0 {
		return 0
	}
	t := n / 4
	if t < 1 {
		return 1
	}
	return t
}

func parseCoreMemoryConfig(agentCfg []byte) (maxTokens int, selfEditing bool) {
	maxTokens = 4000
	if len(agentCfg) == 0 {
		return maxTokens, false
	}
	var cfg map[string]any
	if err := json.Unmarshal(agentCfg, &cfg); err != nil {
		return maxTokens, false
	}
	if v, ok := cfg["self_editing"].(bool); ok {
		selfEditing = v
	}
	if c, ok := cfg["core_memory_config"].(map[string]any); ok {
		if m, ok := c["max_tokens"].(float64); ok && m > 0 {
			maxTokens = int(m)
		}
	}
	return maxTokens, selfEditing
}

func (s *Service) coreMemoryStats(ctx context.Context, workingInstanceID uuid.UUID) (CoreMemoryStats, error) {
	var out CoreMemoryStats
	err := s.pool.QueryRow(ctx, `
		SELECT
			COALESCE((SELECT COUNT(*)::int
				FROM working_memory_entries
				WHERE instance_id = $1 AND session_id = '__persistent__' AND key = '__core__' AND COALESCE(scope_user_id, '') <> ''), 0),
			COALESCE((SELECT COUNT(*)::int
				FROM wiki_action_log
				WHERE instance_id = $1
				  AND action LIKE 'core_memory_%'
				  AND created_at >= now() - interval '7 days'), 0),
			COALESCE((SELECT AVG(GREATEST(1, char_length(value::text) / 4))::int
				FROM working_memory_entries
				WHERE instance_id = $1 AND session_id = '__persistent__' AND key = '__core__'), 0),
			COALESCE((SELECT COUNT(*)::int
				FROM working_memory_entries
				WHERE instance_id = $1 AND session_id = '__persistent__' AND key LIKE '__core__:%'), 0)`,
		workingInstanceID,
	).Scan(&out.UsersWithCore, &out.SelfEditOps7d, &out.AvgCoreSize, &out.SnapshotsStored)
	return out, err
}

func (s *Service) CoreMemoryUsers(ctx context.Context, agentID, userID uuid.UUID, search string) ([]CoreMemoryUserSummary, CoreMemoryStats, error) {
	workingID, err := s.coreWorkingInstance(ctx, agentID, userID)
	if err != nil {
		return nil, CoreMemoryStats{}, err
	}
	stats, err := s.coreMemoryStats(ctx, workingID)
	if err != nil {
		return nil, CoreMemoryStats{}, err
	}
	ag, err := s.ownerAgent(ctx, agentID, userID)
	if err == nil {
		_, on := parseCoreMemoryConfig(ag.Config)
		stats.SelfEditingOn = on
	}
	search = strings.TrimSpace(search)
	rows, err := s.pool.Query(ctx, `
		SELECT scope_user_id, value::text, updated_at
		FROM working_memory_entries
		WHERE instance_id = $1
		  AND session_id = '__persistent__'
		  AND key = '__core__'
		  AND COALESCE(scope_user_id, '') <> ''
		  AND ($2 = '' OR scope_user_id ILIKE '%' || $2 || '%')
		ORDER BY updated_at DESC`,
		workingID, search,
	)
	if err != nil {
		return nil, stats, err
	}
	defer rows.Close()

	type opAgg struct {
		total int
		ops7d int
		last  time.Time
	}
	opByUser := make(map[string]opAgg)
	opsRows, err := s.pool.Query(ctx, `
		SELECT COALESCE(payload->>'scope_user_id', '') AS scope_uid,
		       COUNT(*)::int AS total,
		       COUNT(*) FILTER (WHERE created_at >= now() - interval '7 days')::int AS ops_7d,
		       MAX(created_at) AS last_at
		FROM wiki_action_log
		WHERE instance_id = $1
		  AND action LIKE 'core_memory_%'
		GROUP BY 1`,
		workingID,
	)
	if err == nil {
		defer opsRows.Close()
		for opsRows.Next() {
			var uid string
			var a opAgg
			if scanErr := opsRows.Scan(&uid, &a.total, &a.ops7d, &a.last); scanErr == nil {
				opByUser[uid] = a
			}
		}
	}

	out := make([]CoreMemoryUserSummary, 0, 16)
	for rows.Next() {
		var uid, raw string
		var updated time.Time
		if err := rows.Scan(&uid, &raw, &updated); err != nil {
			return nil, stats, err
		}
		sections := decodeCoreSections([]byte(raw))
		preview := strings.TrimSpace(sections["user_profile"])
		if preview == "" {
			preview = strings.TrimSpace(sections["important_facts"])
		}
		if preview == "" {
			preview = strings.TrimSpace(sections["preferences"])
		}
		preview = strings.ReplaceAll(preview, "\n", " ")
		if len([]rune(preview)) > 72 {
			preview = string([]rune(preview)[:72]) + "…"
		}
		ops := opByUser[uid]
		status := "active"
		if updated.Before(time.Now().Add(-7 * 24 * time.Hour)) {
			status = "stale"
		}
		out = append(out, CoreMemoryUserSummary{
			ScopeUserID: uid,
			Preview:     preview,
			Status:      status,
			UpdatedAt:   updated,
			OpsTotal:    ops.total,
			Ops7d:       ops.ops7d,
			TokenCount:  estimateTokensRoughText(raw),
		})
	}
	return out, stats, rows.Err()
}

func (s *Service) loadCoreMemoryRaw(ctx context.Context, workingInstanceID uuid.UUID, scopeUserID string) ([]byte, *time.Time, error) {
	var raw []byte
	var updated time.Time
	err := s.pool.QueryRow(ctx, `
		SELECT value, updated_at
		FROM working_memory_entries
		WHERE instance_id = $1
		  AND session_id = '__persistent__'
		  AND key = '__core__'
		  AND COALESCE(scope_user_id, '') = $2`,
		workingInstanceID, strings.TrimSpace(scopeUserID),
	).Scan(&raw, &updated)
	if err == pgx.ErrNoRows {
		return []byte(`{}`), nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	return raw, &updated, nil
}

func coreSnapshotKey(now time.Time) string {
	return "__core__:" + now.UTC().Format("20060102T150405Z")
}

func (s *Service) saveCoreSnapshot(ctx context.Context, ownerUserID, workingInstanceID uuid.UUID, scopeUserID string, raw []byte, at time.Time) (string, error) {
	key := coreSnapshotKey(at)
	scope := strings.TrimSpace(scopeUserID)
	if len(raw) == 0 || !json.Valid(raw) {
		raw = []byte(`{}`)
	}
	err := s.mem.WorkingPutKey(ctx, ownerUserID, workingInstanceID, "__persistent__", key, memory.WorkingPutInput{
		Value:       json.RawMessage(raw),
		ScopeUserID: &scope,
	})
	return key, err
}

func (s *Service) coreSnapshots(ctx context.Context, workingInstanceID uuid.UUID, scopeUserID string) ([]CoreMemorySnapshotSummary, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT key, updated_at, value::text
		FROM working_memory_entries
		WHERE instance_id = $1
		  AND session_id = '__persistent__'
		  AND key LIKE '__core__:%'
		  AND COALESCE(scope_user_id, '') = $2
		ORDER BY updated_at DESC
		LIMIT 100`,
		workingInstanceID, strings.TrimSpace(scopeUserID),
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []CoreMemorySnapshotSummary
	for rows.Next() {
		var key, raw string
		var updated time.Time
		if err := rows.Scan(&key, &updated, &raw); err != nil {
			return nil, err
		}
		out = append(out, CoreMemorySnapshotSummary{
			Key:        key,
			UpdatedAt:  updated,
			TokenCount: estimateTokensRoughText(raw),
		})
	}
	return out, rows.Err()
}

func (s *Service) coreUserOps(ctx context.Context, workingInstanceID uuid.UUID, scopeUserID string) (total int, ops7d int, err error) {
	err = s.pool.QueryRow(ctx, `
		SELECT
			COUNT(*)::int,
			COUNT(*) FILTER (WHERE created_at >= now() - interval '7 days')::int
		FROM wiki_action_log
		WHERE instance_id = $1
		  AND action LIKE 'core_memory_%'
		  AND COALESCE(payload->>'scope_user_id', '') = $2`,
		workingInstanceID, strings.TrimSpace(scopeUserID),
	).Scan(&total, &ops7d)
	return
}

func (s *Service) CoreMemoryDetail(ctx context.Context, agentID, userID uuid.UUID, scopeUserID string) (*CoreMemoryDetail, error) {
	scopeUserID = strings.TrimSpace(scopeUserID)
	if scopeUserID == "" {
		return nil, fmt.Errorf("user_id is required")
	}
	workingID, err := s.coreWorkingInstance(ctx, agentID, userID)
	if err != nil {
		return nil, err
	}
	ag, err := s.ownerAgent(ctx, agentID, userID)
	if err != nil {
		return nil, err
	}
	maxTokens, selfEditing := parseCoreMemoryConfig(ag.Config)
	raw, updatedAt, err := s.loadCoreMemoryRaw(ctx, workingID, scopeUserID)
	if err != nil {
		return nil, err
	}
	sections := decodeCoreSections(raw)
	order := sectionOrder(sections)
	sectionTokens := make(map[string]int, len(order))
	for _, k := range order {
		sectionTokens[k] = estimateTokensRoughText(sections[k])
	}
	stats, err := s.coreMemoryStats(ctx, workingID)
	if err != nil {
		return nil, err
	}
	totalOps, ops7d, err := s.coreUserOps(ctx, workingID, scopeUserID)
	if err != nil {
		return nil, err
	}
	snaps, err := s.coreSnapshots(ctx, workingID, scopeUserID)
	if err != nil {
		return nil, err
	}
	return &CoreMemoryDetail{
		AgentID:           agentID,
		WorkingInstanceID: workingID,
		ScopeUserID:       scopeUserID,
		Sections:          sections,
		SectionOrder:      order,
		SectionTokens:     sectionTokens,
		TokenCount:        estimateTokensRoughText(string(raw)),
		MaxTokens:         maxTokens,
		UpdatedAt:         updatedAt,
		SelfEditingActive: selfEditing,
		UsersWithCore:     stats.UsersWithCore,
		SelfEditOps7d:     stats.SelfEditOps7d,
		AvgCoreSize:       stats.AvgCoreSize,
		SnapshotsStored:   stats.SnapshotsStored,
		UserOpsTotal:      totalOps,
		UserOps7d:         ops7d,
		Snapshots:         snaps,
	}, nil
}

func (s *Service) logCoreMemoryAction(ctx context.Context, workingInstanceID uuid.UUID, actor, action, targetKind string, payload map[string]any, rationale string) error {
	payloadJSON, err := json.Marshal(payload)
	if err != nil {
		payloadJSON = []byte(`{}`)
	}
	_, err = s.pool.Exec(ctx, `
		INSERT INTO wiki_action_log (instance_id, actor, action, target_kind, payload, rationale)
		VALUES ($1, $2, $3, $4, $5::jsonb, $6)`,
		workingInstanceID,
		strings.TrimSpace(actor),
		strings.TrimSpace(action),
		strings.TrimSpace(targetKind),
		string(payloadJSON),
		strings.TrimSpace(rationale),
	)
	return err
}

func (s *Service) UpdateCoreMemorySection(ctx context.Context, agentID, ownerUserID uuid.UUID, scopeUserID, section, content, reason string) (*CoreMemoryDetail, error) {
	if err := requireAgentManager(ctx); err != nil {
		return nil, err
	}
	scopeUserID = strings.TrimSpace(scopeUserID)
	section = strings.TrimSpace(section)
	if scopeUserID == "" {
		return nil, fmt.Errorf("user_id is required")
	}
	if section == "" {
		return nil, fmt.Errorf("section is required")
	}
	workingID, err := s.coreWorkingInstance(ctx, agentID, ownerUserID)
	if err != nil {
		return nil, err
	}
	raw, _, err := s.loadCoreMemoryRaw(ctx, workingID, scopeUserID)
	if err != nil {
		return nil, err
	}
	sections := decodeCoreSections(raw)
	before := sections[section]
	now := time.Now().UTC()
	snapshotKey, err := s.saveCoreSnapshot(ctx, ownerUserID, workingID, scopeUserID, raw, now)
	if err != nil {
		return nil, err
	}
	sections[section] = content
	scope := scopeUserID
	if err := s.mem.WorkingPutKey(ctx, ownerUserID, workingID, "__persistent__", "__core__", memory.WorkingPutInput{
		Value:       json.RawMessage(encodeCoreSections(sections)),
		ScopeUserID: &scope,
	}); err != nil {
		return nil, err
	}
	if strings.TrimSpace(reason) == "" {
		reason = "Manual update from dashboard."
	}
	_ = s.logCoreMemoryAction(ctx, workingID, "operator", "core_memory_update", section, map[string]any{
		"scope_user_id": scopeUserID,
		"section":       section,
		"before":        before,
		"after":         content,
		"snapshot_key":  snapshotKey,
	}, reason)
	return s.CoreMemoryDetail(ctx, agentID, ownerUserID, scopeUserID)
}

func (s *Service) RollbackCoreMemory(ctx context.Context, agentID, ownerUserID uuid.UUID, scopeUserID, snapshotKey, reason string) (*CoreMemoryDetail, error) {
	if err := requireAgentManager(ctx); err != nil {
		return nil, err
	}
	scopeUserID = strings.TrimSpace(scopeUserID)
	snapshotKey = strings.TrimSpace(snapshotKey)
	if scopeUserID == "" {
		return nil, fmt.Errorf("user_id is required")
	}
	if snapshotKey == "" {
		return nil, fmt.Errorf("snapshot_key is required")
	}
	workingID, err := s.coreWorkingInstance(ctx, agentID, ownerUserID)
	if err != nil {
		return nil, err
	}
	var snapshotRaw []byte
	err = s.pool.QueryRow(ctx, `
		SELECT value
		FROM working_memory_entries
		WHERE instance_id = $1
		  AND session_id = '__persistent__'
		  AND key = $2
		  AND COALESCE(scope_user_id, '') = $3`,
		workingID, snapshotKey, scopeUserID,
	).Scan(&snapshotRaw)
	if err == pgx.ErrNoRows {
		return nil, fmt.Errorf("snapshot not found")
	}
	if err != nil {
		return nil, err
	}
	currentRaw, _, err := s.loadCoreMemoryRaw(ctx, workingID, scopeUserID)
	if err != nil {
		return nil, err
	}
	preSnapshotKey, err := s.saveCoreSnapshot(ctx, ownerUserID, workingID, scopeUserID, currentRaw, time.Now().UTC())
	if err != nil {
		return nil, err
	}
	scope := scopeUserID
	if err := s.mem.WorkingPutKey(ctx, ownerUserID, workingID, "__persistent__", "__core__", memory.WorkingPutInput{
		Value:       json.RawMessage(snapshotRaw),
		ScopeUserID: &scope,
	}); err != nil {
		return nil, err
	}
	if strings.TrimSpace(reason) == "" {
		reason = "Rollback requested from dashboard."
	}
	_ = s.logCoreMemoryAction(ctx, workingID, "operator", "core_memory_rollback", "__core__", map[string]any{
		"scope_user_id":    scopeUserID,
		"snapshot_key":     snapshotKey,
		"pre_snapshot_key": preSnapshotKey,
	}, reason)
	return s.CoreMemoryDetail(ctx, agentID, ownerUserID, scopeUserID)
}

func (s *Service) CoreMemoryAudit(ctx context.Context, agentID, ownerUserID uuid.UUID, scopeUserID, action string, limit int) ([]CoreMemoryAuditEvent, error) {
	scopeUserID = strings.TrimSpace(scopeUserID)
	if scopeUserID == "" {
		return nil, fmt.Errorf("user_id is required")
	}
	if limit <= 0 || limit > 500 {
		limit = 120
	}
	workingID, err := s.coreWorkingInstance(ctx, agentID, ownerUserID)
	if err != nil {
		return nil, err
	}
	action = strings.TrimSpace(action)
	rows, err := s.pool.Query(ctx, `
		SELECT id, actor, action, target_kind, payload, rationale, created_at
		FROM wiki_action_log
		WHERE instance_id = $1
		  AND COALESCE(payload->>'scope_user_id', '') = $2
		  AND ($3 = '' OR action = $3)
		  AND action LIKE 'core_memory_%'
		ORDER BY created_at DESC
		LIMIT $4`,
		workingID, scopeUserID, action, limit,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]CoreMemoryAuditEvent, 0, limit)
	for rows.Next() {
		var ev CoreMemoryAuditEvent
		if err := rows.Scan(&ev.ID, &ev.Actor, &ev.Action, &ev.TargetKind, &ev.Payload, &ev.Rationale, &ev.CreatedAt); err != nil {
			return nil, err
		}
		var p map[string]any
		if len(ev.Payload) > 0 && json.Unmarshal(ev.Payload, &p) == nil {
			if s, ok := p["section"].(string); ok {
				ev.Section = s
			}
			if s, ok := p["before"].(string); ok {
				ev.Before = s
			}
			if s, ok := p["after"].(string); ok {
				ev.After = s
			}
			if s, ok := p["snapshot_key"].(string); ok {
				ev.SnapshotKey = s
			}
			if s, ok := p["pre_snapshot_key"].(string); ok {
				ev.PreSnapshotKey = s
			}
		}
		out = append(out, ev)
	}
	return out, rows.Err()
}
