package agent

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/memory"
	"github.com/n8node/maas/backend/internal/openrouter"
)

var ErrChatNotFound = errors.New("chat not found")

const (
	maxAgentChatMessageRunes = 32000
	maxChatORMessages        = 40
	rfc3339Nano              = "2006-01-02T15:04:05.999999999Z07:00"
)

// AgentChat is a persisted dashboard chat thread for an agent.
type AgentChat struct {
	ID           uuid.UUID `json:"id"`
	AgentID      uuid.UUID `json:"agent_id"`
	UserID       uuid.UUID `json:"user_id"`
	Title        string    `json:"title"`
	ScopeUserID  *string   `json:"scope_user_id,omitempty"`
	CreatedAt    string    `json:"created_at"`
	UpdatedAt    string    `json:"updated_at"`
	MessageCount int       `json:"message_count"`
}

// AgentChatMessage is one row in agent_chat_messages.
type AgentChatMessage struct {
	ID        int64           `json:"id"`
	Role      string          `json:"role"`
	Content   string          `json:"content"`
	Meta      json.RawMessage `json:"meta,omitempty"`
	CreatedAt string          `json:"created_at"`
}

// ChatTurnResult is returned after a user message is processed.
type ChatTurnResult struct {
	UserMessageID      int64           `json:"user_message_id"`
	AssistantMessageID int64           `json:"assistant_message_id"`
	Assistant          string          `json:"assistant"`
	AssistantMeta      json.RawMessage `json:"assistant_meta"`
	TokensLLM          int64           `json:"tokens_llm"`
}

type ManualEpisodeSaveResult struct {
	AssistantMessageID int64  `json:"assistant_message_id"`
	UserMessageID      int64  `json:"user_message_id"`
	InstanceID         string `json:"instance_id"`
	Saved              bool   `json:"saved"`
}

func agentSystemPromptFromConfig(raw json.RawMessage) string {
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil || m == nil {
		return ""
	}
	for _, key := range []string{"system_prompt", "systemPrompt"} {
		if v, ok := m[key].(string); ok {
			return strings.TrimSpace(v)
		}
	}
	return ""
}

func buildChatSystemPrompt(basePrompt, retrieved string) string {
	b := strings.TrimSpace(basePrompt)
	if b == "" {
		b = "You are a helpful assistant. The platform attached RETRIEVED MEMORY from the user's agent layers for this turn — use it when it helps answer, and keep citations when they appear in that block."
	}
	r := strings.TrimSpace(retrieved)
	if r == "" {
		return b + "\n\n--- RETRIEVED MEMORY ---\n(nothing substantive retrieved for this turn)"
	}
	return b + "\n\n--- RETRIEVED MEMORY ---\n" + r
}

func layerImpact(score float64) string {
	switch {
	case score >= 0.75:
		return "high"
	case score >= 0.45:
		return "medium"
	case score > 0:
		return "low"
	default:
		return "none"
	}
}

func layerEvidencePreview(sl layerSlot) string {
	if sl.qr != nil {
		for _, c := range sl.qr.Citations {
			sn := trimRunesChat(strings.TrimSpace(c.Snippet), 180)
			if sn != "" {
				return sn
			}
		}
	}
	msg := trimRunesChat(strings.TrimSpace(sl.ul.Message), 180)
	if msg == "" {
		return ""
	}
	return msg
}

func buildChatLayerTrace(layers []LayerDetail, slots []layerSlot) []map[string]any {
	byInst := make(map[uuid.UUID]layerSlot)
	for _, sl := range slots {
		byInst[sl.detail.InstanceID] = sl
	}
	out := make([]map[string]any, 0, len(layers))
	for _, d := range layers {
		row := map[string]any{
			"memory_type": d.MemoryType,
			"instance_id": d.InstanceID.String(),
		}
		if !d.Enabled {
			row["status"] = "off"
			row["detail"] = "layer disabled"
			row["summary"] = "This memory layer is paused, so it did not participate in the answer."
			row["impact"] = "none"
			out = append(out, row)
			continue
		}
		sl, ok := byInst[d.InstanceID]
		if !ok {
			row["status"] = "off"
			row["summary"] = "This memory layer was not queried in this turn."
			row["impact"] = "none"
			out = append(out, row)
			continue
		}
		mt := strings.ToLower(strings.TrimSpace(d.MemoryType))
		if mt == "working" {
			row["status"] = "info"
			row["detail"] = "session memory; dashboard stores the last turn here when this layer is enabled"
			row["summary"] = "Working memory keeps the latest session context and is updated after the reply."
			row["impact"] = "medium"
			out = append(out, row)
			continue
		}
		if strings.TrimSpace(sl.ul.Error) != "" {
			row["status"] = "error"
			row["detail"] = sl.ul.Error
			row["summary"] = "This layer had an error and was not used for answer grounding."
			row["impact"] = "none"
			out = append(out, row)
			continue
		}
		if strings.TrimSpace(sl.ul.Message) == "" && (sl.qr == nil || len(sl.qr.Citations) == 0) {
			row["status"] = "empty"
			row["tokens_used"] = sl.ul.TokensUsed
			row["summary"] = "No relevant context was found in this memory layer for the current message."
			row["impact"] = "none"
			out = append(out, row)
			continue
		}
		row["status"] = "ok"
		row["tokens_used"] = sl.ul.TokensUsed
		row["detail"] = fmt.Sprintf("retrieval score %.2f", sl.ul.RetrievalScore)
		row["impact"] = layerImpact(sl.ul.RetrievalScore)
		row["summary"] = "This memory layer contributed context to the final answer."
		if p := layerEvidencePreview(sl); p != "" {
			row["evidence_preview"] = p
		}
		row["technical"] = map[string]any{
			"retrieval_score": sl.ul.RetrievalScore,
			"tokens_used":     sl.ul.TokensUsed,
			"status":          row["status"],
		}
		out = append(out, row)
	}
	return out
}

// CreateAgentChat inserts a new chat row.
func (s *Service) CreateAgentChat(ctx context.Context, agentID, userID uuid.UUID, title string, scopeUser *string) (uuid.UUID, error) {
	if _, err := s.ownerAgent(ctx, agentID, userID); err != nil {
		return uuid.Nil, err
	}
	t := strings.TrimSpace(title)
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	var id uuid.UUID
	err := s.pool.QueryRow(ctx, `
		INSERT INTO agent_chats (agent_id, user_id, title, scope_user_id, owner_type, owner_id)
		VALUES ($1,$2,$3,$4,$5,$6)
		RETURNING id`,
		agentID, userID, t, scopeUser, ownerType, ownerID,
	).Scan(&id)
	return id, err
}

// ListAgentChats returns chats for an agent, newest first.
func (s *Service) ListAgentChats(ctx context.Context, agentID, userID uuid.UUID) ([]AgentChat, error) {
	if _, err := s.ownerAgent(ctx, agentID, userID); err != nil {
		return nil, err
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	rows, err := s.pool.Query(ctx, `
		SELECT c.id, c.agent_id, c.user_id, c.title, c.scope_user_id, c.created_at, c.updated_at,
			(SELECT COUNT(*)::int FROM agent_chat_messages m WHERE m.chat_id = c.id) AS message_count
		FROM agent_chats c
		WHERE c.agent_id = $1 AND c.owner_type = $2 AND c.owner_id = $3
		ORDER BY c.updated_at DESC`,
		agentID, ownerType, ownerID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AgentChat
	for rows.Next() {
		var c AgentChat
		var su *string
		var createdAt, updatedAt time.Time
		if err := rows.Scan(&c.ID, &c.AgentID, &c.UserID, &c.Title, &su, &createdAt, &updatedAt, &c.MessageCount); err != nil {
			return nil, err
		}
		c.ScopeUserID = su
		c.CreatedAt = createdAt.UTC().Format(rfc3339Nano)
		c.UpdatedAt = updatedAt.UTC().Format(rfc3339Nano)
		out = append(out, c)
	}
	return out, rows.Err()
}

func (s *Service) ownerChat(ctx context.Context, chatID, agentID, userID uuid.UUID) (*string, error) {
	var su *string
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	err := s.pool.QueryRow(ctx, `
		SELECT scope_user_id FROM agent_chats
		WHERE id = $1 AND agent_id = $2 AND owner_type = $3 AND owner_id = $4`,
		chatID, agentID, ownerType, ownerID,
	).Scan(&su)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrChatNotFound
	}
	return su, err
}

// DeleteAgentChat removes a chat and its messages.
func (s *Service) DeleteAgentChat(ctx context.Context, agentID, userID, chatID uuid.UUID) error {
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	tag, err := s.pool.Exec(ctx, `
		DELETE FROM agent_chats WHERE id = $1 AND agent_id = $2 AND owner_type = $3 AND owner_id = $4`,
		chatID, agentID, ownerType, ownerID,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrChatNotFound
	}
	return nil
}

// ClearAgentChatMessages deletes all messages for a chat.
func (s *Service) ClearAgentChatMessages(ctx context.Context, agentID, userID, chatID uuid.UUID) error {
	if _, err := s.ownerChat(ctx, chatID, agentID, userID); err != nil {
		return err
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	_, err := s.pool.Exec(ctx, `
		DELETE FROM agent_chat_messages m
		USING agent_chats c
		WHERE m.chat_id = c.id AND c.id = $1 AND c.agent_id = $2
		  AND c.owner_type = $3 AND c.owner_id = $4`, chatID, agentID, ownerType, ownerID)
	if err != nil {
		return err
	}
	_, _ = s.pool.Exec(ctx, `UPDATE agent_chats SET updated_at = now() WHERE id = $1 AND agent_id = $2 AND owner_type = $3 AND owner_id = $4`, chatID, agentID, ownerType, ownerID)
	return nil
}

// SaveChatTurnToEpisode manually saves an existing completed turn (user+assistant) to episodic memory.
func (s *Service) SaveChatTurnToEpisode(ctx context.Context, agentID, userID, chatID uuid.UUID, assistantMessageID int64, scopeOverride *string) (*ManualEpisodeSaveResult, error) {
	chatScope, err := s.ownerChat(ctx, chatID, agentID, userID)
	if err != nil {
		return nil, err
	}
	if assistantMessageID <= 0 {
		return nil, fmt.Errorf("invalid assistant message id")
	}

	var assistantText string
	err = s.pool.QueryRow(ctx, `
		SELECT content
		FROM agent_chat_messages
		WHERE chat_id = $1 AND id = $2 AND role = 'assistant'`,
		chatID, assistantMessageID,
	).Scan(&assistantText)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("assistant message not found")
	}
	if err != nil {
		return nil, err
	}

	var userMsgID int64
	var userText string
	err = s.pool.QueryRow(ctx, `
		SELECT id, content
		FROM agent_chat_messages
		WHERE chat_id = $1 AND role = 'user' AND id < $2
		ORDER BY id DESC
		LIMIT 1`,
		chatID, assistantMessageID,
	).Scan(&userMsgID, &userText)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("no user message paired with assistant message")
	}
	if err != nil {
		return nil, err
	}

	effectiveScope := chatScope
	if scopeOverride != nil && strings.TrimSpace(*scopeOverride) != "" {
		v := strings.TrimSpace(*scopeOverride)
		effectiveScope = &v
	}
	var scopePtr *string
	if effectiveScope != nil && strings.TrimSpace(*effectiveScope) != "" {
		scopePtr = effectiveScope
	}

	sessionScope := chatID.String()
	text := fmt.Sprintf("User: %s\nAssistant: %s", strings.TrimSpace(userText), strings.TrimSpace(assistantText))
	_, iid, err := s.UnifiedIngest(ctx, agentID, userID, UnifiedIngestInput{
		TargetMemoryType: "episodic",
		Text:             text,
		UserScope:        scopePtr,
		SessionScope:     &sessionScope,
		SourceLabel:      "agent_dashboard_chat_manual_save",
	})
	if err != nil {
		return nil, err
	}

	now := time.Now().UTC().Format(rfc3339Nano)
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	_, _ = s.pool.Exec(ctx, `
		UPDATE agent_chat_messages
		SET meta = jsonb_set(
			jsonb_set(
				jsonb_set(COALESCE(meta, '{}'::jsonb), '{manual_episode_saved}', 'true'::jsonb, true),
				'{manual_episode_saved_user_message_id}', to_jsonb($3::bigint), true
			),
			'{manual_episode_saved_at}', to_jsonb($4::text), true
		)
		WHERE chat_id = $1 AND id = $2
		  AND EXISTS (SELECT 1 FROM agent_chats c WHERE c.id = agent_chat_messages.chat_id AND c.agent_id = $5 AND c.owner_type = $6 AND c.owner_id = $7)`,
		chatID, assistantMessageID, userMsgID, now, agentID, ownerType, ownerID,
	)
	_, _ = s.pool.Exec(ctx, `UPDATE agent_chats SET updated_at = now() WHERE id = $1 AND agent_id = $2 AND owner_type = $3 AND owner_id = $4`, chatID, agentID, ownerType, ownerID)

	return &ManualEpisodeSaveResult{
		AssistantMessageID: assistantMessageID,
		UserMessageID:      userMsgID,
		InstanceID:         iid.String(),
		Saved:              true,
	}, nil
}

// ListAgentChatMessages returns up to limit messages in chronological order.
func (s *Service) ListAgentChatMessages(ctx context.Context, agentID, userID, chatID uuid.UUID, limit int) ([]AgentChatMessage, error) {
	if _, err := s.ownerChat(ctx, chatID, agentID, userID); err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 500 {
		limit = 200
	}
	q := fmt.Sprintf(`
		SELECT id, role, content, meta, created_at
		FROM agent_chat_messages
		WHERE chat_id = $1
		ORDER BY id ASC
		LIMIT %d`, limit)
	rows, err := s.pool.Query(ctx, q, chatID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AgentChatMessage
	for rows.Next() {
		var m AgentChatMessage
		var meta []byte
		var createdAt time.Time
		if err := rows.Scan(&m.ID, &m.Role, &m.Content, &meta, &createdAt); err != nil {
			return nil, err
		}
		if len(meta) > 0 {
			m.Meta = meta
		}
		m.CreatedAt = createdAt.UTC().Format(rfc3339Nano)
		out = append(out, m)
	}
	return out, rows.Err()
}

func trimRunesChat(s string, maxRunes int) string {
	if maxRunes <= 0 {
		return ""
	}
	r := []rune(s)
	if len(r) <= maxRunes {
		return s
	}
	return string(r[:maxRunes]) + "…"
}

func (s *Service) loadRecentChatTurns(ctx context.Context, chatID uuid.UUID) ([]openrouter.ChatMessage, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT role, content FROM (
			SELECT id, role, content FROM agent_chat_messages
			WHERE chat_id = $1 AND role IN ('user','assistant')
			ORDER BY id DESC
			LIMIT $2
		) sub ORDER BY sub.id ASC`,
		chatID, maxChatORMessages)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []openrouter.ChatMessage
	for rows.Next() {
		var role, content string
		if err := rows.Scan(&role, &content); err != nil {
			return nil, err
		}
		out = append(out, openrouter.ChatMessage{Role: role, Content: content})
	}
	return out, rows.Err()
}

func (s *Service) maybeSetChatTitle(ctx context.Context, agentID, userID, chatID uuid.UUID, firstUserText string) {
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	var title string
	err := s.pool.QueryRow(ctx, `SELECT title FROM agent_chats WHERE id = $1 AND agent_id = $2 AND owner_type = $3 AND owner_id = $4`, chatID, agentID, ownerType, ownerID).Scan(&title)
	if err != nil || strings.TrimSpace(title) != "" {
		return
	}
	t := trimRunesChat(strings.TrimSpace(firstUserText), 80)
	if t == "" {
		return
	}
	_, _ = s.pool.Exec(ctx, `UPDATE agent_chats SET title = $2, updated_at = now() WHERE id = $1 AND agent_id = $3 AND owner_type = $4 AND owner_id = $5`, chatID, t, agentID, ownerType, ownerID)
}

func writeAfterChatTurn(ctx context.Context, s *Service, agentID, userID uuid.UUID, layers []LayerDetail, userText, assistantText string, scope *string, chatID uuid.UUID, userStarred bool) []map[string]any {
	sessionStr := chatID.String()
	writes := make([]map[string]any, 0, 2)

	// Episodic: first enabled episodic layer
	for _, d := range layers {
		if !d.Enabled {
			continue
		}
		if strings.ToLower(strings.TrimSpace(d.MemoryType)) != "episodic" {
			continue
		}
		text := fmt.Sprintf("User: %s\nAssistant: %s", userText, assistantText)
		instCfg, cfgErr := s.getInstanceConfig(ctx, userID, d.InstanceID)
		captureCfg := readEpisodeCaptureConfig(instCfg)
		policy := captureCfg.PersonalPolicy
		if len(policy) == 0 && captureCfg.PersonalPrompt != "" {
			policy = compilePersonalPolicy(captureCfg.PersonalPrompt)
		}
		isDup := false
		if cfgErr == nil {
			if dup, err := s.isLikelyDuplicateEpisode(ctx, d.InstanceID, &sessionStr, text); err == nil {
				isDup = dup
			}
		}
		signals := scoreEpisodeTurn(userText, assistantText, isDup, policy)
		save, reason := shouldSaveEpisode(captureCfg.Mode, signals, userText, userStarred)
		w := map[string]any{
			"memory_type":    "episodic",
			"instance_id":    d.InstanceID.String(),
			"action":         "ingest",
			"capture_mode":   captureCfg.Mode,
			"capture_reason": reason,
			"user_starred":   userStarred,
			"importance":     signals.Total,
			"signals": map[string]any{
				"decision":   signals.Decision,
				"preference": signals.Preference,
				"constraint": signals.Constraint,
				"continuity": signals.Continuity,
				"novelty":    signals.Novelty,
				"redundancy": signals.Redundancy,
				"small_talk": signals.SmallTalk,
			},
		}
		if cfgErr != nil {
			w["config_error"] = cfgErr.Error()
		}
		if !save {
			w["ok"] = true
			w["action"] = "skip"
			w["summary"] = "Skipped episodic write for this turn because the capture policy classified it as non-essential."
			w["preview"] = trimRunesChat(text, 200)
			w["where_to_view"] = "No new episodic row created."
			writes = append(writes, w)
			break
		}
		_, _, err := s.UnifiedIngest(ctx, agentID, userID, UnifiedIngestInput{
			TargetMemoryType: "episodic",
			Text:             text,
			UserScope:        scope,
			SessionScope:     &sessionStr,
			SourceLabel:      "agent_dashboard_chat",
		})
		w["ok"] = err == nil
		w["summary"] = "Saved this turn to episodic memory so the agent can recall it in future chats."
		w["preview"] = trimRunesChat(text, 200)
		w["where_to_view"] = "Open this episodic instance and check recent entries for the current chat scope."
		if err != nil {
			w["error"] = err.Error()
		}
		writes = append(writes, w)
		break
	}

	// Reflective: first enabled reflective layer
	for _, d := range layers {
		if !d.Enabled {
			continue
		}
		if strings.ToLower(strings.TrimSpace(d.MemoryType)) != "reflective" {
			continue
		}
		text := fmt.Sprintf("User: %s\nAssistant: %s", userText, assistantText)
		consentTrue := true
		_, _, err := s.UnifiedIngest(ctx, agentID, userID, UnifiedIngestInput{
			TargetMemoryType: "reflective",
			Text:             text,
			UserScope:        scope,
			SessionScope:     &sessionStr,
			SourceLabel:      "agent_dashboard_chat",
			Consent:          &consentTrue,
		})
		w := map[string]any{"memory_type": "reflective", "ok": err == nil}
		w["instance_id"] = d.InstanceID.String()
		w["action"] = "ingest"
		w["session_id"] = sessionStr
		w["summary"] = "Saved this turn to reflective memory so emotional signals and patterns can be learned over time."
		w["preview"] = trimRunesChat(text, 200)
		w["where_to_view"] = "Open this reflective instance and check recent reactions/patterns for the current scope."
		if err != nil {
			w["error"] = err.Error()
		}
		writes = append(writes, w)
		break
	}

	// Working: first enabled working layer
	for _, d := range layers {
		if !d.Enabled {
			continue
		}
		if strings.ToLower(strings.TrimSpace(d.MemoryType)) != "working" {
			continue
		}
		payload, _ := json.Marshal(map[string]any{
			"user":       userText,
			"assistant":  assistantText,
			"chat_id":    sessionStr,
			"updated_at": time.Now().UTC().Format(time.RFC3339),
		})
		_, _, err := s.UnifiedIngest(ctx, agentID, userID, UnifiedIngestInput{
			TargetMemoryType: "working",
			SessionID:        sessionStr,
			Key:              "dashboard_last_turn",
			WorkingValue:     payload,
			UserScope:        scope,
		})
		w := map[string]any{"memory_type": "working", "ok": err == nil}
		w["instance_id"] = d.InstanceID.String()
		w["action"] = "upsert"
		w["session_id"] = sessionStr
		w["key"] = "dashboard_last_turn"
		w["summary"] = "Updated working memory with the latest user/assistant turn for this chat session."
		w["preview"] = trimRunesChat(fmt.Sprintf("user: %s | assistant: %s", userText, assistantText), 200)
		w["where_to_view"] = "Open this working instance and read session key dashboard_last_turn."
		if err != nil {
			w["error"] = err.Error()
		}
		writes = append(writes, w)
		break
	}

	return writes
}

// PostAgentChatTurn stores the user message, retrieves memory, runs the chat model, stores the assistant message, and writes episodic/working when configured.
func (s *Service) PostAgentChatTurn(ctx context.Context, agentID, userID, chatID uuid.UUID, userText string, topK int, scopeOverride *string, userStarred bool) (*ChatTurnResult, error) {
	a, err := s.ownerAgent(ctx, agentID, userID)
	if err != nil {
		return nil, err
	}
	chatScope, err := s.ownerChat(ctx, chatID, agentID, userID)
	if err != nil {
		return nil, err
	}
	userText = strings.TrimSpace(userText)
	if userText == "" {
		return nil, memory.ErrEmptyQuery
	}
	if utf8.RuneCountInString(userText) > maxAgentChatMessageRunes {
		userText = trimRunesChat(userText, maxAgentChatMessageRunes)
	}

	effectiveScope := chatScope
	if scopeOverride != nil && strings.TrimSpace(*scopeOverride) != "" {
		v := strings.TrimSpace(*scopeOverride)
		effectiveScope = &v
	}
	var scopePtr *string
	if effectiveScope != nil && strings.TrimSpace(*effectiveScope) != "" {
		scopePtr = effectiveScope
	}

	sessionScope := chatID.String()
	sessPtr := &sessionScope

	if topK <= 0 {
		topK = 5
	}

	userMetaJSON := `{}`
	if userStarred {
		userMetaJSON = `{"starred_for_episode":true}`
	}
	var userMsgID int64
	err = s.pool.QueryRow(ctx, `
		INSERT INTO agent_chat_messages (chat_id, role, content, meta)
		VALUES ($1, 'user', $2, $3::jsonb)
		RETURNING id`,
		chatID, userText, userMetaJSON,
	).Scan(&userMsgID)
	if err != nil {
		return nil, err
	}
	s.maybeSetChatTitle(ctx, agentID, userID, chatID, userText)

	layers, err := func() ([]LayerDetail, error) {
		_, ly, e := s.GetWithLayers(ctx, agentID, userID)
		return ly, e
	}()
	if err != nil {
		return nil, err
	}

	cfg, slots, _, err := s.retrieveAgentLayerSlots(ctx, agentID, userID, userText, topK, scopePtr, sessPtr)
	if err != nil {
		return nil, err
	}

	selected := selectForMerge(cfg.MergeStrategy, slots, cfg.MaxContextTokens, cfg.LayerWeights)
	merged := mergedConcatMessage(selected)
	if strings.TrimSpace(merged) == "" {
		merged = "No layer returned a substantive answer."
	}

	sys := buildChatSystemPrompt(agentSystemPromptFromConfig(a.Config), merged)

	history, err := s.loadRecentChatTurns(ctx, chatID)
	if err != nil {
		return nil, err
	}

	msgs := make([]openrouter.ChatMessage, 0, len(history)+1)
	msgs = append(msgs, openrouter.ChatMessage{Role: "system", Content: sys})
	for _, h := range history {
		if h.Role != "user" && h.Role != "assistant" {
			continue
		}
		msgs = append(msgs, openrouter.ChatMessage{Role: h.Role, Content: h.Content})
	}

	model := strings.TrimSpace(cfg.SynthesisModel)
	assistant, tokLLM, err := s.mem.CompleteMultiTurn(ctx, userID, model, msgs, "agent_chat")
	if err != nil {
		return nil, err
	}

	layerTrace := buildChatLayerTrace(layers, slots)
	writes := writeAfterChatTurn(ctx, s, agentID, userID, layers, userText, assistant, scopePtr, chatID, userStarred)

	metaObj := map[string]any{
		"layers":     layerTrace,
		"writes":     writes,
		"tokens_llm": tokLLM,
	}
	metaJSON, _ := json.Marshal(metaObj)

	var asstID int64
	err = s.pool.QueryRow(ctx, `
		INSERT INTO agent_chat_messages (chat_id, role, content, meta)
		VALUES ($1, 'assistant', $2, $3::jsonb)
		RETURNING id`,
		chatID, assistant, string(metaJSON),
	).Scan(&asstID)
	if err != nil {
		return nil, err
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	_, _ = s.pool.Exec(ctx, `UPDATE agent_chats SET updated_at = now() WHERE id = $1 AND agent_id = $2 AND owner_type = $3 AND owner_id = $4`, chatID, agentID, ownerType, ownerID)

	s.recordAgentQuery(ctx, userID, agentID, tokLLM, "agent_chat", false)

	if scopePtr != nil {
		var metaMap map[string]any
		_ = json.Unmarshal(metaJSON, &metaMap)
		_ = s.LogConversationTurn(ctx, agentID, userID, LogConversationTurnInput{
			ScopeUserID:    *scopePtr,
			ScopeSessionID: sessionScope,
			Channel:        ConversationChannelDashboardChat,
			UserMessage:    userText,
			AssistantMsg:   assistant,
			TokensLLM:      tokLLM,
			AssistantMeta:  metaMap,
		})
	}

	return &ChatTurnResult{
		UserMessageID:      userMsgID,
		AssistantMessageID: asstID,
		Assistant:          assistant,
		AssistantMeta:      metaJSON,
		TokensLLM:          tokLLM,
	}, nil
}
