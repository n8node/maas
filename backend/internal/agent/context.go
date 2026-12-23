package agent

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type ContextService struct {
	db *pgxpool.Pool
}

func NewContextService(db *pgxpool.Pool) *ContextService {
	return &ContextService{db: db}
}

// ContextLayer is one memory layer contribution for prompt assembly and snapshot metadata.
type ContextLayer struct {
	InstanceID   uuid.UUID `json:"instance_id"`
	MemoryType   string    `json:"memory_type"`
	Role         string    `json:"role"`
	Priority     int       `json:"priority"`
	Content      string    `json:"content"`
	Tokens       int       `json:"tokens"`
	CitationRefs []string  `json:"citation_refs,omitempty"`
}

// ContextResult is the structured agent context used by POST /agents/:id/context and snapshots.
type ContextResult struct {
	AgentID          uuid.UUID      `json:"agent_id"`
	ScopeUserID      string         `json:"scope_user_id"`
	ScopeSessionID   string         `json:"scope_session_id"`
	Layers           []ContextLayer `json:"layers"`
	LayersUsed       []string       `json:"layers_used"`
	LayersSkipped    []string       `json:"layers_skipped"`
	CombinedContext  string         `json:"combined_context"`
	TotalTokens      int            `json:"total_tokens"`
	MaxContextTokens int            `json:"max_context_tokens"`
	Truncated        bool           `json:"truncated"`
	WhyIncluded      map[string]any `json:"why_included,omitempty"`
}

func (s *Service) GetContext(ctx context.Context, agentID, userID uuid.UUID, userScope, sessionScope *string) (*ContextResult, error) {
	a, err := s.ownerAgent(ctx, agentID, userID)
	if err != nil {
		return nil, err
	}
	var su string
	if userScope != nil {
		su = strings.TrimSpace(*userScope)
	}
	if su == "" {
		return nil, ErrScopeUserRequired
	}
	var ss string
	if sessionScope != nil {
		ss = strings.TrimSpace(*sessionScope)
	}
	cfg := parseAgentRuntimeConfig(a.Config)
	maxTok := cfg.MaxContextTokens
	if maxTok <= 0 {
		maxTok = DefaultMaxContextTokens
	}
	cs := NewContextService(s.pool)
	return cs.BuildContextResult(ctx, agentID, userID, su, ss, maxTok)
}

type ComposeContextInput struct {
	ScopeUserID string `json:"scope_user_id"`
	SessionID   string `json:"session_id,omitempty"`
	TopK        int    `json:"top_k,omitempty"`
}

func (s *ContextService) ComposeContext(ctx context.Context, agentID uuid.UUID, userID uuid.UUID, in ComposeContextInput) (string, error) {
	if in.ScopeUserID == "" {
		return "", fmt.Errorf("scope_user_id is required")
	}
	if in.TopK <= 0 {
		in.TopK = 10
	}

	layers, err := s.loadAgentLayers(ctx, agentID, userID)
	if err != nil {
		return "", err
	}
	if len(layers) == 0 {
		return "", fmt.Errorf("agent has no layers")
	}

	var blocks []string
	for _, layer := range layers {
		if !layer.Enabled {
			continue
		}
		block, err := s.fetchFromInstance(ctx, layer.InstanceID, layer.MemoryType, in.ScopeUserID, in.SessionID, in.TopK)
		if err != nil {
			return "", err
		}
		if strings.TrimSpace(block) == "" {
			continue
		}
		blocks = append(blocks, block)
	}

	if len(blocks) == 0 {
		return "", nil
	}
	return strings.Join(blocks, "\n\n"), nil
}

// BuildContextResult loads each enabled layer, merges blocks, and trims to maxContextTokens (approximate).
func (s *ContextService) BuildContextResult(ctx context.Context, agentID, ownerUserID uuid.UUID, scopeUserID, sessionID string, maxContextTokens int) (*ContextResult, error) {
	topK := 10
	if maxContextTokens <= 0 {
		maxContextTokens = DefaultMaxContextTokens
	}

	out := &ContextResult{
		AgentID:          agentID,
		ScopeUserID:      scopeUserID,
		ScopeSessionID:   sessionID,
		MaxContextTokens: maxContextTokens,
		WhyIncluded:      map[string]any{},
	}

	layers, err := s.loadAgentLayers(ctx, agentID, ownerUserID)
	if err != nil {
		return nil, err
	}

	var skipped []string
	for _, layer := range layers {
		if !layer.Enabled {
			skipped = append(skipped, layer.MemoryType)
			continue
		}
		block, err := s.fetchFromInstance(ctx, layer.InstanceID, layer.MemoryType, scopeUserID, sessionID, topK)
		if err != nil {
			return nil, err
		}
		if strings.TrimSpace(block) == "" {
			skipped = append(skipped, layer.MemoryType)
			continue
		}
		tok := estimateTokensRough(block)
		out.Layers = append(out.Layers, ContextLayer{
			InstanceID: layer.InstanceID,
			MemoryType: layer.MemoryType,
			Role:       layer.Role,
			Priority:   layer.Priority,
			Content:    block,
			Tokens:     tok,
		})
		out.LayersUsed = append(out.LayersUsed, layer.MemoryType)
		out.WhyIncluded[layer.MemoryType] = map[string]any{
			"role": layer.Role, "priority": layer.Priority, "top_k": topK,
		}
	}
	out.LayersSkipped = skipped

	var blocks []string
	for _, l := range out.Layers {
		blocks = append(blocks, l.Content)
	}
	combined := strings.Join(blocks, "\n\n")
	if estimateTokensRough(combined) > maxContextTokens {
		combined = trimRunes(combined, runeBudgetFromTokens(maxContextTokens))
		out.Truncated = true
	}
	out.CombinedContext = combined
	out.TotalTokens = estimateTokensRough(combined)
	return out, nil
}

func estimateTokensRough(s string) int {
	n := utf8.RuneCountInString(s)
	if n == 0 {
		return 0
	}
	t := n / 4
	if t < 1 {
		return 1
	}
	return t
}

type agentLayerRow struct {
	InstanceID uuid.UUID
	MemoryType string
	Role       string
	Priority   int
	Enabled    bool
}

func (s *ContextService) loadAgentLayers(ctx context.Context, agentID uuid.UUID, userID uuid.UUID) ([]agentLayerRow, error) {
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	rows, err := s.db.Query(ctx, `
		SELECT al.instance_id, mi.memory_type, al.role, al.priority, al.enabled
		FROM agent_layers al
		JOIN memory_instances mi ON mi.id = al.instance_id
		JOIN resource_ownership agent_owner ON agent_owner.resource_type = 'agent' AND agent_owner.resource_id = al.agent_id
		JOIN resource_ownership instance_owner ON instance_owner.resource_type = 'memory_instance' AND instance_owner.resource_id = mi.id
		WHERE al.agent_id = $1 AND mi.user_id = $2 AND mi.status != 'deleted'
		  AND agent_owner.owner_type = $3 AND instance_owner.owner_type = $3
		  AND (($3 = 'user' AND agent_owner.owner_user_id = $4 AND instance_owner.owner_user_id = $4)
		       OR ($3 = 'organization' AND agent_owner.owner_organization_id = $4 AND instance_owner.owner_organization_id = $4))
		ORDER BY al.priority ASC, al.created_at ASC
	`, agentID, userID, ownerType, ownerID)
	if err != nil {
		return nil, fmt.Errorf("load agent layers: %w", err)
	}
	defer rows.Close()

	var out []agentLayerRow
	for rows.Next() {
		var row agentLayerRow
		if err := rows.Scan(&row.InstanceID, &row.MemoryType, &row.Role, &row.Priority, &row.Enabled); err != nil {
			return nil, fmt.Errorf("scan agent layer: %w", err)
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func (s *ContextService) fetchFromInstance(ctx context.Context, instanceID uuid.UUID, memoryType, scopeUserID, sessionID string, topK int) (string, error) {
	switch strings.ToLower(memoryType) {
	case "working":
		return s.fetchWorking(ctx, instanceID, scopeUserID, sessionID, topK)
	case "episodic":
		return s.fetchEpisodic(ctx, instanceID, scopeUserID, sessionID, topK)
	case "rag":
		return s.fetchRAG(ctx, instanceID, scopeUserID, topK)
	case "wiki":
		return s.fetchWiki(ctx, instanceID, topK)
	case "graph":
		return s.fetchGraph(ctx, instanceID, scopeUserID, topK)
	case "reflective":
		return s.fetchReflective(ctx, instanceID, scopeUserID, topK)
	default:
		return "", nil
	}
}

func (s *ContextService) fetchWorking(ctx context.Context, instanceID uuid.UUID, scopeUserID, sessionID string, topK int) (string, error) {
	sess := sessionID
	if strings.TrimSpace(sess) == "" {
		sess = scopeUserID
	}
	rows, err := s.db.Query(ctx, `
		SELECT key, value
		FROM working_memory_entries
		WHERE instance_id = $1 AND scope_user_id = $2 AND session_id = $3
		ORDER BY updated_at DESC
		LIMIT $4
	`, instanceID, scopeUserID, sess, topK)
	if err != nil {
		return "", fmt.Errorf("fetch working: %w", err)
	}
	defer rows.Close()
	var lines []string
	for rows.Next() {
		var key string
		var val []byte
		if err := rows.Scan(&key, &val); err != nil {
			return "", fmt.Errorf("scan working row: %w", err)
		}
		lines = append(lines, fmt.Sprintf("- %s: %s", key, string(val)))
	}
	if len(lines) == 0 {
		return "", nil
	}
	return "<working_memory>\n" + strings.Join(lines, "\n") + "\n</working_memory>", nil
}

func (s *ContextService) fetchEpisodic(ctx context.Context, instanceID uuid.UUID, scopeUserID, sessionID string, topK int) (string, error) {
	var rows interface {
		Next() bool
		Scan(dest ...any) error
		Close()
	}
	var err error
	if strings.TrimSpace(sessionID) != "" {
		rows, err = s.db.Query(ctx, `
			SELECT content
			FROM episodic_memories
			WHERE instance_id = $1
			  AND (user_scope IS NULL OR user_scope = $2)
			  AND (session_scope IS NULL OR session_scope = $3)
			ORDER BY created_at DESC
			LIMIT $4
		`, instanceID, scopeUserID, sessionID, topK)
	} else {
		rows, err = s.db.Query(ctx, `
			SELECT content
			FROM episodic_memories
			WHERE instance_id = $1 AND (user_scope IS NULL OR user_scope = $2)
			ORDER BY created_at DESC
			LIMIT $3
		`, instanceID, scopeUserID, topK)
	}
	if err != nil {
		return "", fmt.Errorf("fetch episodic: %w", err)
	}
	defer rows.Close()
	var lines []string
	for rows.Next() {
		var content string
		if err := rows.Scan(&content); err != nil {
			return "", fmt.Errorf("scan episodic row: %w", err)
		}
		lines = append(lines, "- "+content)
	}
	if len(lines) == 0 {
		return "", nil
	}
	return "<episodic_memory>\n" + strings.Join(lines, "\n") + "\n</episodic_memory>", nil
}

func (s *ContextService) fetchRAG(ctx context.Context, instanceID uuid.UUID, scopeUserID string, topK int) (string, error) {
	rows, err := s.db.Query(ctx, `
		SELECT content
		FROM rag_chunks
		WHERE instance_id = $1
		  AND (user_scope IS NULL OR user_scope = $2)
		ORDER BY created_at DESC
		LIMIT $3
	`, instanceID, scopeUserID, topK)
	if err != nil {
		return "", fmt.Errorf("fetch rag: %w", err)
	}
	defer rows.Close()
	var lines []string
	for rows.Next() {
		var content string
		if err := rows.Scan(&content); err != nil {
			return "", fmt.Errorf("scan rag row: %w", err)
		}
		lines = append(lines, "- "+content)
	}
	if len(lines) == 0 {
		return "", nil
	}
	return "<knowledge_base>\n" + strings.Join(lines, "\n") + "\n</knowledge_base>", nil
}

func (s *ContextService) fetchWiki(ctx context.Context, instanceID uuid.UUID, topK int) (string, error) {
	rows, err := s.db.Query(ctx, `
		SELECT title, description
		FROM wiki_concepts
		WHERE instance_id = $1 AND state IN ('active', 'weak')
		ORDER BY updated_at DESC
		LIMIT $2
	`, instanceID, topK)
	if err != nil {
		return "", fmt.Errorf("fetch wiki: %w", err)
	}
	defer rows.Close()
	var lines []string
	for rows.Next() {
		var title, desc string
		if err := rows.Scan(&title, &desc); err != nil {
			return "", fmt.Errorf("scan wiki row: %w", err)
		}
		lines = append(lines, fmt.Sprintf("- %s: %s", title, desc))
	}
	if len(lines) == 0 {
		return "", nil
	}
	return "<wiki_concepts>\n" + strings.Join(lines, "\n") + "\n</wiki_concepts>", nil
}

func (s *ContextService) fetchGraph(ctx context.Context, instanceID uuid.UUID, scopeUserID string, topK int) (string, error) {
	rows, err := s.db.Query(ctx, `
		SELECT fe.name, r.relation_type, te.name
		FROM graph_relations r
		JOIN graph_entities fe ON fe.id = r.from_entity_id
		JOIN graph_entities te ON te.id = r.to_entity_id
		WHERE r.instance_id = $1
		 AND r.state IN ('active', 'weak')
		 AND (fe.user_scope IS NULL OR fe.user_scope = $2)
		 AND (te.user_scope IS NULL OR te.user_scope = $2)
		ORDER BY r.created_at DESC
		LIMIT $3
	`, instanceID, scopeUserID, topK)
	if err != nil {
		return "", fmt.Errorf("fetch graph: %w", err)
	}
	defer rows.Close()
	var lines []string
	for rows.Next() {
		var fromName, relType, toName string
		if err := rows.Scan(&fromName, &relType, &toName); err != nil {
			return "", fmt.Errorf("scan graph row: %w", err)
		}
		lines = append(lines, fmt.Sprintf("- %s -[%s]-> %s", fromName, relType, toName))
	}
	if len(lines) == 0 {
		return "", nil
	}
	return "<graph_relations>\n" + strings.Join(lines, "\n") + "\n</graph_relations>", nil
}

func (s *ContextService) fetchReflective(ctx context.Context, instanceID uuid.UUID, scopeUserID string, topK int) (string, error) {
	rows, err := s.db.Query(ctx, `
		SELECT reaction_state, content_preview
		FROM reflective_reactions
		WHERE instance_id = $1 AND scope_user_id = $2
		ORDER BY created_at DESC
		LIMIT $3
	`, instanceID, scopeUserID, topK)
	if err != nil {
		return "", fmt.Errorf("fetch reflective: %w", err)
	}
	defer rows.Close()
	var lines []string
	for rows.Next() {
		var state, preview string
		if err := rows.Scan(&state, &preview); err != nil {
			return "", fmt.Errorf("scan reflective row: %w", err)
		}
		if strings.TrimSpace(preview) != "" {
			lines = append(lines, fmt.Sprintf("- [%s] %s", state, preview))
		} else {
			lines = append(lines, fmt.Sprintf("- [%s]", state))
		}
	}
	if len(lines) == 0 {
		return "", nil
	}
	return "<reflective_signals>\n" + strings.Join(lines, "\n") + "\n</reflective_signals>", nil
}
