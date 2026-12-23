package agent

import (
	"context"
	"encoding/json"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

const (
	ConversationChannelAPI           = "api"
	ConversationChannelSDK           = "sdk"
	ConversationChannelDashboardChat = "dashboard_chat"
	ConversationChannelMCP           = "mcp"
)

// ConversationSession is a persisted end-user dialog scope for an agent.
type ConversationSession struct {
	ID               uuid.UUID `json:"id"`
	AgentID          uuid.UUID `json:"agent_id"`
	ScopeUserID      string    `json:"scope_user_id"`
	ScopeSessionID   string    `json:"scope_session_id"`
	Channel          string    `json:"channel"`
	Preview          string    `json:"preview"`
	MessageCount     int       `json:"message_count"`
	TokensTotal      int64     `json:"tokens_total"`
	LatencyMsAvg     *int      `json:"latency_ms_avg,omitempty"`
	FlaggedForReview bool      `json:"flagged_for_review"`
	CreatedAt        string    `json:"created_at"`
	LastMessageAt    string    `json:"last_message_at"`
}

// ConversationMessage is one transcript line.
type ConversationMessage struct {
	ID        int64           `json:"id"`
	Role      string          `json:"role"`
	Content   string          `json:"content"`
	Meta      json.RawMessage `json:"meta,omitempty"`
	CreatedAt string          `json:"created_at"`
}

// ConversationListResult bundles sessions and aggregate stats for the list pane.
type ConversationListResult struct {
	Sessions   []ConversationSession `json:"sessions"`
	TotalCount int                   `json:"total_count"`
	Days       int                   `json:"days"`
}

// ConversationDetail is a session with full transcript.
type ConversationDetail struct {
	Session  ConversationSession   `json:"session"`
	Messages []ConversationMessage `json:"messages"`
}

// LogConversationTurnInput records a user/assistant pair into the conversation log.
type LogConversationTurnInput struct {
	ScopeUserID    string
	ScopeSessionID string
	Channel        string
	UserMessage    string
	AssistantMsg   string
	TokensLLM      int64
	LatencyMs      int
	AssistantMeta  map[string]any
}

func normalizeConversationChannel(ch string) string {
	switch strings.ToLower(strings.TrimSpace(ch)) {
	case ConversationChannelSDK:
		return ConversationChannelSDK
	case ConversationChannelDashboardChat:
		return ConversationChannelDashboardChat
	case ConversationChannelMCP:
		return ConversationChannelMCP
	default:
		return ConversationChannelAPI
	}
}

func previewFromUserMessage(s string) string {
	s = strings.TrimSpace(s)
	if s == "" {
		return ""
	}
	return trimRunesChat(strings.ReplaceAll(s, "\n", " "), 120)
}

func layerTagsFromMeta(meta map[string]any) []map[string]string {
	layersRaw, ok := meta["layers"].([]any)
	if !ok {
		return nil
	}
	out := make([]map[string]string, 0, len(layersRaw))
	for _, item := range layersRaw {
		row, ok := item.(map[string]any)
		if !ok {
			continue
		}
		status := strings.ToLower(strings.TrimSpace(fmt.Sprint(row["status"])))
		if status != "ok" && status != "info" {
			continue
		}
		mt := strings.ToLower(strings.TrimSpace(fmt.Sprint(row["memory_type"])))
		if mt == "" {
			continue
		}
		label := mt
		if ep, ok := row["evidence_preview"].(string); ok && strings.TrimSpace(ep) != "" {
			label = trimRunesChat(strings.TrimSpace(ep), 40)
		} else if sum, ok := row["summary"].(string); ok && strings.TrimSpace(sum) != "" {
			label = trimRunesChat(strings.TrimSpace(sum), 40)
		}
		out = append(out, map[string]string{
			"memory_type": mt,
			"label":       label,
		})
	}
	return out
}

// LogConversationTurn upserts a session and appends user + assistant messages.
func (s *Service) LogConversationTurn(ctx context.Context, agentID, tenantUserID uuid.UUID, in LogConversationTurnInput) error {
	scopeUser := strings.TrimSpace(in.ScopeUserID)
	if scopeUser == "" {
		return nil
	}
	if _, err := s.ownerAgent(ctx, agentID, tenantUserID); err != nil {
		return err
	}
	sessID := strings.TrimSpace(in.ScopeSessionID)
	if sessID == "" {
		sessID = uuid.New().String()
	}
	ch := normalizeConversationChannel(in.Channel)
	ownerType, ownerID := workspaceAgentOwner(ctx, tenantUserID)
	userText := strings.TrimSpace(in.UserMessage)
	asstText := strings.TrimSpace(in.AssistantMsg)
	if userText == "" && asstText == "" {
		return nil
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var sessionUUID uuid.UUID
	preview := previewFromUserMessage(userText)
	if preview == "" {
		preview = previewFromUserMessage(asstText)
	}
	tokAdd := in.TokensLLM
	if tokAdd < 0 {
		tokAdd = 0
	}
	latSum := int64(0)
	latCnt := 0
	if in.LatencyMs > 0 {
		latSum = int64(in.LatencyMs)
		latCnt = 1
	}
	msgAdd := 0
	if userText != "" {
		msgAdd++
	}
	if asstText != "" {
		msgAdd++
	}

	err = tx.QueryRow(ctx, `
		INSERT INTO agent_conversation_sessions (
			agent_id, tenant_user_id, owner_type, owner_id, scope_user_id, scope_session_id, channel,
			preview, message_count, tokens_total, latency_ms_sum, latency_ms_count, last_message_at
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12, now())
		ON CONFLICT (agent_id, owner_type, owner_id, scope_user_id, scope_session_id, channel)
		DO UPDATE SET
			preview = CASE WHEN EXCLUDED.preview <> '' THEN EXCLUDED.preview ELSE agent_conversation_sessions.preview END,
			message_count = agent_conversation_sessions.message_count + EXCLUDED.message_count,
			tokens_total = agent_conversation_sessions.tokens_total + EXCLUDED.tokens_total,
			latency_ms_sum = agent_conversation_sessions.latency_ms_sum + EXCLUDED.latency_ms_sum,
			latency_ms_count = agent_conversation_sessions.latency_ms_count + EXCLUDED.latency_ms_count,
			last_message_at = now()
		RETURNING id`,
		agentID, tenantUserID, ownerType, ownerID, scopeUser, sessID, ch, preview, msgAdd, tokAdd, latSum, latCnt,
	).Scan(&sessionUUID)
	if err != nil {
		return err
	}

	insertMsg := func(role, content string, meta map[string]any) error {
		if strings.TrimSpace(content) == "" {
			return nil
		}
		metaJSON := `{}`
		if len(meta) > 0 {
			b, _ := json.Marshal(meta)
			metaJSON = string(b)
		}
		_, err := tx.Exec(ctx, `
			INSERT INTO agent_conversation_messages (session_id, role, content, meta)
			VALUES ($1, $2, $3, $4::jsonb)`,
			sessionUUID, role, content, metaJSON,
		)
		return err
	}

	if err := insertMsg("user", userText, nil); err != nil {
		return err
	}
	asstMeta := map[string]any{}
	if in.AssistantMeta != nil {
		for k, v := range in.AssistantMeta {
			asstMeta[k] = v
		}
	}
	if tags := layerTagsFromMeta(asstMeta); len(tags) > 0 {
		asstMeta["source_tags"] = tags
	}
	if err := insertMsg("assistant", asstText, asstMeta); err != nil {
		return err
	}

	return tx.Commit(ctx)
}

// ListConversationSessions returns recent sessions for the conversations tab.
func (s *Service) ListConversationSessions(
	ctx context.Context,
	agentID, tenantUserID uuid.UUID,
	q string,
	channel string,
	days int,
	limit int,
) (*ConversationListResult, error) {
	if _, err := s.ownerAgent(ctx, agentID, tenantUserID); err != nil {
		return nil, err
	}
	if days <= 0 {
		days = 7
	}
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	chFilter := strings.ToLower(strings.TrimSpace(channel))
	if chFilter == "all" {
		chFilter = ""
	}
	search := strings.TrimSpace(q)
	ownerType, ownerID := workspaceAgentOwner(ctx, tenantUserID)

	since := time.Now().UTC().Add(-time.Duration(days) * 24 * time.Hour)

	countSQL := `
		SELECT COUNT(*)::int FROM agent_conversation_sessions
		WHERE agent_id = $1 AND owner_type = $2 AND owner_id = $3 AND last_message_at >= $4
		  AND ($5 = '' OR scope_user_id ILIKE $5 || '%')
		  AND ($6 = '' OR channel = $6)`
	var total int
	if err := s.pool.QueryRow(ctx, countSQL, agentID, ownerType, ownerID, since, search, chFilter).Scan(&total); err != nil {
		return nil, err
	}

	listSQL := fmt.Sprintf(`
		SELECT id, agent_id, scope_user_id, scope_session_id, channel, preview, message_count,
			tokens_total, latency_ms_sum, latency_ms_count, flagged_for_review, created_at, last_message_at
		FROM agent_conversation_sessions
		WHERE agent_id = $1 AND owner_type = $2 AND owner_id = $3 AND last_message_at >= $4
		  AND ($5 = '' OR scope_user_id ILIKE $5 || '%%')
		  AND ($6 = '' OR channel = $6)
		ORDER BY last_message_at DESC
		LIMIT %d`, limit)
	rows, err := s.pool.Query(ctx, listSQL, agentID, ownerType, ownerID, since, search, chFilter)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var sessions []ConversationSession
	for rows.Next() {
		var sess ConversationSession
		var createdAt, lastAt time.Time
		var latSum int64
		var latCnt int
		if err := rows.Scan(
			&sess.ID, &sess.AgentID, &sess.ScopeUserID, &sess.ScopeSessionID, &sess.Channel,
			&sess.Preview, &sess.MessageCount, &sess.TokensTotal, &latSum, &latCnt,
			&sess.FlaggedForReview, &createdAt, &lastAt,
		); err != nil {
			return nil, err
		}
		sess.CreatedAt = createdAt.UTC().Format(rfc3339Nano)
		sess.LastMessageAt = lastAt.UTC().Format(rfc3339Nano)
		if latCnt > 0 {
			avg := int(latSum / int64(latCnt))
			sess.LatencyMsAvg = &avg
		}
		sessions = append(sessions, sess)
	}
	if sessions == nil {
		sessions = []ConversationSession{}
	}
	return &ConversationListResult{Sessions: sessions, TotalCount: total, Days: days}, rows.Err()
}

// GetConversationSession loads transcript for one session.
func (s *Service) GetConversationSession(ctx context.Context, agentID, tenantUserID, sessionID uuid.UUID) (*ConversationDetail, error) {
	if _, err := s.ownerAgent(ctx, agentID, tenantUserID); err != nil {
		return nil, err
	}
	var sess ConversationSession
	ownerType, ownerID := workspaceAgentOwner(ctx, tenantUserID)
	var createdAt, lastAt time.Time
	var latSum int64
	var latCnt int
	err := s.pool.QueryRow(ctx, `
		SELECT id, agent_id, scope_user_id, scope_session_id, channel, preview, message_count,
			tokens_total, latency_ms_sum, latency_ms_count, flagged_for_review, created_at, last_message_at
		FROM agent_conversation_sessions
		WHERE id = $1 AND agent_id = $2 AND owner_type = $3 AND owner_id = $4`,
		sessionID, agentID, ownerType, ownerID,
	).Scan(
		&sess.ID, &sess.AgentID, &sess.ScopeUserID, &sess.ScopeSessionID, &sess.Channel,
		&sess.Preview, &sess.MessageCount, &sess.TokensTotal, &latSum, &latCnt,
		&sess.FlaggedForReview, &createdAt, &lastAt,
	)
	if err == pgx.ErrNoRows {
		return nil, ErrChatNotFound
	}
	if err != nil {
		return nil, err
	}
	sess.CreatedAt = createdAt.UTC().Format(rfc3339Nano)
	sess.LastMessageAt = lastAt.UTC().Format(rfc3339Nano)
	if latCnt > 0 {
		avg := int(latSum / int64(latCnt))
		sess.LatencyMsAvg = &avg
	}

	msgRows, err := s.pool.Query(ctx, `
		SELECT id, role, content, meta, created_at
		FROM agent_conversation_messages
		WHERE session_id = $1
		ORDER BY id ASC
		LIMIT 500`, sessionID)
	if err != nil {
		return nil, err
	}
	defer msgRows.Close()
	var messages []ConversationMessage
	for msgRows.Next() {
		var m ConversationMessage
		var meta []byte
		var ts time.Time
		if err := msgRows.Scan(&m.ID, &m.Role, &m.Content, &meta, &ts); err != nil {
			return nil, err
		}
		if len(meta) > 0 {
			m.Meta = meta
		}
		m.CreatedAt = ts.UTC().Format(rfc3339Nano)
		messages = append(messages, m)
	}
	if messages == nil {
		messages = []ConversationMessage{}
	}
	return &ConversationDetail{Session: sess, Messages: messages}, msgRows.Err()
}

// SetConversationFlagged updates the review flag on a session.
func (s *Service) SetConversationFlagged(ctx context.Context, agentID, tenantUserID, sessionID uuid.UUID, flagged bool) error {
	if _, err := s.ownerAgent(ctx, agentID, tenantUserID); err != nil {
		return err
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, tenantUserID)
	tag, err := s.pool.Exec(ctx, `
		UPDATE agent_conversation_sessions SET flagged_for_review = $5
		WHERE id = $1 AND agent_id = $2 AND owner_type = $3 AND owner_id = $4`,
		sessionID, agentID, ownerType, ownerID, flagged,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrChatNotFound
	}
	return nil
}
