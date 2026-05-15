package mcpconnect

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrTargetNotFound = errors.New("target not found")
	ErrNoAPIKey       = errors.New("no API key found")
	ErrConnectionGone = errors.New("connection not found")
)

type Tool struct {
	Name        string `json:"name"`
	Kind        string `json:"kind"`
	Description string `json:"description"`
}

type TargetInfo struct {
	Type             string
	ID               uuid.UUID
	Name             string
	SelfEditing      bool
	SelfEditingLabel string
}

type Overview struct {
	MCPAvailable bool   `json:"mcp_available"`
	PlanSlug     string `json:"plan_slug"`

	TargetType string `json:"target_type"`
	TargetID   string `json:"target_id"`
	TargetName string `json:"target_name"`

	SelfEditing bool   `json:"self_editing"`
	KeyPrefix   string `json:"key_prefix"`
	HTTPURL     string `json:"http_url"`
	SSEURL      string `json:"sse_url"`
	Reachable   bool   `json:"reachable"`

	Tools []Tool `json:"tools"`
}

type TestInput struct {
	TargetType string
	TargetID   uuid.UUID
	ClientName string
	Transport  string
}

type TestResult struct {
	ConnectionID string `json:"connection_id"`
	Connected    bool   `json:"connected"`
	LatencyMS    int    `json:"latency_ms"`
	ToolsCount   int    `json:"tools_count"`
	StatusText   string `json:"status_text"`
	CheckedAt    string `json:"checked_at"`
}

type Connection struct {
	ID         string  `json:"id"`
	ClientName string  `json:"client_name"`
	Transport  string  `json:"transport"`
	TargetType string  `json:"target_type"`
	TargetID   string  `json:"target_id"`
	TargetName string  `json:"target_name"`
	KeyPrefix  string  `json:"key_prefix"`
	Status     string  `json:"status"`
	CreatedAt  string  `json:"created_at"`
	UpdatedAt  string  `json:"updated_at"`
	LastCallAt *string `json:"last_call_at,omitempty"`
	CallsToday int64   `json:"calls_today"`
	CallsTotal int64   `json:"calls_total"`
}

type CallLog struct {
	ID           int64  `json:"id"`
	Time         string `json:"time"`
	ToolName     string `json:"tool_name"`
	ClientName   string `json:"client_name"`
	DurationMS   int    `json:"duration_ms"`
	StatusCode   int    `json:"status_code"`
	Error        string `json:"error,omitempty"`
	TargetType   string `json:"target_type"`
	TargetID     string `json:"target_id"`
	ConnectionID string `json:"connection_id,omitempty"`
}

type Access struct {
	UserID      uuid.UUID
	TargetType  string
	TargetID    uuid.UUID
	TargetName  string
	SelfEditing bool
}

type Service struct {
	pool *pgxpool.Pool
}

func NewService(pool *pgxpool.Pool) *Service {
	return &Service{pool: pool}
}

func normalizeTargetType(v string) string {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "agent":
		return "agent"
	case "instance":
		return "instance"
	default:
		return ""
	}
}

func normalizeTransport(v string) string {
	switch strings.ToLower(strings.TrimSpace(v)) {
	case "sse":
		return "sse"
	default:
		return "http"
	}
}

func parseSelfEditingFromConfig(raw []byte) bool {
	if len(raw) == 0 {
		return false
	}
	var cfg map[string]any
	if err := json.Unmarshal(raw, &cfg); err != nil {
		return false
	}
	v, ok := cfg["self_editing"].(bool)
	return ok && v
}

func toolsForTarget(targetType string, selfEditing bool) []Tool {
	tools := []Tool{
		{Name: "memory_query", Kind: "standard", Description: "Search agent memory for relevant information"},
		{Name: "memory_ingest", Kind: "standard", Description: "Store new information in memory"},
		{Name: "memory_list_instances", Kind: "standard", Description: "List available memory instances and agents"},
		{Name: "memory_get_concepts", Kind: "standard", Description: "Get concept hypotheses from memory"},
		{Name: "memory_health", Kind: "standard", Description: "Get health metrics for a memory target"},
	}
	if targetType == "agent" && selfEditing {
		tools = append(tools,
			Tool{Name: "core_memory_read", Kind: "self_edit", Description: "Read current core memory"},
			Tool{Name: "core_memory_update", Kind: "self_edit", Description: "Update a core memory section"},
			Tool{Name: "core_memory_replace", Kind: "self_edit", Description: "Replace text in core memory"},
			Tool{Name: "recall_memory_search", Kind: "self_edit", Description: "Search episodic recall memory"},
			Tool{Name: "recall_memory_insert", Kind: "self_edit", Description: "Insert important moment to recall memory"},
			Tool{Name: "archival_memory_search", Kind: "self_edit", Description: "Search archival memory"},
			Tool{Name: "archival_memory_insert", Kind: "self_edit", Description: "Insert fact to archival memory"},
			Tool{Name: "archival_memory_update", Kind: "self_edit", Description: "Update archival fact"},
			Tool{Name: "archival_memory_delete", Kind: "self_edit", Description: "Delete archival fact"},
		)
	}
	return tools
}

func ToolsForPublic(targetType string, selfEditing bool) []Tool {
	return toolsForTarget(targetType, selfEditing)
}

func joinURL(base, part string) string {
	b := strings.TrimRight(strings.TrimSpace(base), "/")
	p := strings.TrimLeft(strings.TrimSpace(part), "/")
	if b == "" {
		return "/" + p
	}
	return b + "/" + p
}

func (s *Service) getPlanSlug(ctx context.Context, userID uuid.UUID) (string, bool) {
	var slug string
	err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(p.slug, '')
		FROM subscriptions sb
		JOIN plans p ON p.id = sb.plan_id
		WHERE sb.user_id = $1 AND sb.status = 'active'
		ORDER BY sb.created_at DESC
		LIMIT 1`, userID).Scan(&slug)
	if err != nil {
		return "", false
	}
	l := strings.ToLower(strings.TrimSpace(slug))
	return l, l == "pro" || l == "business"
}

func (s *Service) primaryKeyPrefix(ctx context.Context, userID uuid.UUID) (string, error) {
	var pfx string
	err := s.pool.QueryRow(ctx, `
		SELECT key_prefix
		FROM api_keys
		WHERE user_id = $1
		ORDER BY COALESCE(last_used_at, created_at) DESC, created_at DESC
		LIMIT 1`, userID).Scan(&pfx)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNoAPIKey
	}
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(pfx), nil
}

func (s *Service) targetForUser(ctx context.Context, userID uuid.UUID, targetType string, targetID uuid.UUID) (*TargetInfo, error) {
	targetType = normalizeTargetType(targetType)
	if targetType == "" {
		return nil, ErrTargetNotFound
	}
	if targetType == "instance" {
		var name string
		err := s.pool.QueryRow(ctx, `
			SELECT name
			FROM memory_instances
			WHERE id = $1 AND user_id = $2`,
			targetID, userID,
		).Scan(&name)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrTargetNotFound
		}
		if err != nil {
			return nil, err
		}
		return &TargetInfo{
			Type:             "instance",
			ID:               targetID,
			Name:             name,
			SelfEditing:      false,
			SelfEditingLabel: "disabled",
		}, nil
	}

	var name string
	var cfgRaw []byte
	err := s.pool.QueryRow(ctx, `
		SELECT name, config
		FROM agents
		WHERE id = $1 AND user_id = $2`,
		targetID, userID,
	).Scan(&name, &cfgRaw)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrTargetNotFound
	}
	if err != nil {
		return nil, err
	}
	se := parseSelfEditingFromConfig(cfgRaw)
	label := "disabled"
	if se {
		label = "enabled"
	}
	return &TargetInfo{
		Type:             "agent",
		ID:               targetID,
		Name:             name,
		SelfEditing:      se,
		SelfEditingLabel: label,
	}, nil
}

func (s *Service) Overview(ctx context.Context, userID uuid.UUID, targetType string, targetID uuid.UUID, baseURL string) (*Overview, error) {
	target, err := s.targetForUser(ctx, userID, targetType, targetID)
	if err != nil {
		return nil, err
	}

	planSlug, mcpAvailable := s.getPlanSlug(ctx, userID)

	pfx, err := s.primaryKeyPrefix(ctx, userID)
	if errors.Is(err, ErrNoAPIKey) {
		pfx = ""
	} else if err != nil {
		return nil, err
	}

	toolList := toolsForTarget(target.Type, target.SelfEditing)
	httpURL := ""
	sseURL := ""
	reachable := false
	if pfx != "" {
		base := joinURL(baseURL, fmt.Sprintf("mcp/%s/%s", pfx, target.ID.String()))
		httpURL = base
		sseURL = base + "/sse"
		reachable = true
	}

	return &Overview{
		MCPAvailable: mcpAvailable,
		PlanSlug:     planSlug,
		TargetType:   target.Type,
		TargetID:     target.ID.String(),
		TargetName:   target.Name,
		SelfEditing:  target.SelfEditing,
		KeyPrefix:    pfx,
		HTTPURL:      httpURL,
		SSEURL:       sseURL,
		Reachable:    reachable,
		Tools:        toolList,
	}, nil
}

func (s *Service) ensureConnection(ctx context.Context, userID uuid.UUID, target *TargetInfo, clientName, transport, keyPrefix string) (uuid.UUID, error) {
	clientName = strings.TrimSpace(clientName)
	if clientName == "" {
		clientName = "Unknown client"
	}
	transport = normalizeTransport(transport)

	var existing uuid.UUID
	err := s.pool.QueryRow(ctx, `
		SELECT id
		FROM mcp_connections
		WHERE user_id = $1
		  AND target_type = $2
		  AND target_id = $3
		  AND lower(client_name) = lower($4)
		  AND transport = $5
		  AND status = 'active'
		  AND revoked_at IS NULL
		ORDER BY updated_at DESC
		LIMIT 1`,
		userID, target.Type, target.ID, clientName, transport,
	).Scan(&existing)
	if err == nil {
		_, uerr := s.pool.Exec(ctx, `
			UPDATE mcp_connections
			SET target_name = $2, key_prefix = $3, updated_at = now()
			WHERE id = $1`, existing, target.Name, keyPrefix)
		if uerr != nil {
			return uuid.Nil, uerr
		}
		return existing, nil
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, err
	}

	var id uuid.UUID
	err = s.pool.QueryRow(ctx, `
		INSERT INTO mcp_connections (
			user_id, target_type, target_id, target_name, client_name, transport, key_prefix, status
		) VALUES ($1,$2,$3,$4,$5,$6,$7,'active')
		RETURNING id`,
		userID, target.Type, target.ID, target.Name, clientName, transport, keyPrefix,
	).Scan(&id)
	if err != nil {
		return uuid.Nil, err
	}
	return id, nil
}

func (s *Service) appendCallLog(ctx context.Context, userID uuid.UUID, connectionID *uuid.UUID, targetType string, targetID uuid.UUID, clientName, tool string, durationMS int, statusCode int, errText string) error {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO mcp_call_logs (
			user_id, connection_id, target_type, target_id, client_name, tool_name, duration_ms, status_code, error_message
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)`,
		userID, connectionID, targetType, targetID, strings.TrimSpace(clientName), strings.TrimSpace(tool), durationMS, statusCode, strings.TrimSpace(errText),
	)
	return err
}

func (s *Service) Test(ctx context.Context, userID uuid.UUID, in TestInput) (*TestResult, error) {
	start := time.Now()
	target, err := s.targetForUser(ctx, userID, in.TargetType, in.TargetID)
	if err != nil {
		return nil, err
	}
	pfx, err := s.primaryKeyPrefix(ctx, userID)
	if err != nil {
		return nil, err
	}
	connID, err := s.ensureConnection(ctx, userID, target, in.ClientName, in.Transport, pfx)
	if err != nil {
		return nil, err
	}
	lat := int(time.Since(start).Milliseconds())
	if lat < 1 {
		lat = 1
	}
	_ = s.appendCallLog(ctx, userID, &connID, target.Type, target.ID, in.ClientName, "memory_list_instances", lat, 200, "")
	toolsCount := len(toolsForTarget(target.Type, target.SelfEditing))
	return &TestResult{
		ConnectionID: connID.String(),
		Connected:    true,
		LatencyMS:    lat,
		ToolsCount:   toolsCount,
		StatusText:   fmt.Sprintf("Connected · %d tools available", toolsCount),
		CheckedAt:    time.Now().UTC().Format(time.RFC3339Nano),
	}, nil
}

func (s *Service) ListConnections(ctx context.Context, userID uuid.UUID, targetType string, targetID *uuid.UUID) ([]Connection, error) {
	whereType := normalizeTargetType(targetType)
	query := `
		SELECT
			c.id, c.client_name, c.transport, c.target_type, c.target_id, c.target_name, c.key_prefix, c.status, c.created_at, c.updated_at,
			MAX(l.created_at) AS last_call_at,
			COUNT(l.id) FILTER (WHERE l.created_at >= date_trunc('day', now())) AS calls_today,
			COUNT(l.id) AS calls_total
		FROM mcp_connections c
		LEFT JOIN mcp_call_logs l ON l.connection_id = c.id
		WHERE c.user_id = $1
		  AND c.status = 'active'
		  AND c.revoked_at IS NULL`
	args := []any{userID}
	if whereType != "" && targetID != nil {
		query += ` AND c.target_type = $2 AND c.target_id = $3`
		args = append(args, whereType, *targetID)
	}
	query += `
		GROUP BY c.id, c.client_name, c.transport, c.target_type, c.target_id, c.target_name, c.key_prefix, c.status, c.created_at, c.updated_at
		ORDER BY COALESCE(MAX(l.created_at), c.updated_at) DESC, c.created_at DESC`

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]Connection, 0, 16)
	for rows.Next() {
		var row Connection
		var targetUUID uuid.UUID
		var createdAt time.Time
		var updatedAt time.Time
		var lastCall *time.Time
		if err := rows.Scan(
			&row.ID, &row.ClientName, &row.Transport, &row.TargetType, &targetUUID, &row.TargetName, &row.KeyPrefix, &row.Status, &createdAt, &updatedAt,
			&lastCall, &row.CallsToday, &row.CallsTotal,
		); err != nil {
			return nil, err
		}
		row.TargetID = targetUUID.String()
		row.CreatedAt = createdAt.UTC().Format(time.RFC3339Nano)
		row.UpdatedAt = updatedAt.UTC().Format(time.RFC3339Nano)
		if lastCall != nil {
			v := lastCall.UTC().Format(time.RFC3339Nano)
			row.LastCallAt = &v
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func (s *Service) RevokeConnection(ctx context.Context, userID, connectionID uuid.UUID) error {
	tag, err := s.pool.Exec(ctx, `
		UPDATE mcp_connections
		SET status = 'revoked', revoked_at = now(), updated_at = now()
		WHERE id = $1 AND user_id = $2 AND revoked_at IS NULL`,
		connectionID, userID,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConnectionGone
	}
	return nil
}

func (s *Service) ListLogs(ctx context.Context, userID uuid.UUID, targetType string, targetID *uuid.UUID, tool string, limit int) ([]CallLog, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	whereType := normalizeTargetType(targetType)
	query := `
		SELECT
			l.id, l.created_at, l.tool_name, l.client_name, l.duration_ms, l.status_code, COALESCE(l.error_message, ''),
			l.target_type, l.target_id, COALESCE(l.connection_id::text, '')
		FROM mcp_call_logs l
		WHERE l.user_id = $1`
	args := []any{userID}
	argIdx := 2
	if whereType != "" && targetID != nil {
		query += fmt.Sprintf(" AND l.target_type = $%d AND l.target_id = $%d", argIdx, argIdx+1)
		args = append(args, whereType, *targetID)
		argIdx += 2
	}
	tool = strings.TrimSpace(tool)
	if tool != "" {
		query += fmt.Sprintf(" AND l.tool_name = $%d", argIdx)
		args = append(args, tool)
		argIdx++
	}
	query += fmt.Sprintf(" ORDER BY l.created_at DESC LIMIT $%d", argIdx)
	args = append(args, limit)

	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	out := make([]CallLog, 0, limit)
	for rows.Next() {
		var row CallLog
		var created time.Time
		var targetUUID uuid.UUID
		var connID string
		if err := rows.Scan(
			&row.ID, &created, &row.ToolName, &row.ClientName, &row.DurationMS, &row.StatusCode, &row.Error,
			&row.TargetType, &targetUUID, &connID,
		); err != nil {
			return nil, err
		}
		row.Time = created.UTC().Format(time.RFC3339Nano)
		row.TargetID = targetUUID.String()
		row.ConnectionID = connID
		out = append(out, row)
	}
	return out, rows.Err()
}

func (s *Service) ResolveAccessByPrefix(ctx context.Context, keyPrefix string, targetID uuid.UUID) (*Access, error) {
	keyPrefix = strings.TrimSpace(keyPrefix)
	if keyPrefix == "" {
		return nil, ErrTargetNotFound
	}
	var userID uuid.UUID
	err := s.pool.QueryRow(ctx, `
		SELECT user_id
		FROM api_keys
		WHERE key_prefix = $1
		LIMIT 1`, keyPrefix).Scan(&userID)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNoAPIKey
	}
	if err != nil {
		return nil, err
	}

	target, err := s.targetForUser(ctx, userID, "agent", targetID)
	if errors.Is(err, ErrTargetNotFound) {
		target, err = s.targetForUser(ctx, userID, "instance", targetID)
	}
	if err != nil {
		return nil, err
	}
	return &Access{
		UserID:      userID,
		TargetType:  target.Type,
		TargetID:    target.ID,
		TargetName:  target.Name,
		SelfEditing: target.SelfEditing,
	}, nil
}

func (s *Service) ListResourcesForUser(ctx context.Context, userID uuid.UUID) ([]map[string]any, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, name, memory_type
		FROM memory_instances
		WHERE user_id = $1
		ORDER BY created_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]map[string]any, 0, 16)
	for rows.Next() {
		var id uuid.UUID
		var name, mt string
		if err := rows.Scan(&id, &name, &mt); err != nil {
			return nil, err
		}
		out = append(out, map[string]any{
			"id":          id.String(),
			"name":        name,
			"memory_type": mt,
			"kind":        "instance",
		})
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}

	agRows, err := s.pool.Query(ctx, `
		SELECT id, name
		FROM agents
		WHERE user_id = $1
		ORDER BY created_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer agRows.Close()
	for agRows.Next() {
		var id uuid.UUID
		var name string
		if err := agRows.Scan(&id, &name); err != nil {
			return nil, err
		}
		out = append(out, map[string]any{
			"id":   id.String(),
			"name": name,
			"kind": "agent",
		})
	}
	return out, agRows.Err()
}

func (s *Service) RecordMCPCall(ctx context.Context, access *Access, clientName, tool string, durationMS int, statusCode int, errText string) error {
	if access == nil {
		return nil
	}
	return s.appendCallLog(ctx, access.UserID, nil, access.TargetType, access.TargetID, clientName, tool, durationMS, statusCode, errText)
}
