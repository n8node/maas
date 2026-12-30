package mcpconnect

import (
	"context"
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/n8node/maas/backend/internal/auth"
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
	ServiceOwnerID   uuid.UUID
	Name             string
	SelfEditing      bool
	SelfEditingLabel string
}

type Overview struct {
	MCPAvailable      bool   `json:"mcp_available"`
	PlanSlug          string `json:"plan_slug"`
	WorkspaceType     string `json:"workspace_type"`
	WorkspaceID       string `json:"workspace_id"`
	KeyRequiresHeader bool   `json:"key_requires_header"`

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

type Workspace struct {
	OwnerType      string
	OwnerID        uuid.UUID
	ActorID        uuid.UUID
	ServiceOwnerID uuid.UUID
	Role           string
}

type Access struct {
	KeyID          uuid.UUID
	UserID         uuid.UUID
	OrganizationID *uuid.UUID
	ActorID        uuid.UUID
	Permissions    []string
	Workspace      Workspace
	TargetType     string
	TargetID       uuid.UUID
	TargetName     string
	SelfEditing    bool
}

type Service struct {
	pool       *pgxpool.Pool
	apiKeySalt string
}

func NewService(pool *pgxpool.Pool, apiKeySalt ...string) *Service {
	secret := ""
	if len(apiKeySalt) > 0 {
		secret = apiKeySalt[0]
	}
	return &Service{pool: pool, apiKeySalt: secret}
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

func ToolsForAccess(targetType string, selfEditing bool, permissions []string, organizationKey bool) []Tool {
	tools := toolsForTarget(targetType, selfEditing)
	if !organizationKey && len(permissions) == 0 {
		return tools
	}
	allowed := make([]Tool, 0, len(tools))
	for _, tool := range tools {
		if KeyAllowsTool(permissions, targetType, tool.Name) {
			allowed = append(allowed, tool)
		}
	}
	return allowed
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

func keyPermissionsForPrefix(ctx context.Context, pool *pgxpool.Pool, keyPrefix string) []string {
	var permissions []string
	if strings.TrimSpace(keyPrefix) == "" {
		return nil
	}
	if err := pool.QueryRow(ctx, `SELECT permissions FROM api_keys WHERE key_prefix=$1`, keyPrefix).Scan(&permissions); err != nil {
		return nil
	}
	return permissions
}

func (s *Service) ValidateAPIKey(ctx context.Context, keyPrefix, fullKey string) (*Access, error) {
	keyPrefix = strings.TrimSpace(keyPrefix)
	fullKey = strings.TrimSpace(fullKey)
	if s.apiKeySalt == "" || len(fullKey) < 16 || !strings.HasPrefix(fullKey, keyPrefix) {
		return nil, ErrNoAPIKey
	}
	if keyPrefix == "" {
		return nil, ErrNoAPIKey
	}
	var keyID uuid.UUID
	var userID *uuid.UUID
	var organizationID *uuid.UUID
	var createdBy *uuid.UUID
	var permissions []string
	var keyHash string
	err := s.pool.QueryRow(ctx, `
		SELECT id, user_id, organization_id, created_by, permissions, key_hash
		FROM api_keys WHERE key_prefix=$1 AND (user_id IS NOT NULL OR organization_id IS NOT NULL)`, keyPrefix).Scan(&keyID, &userID, &organizationID, &createdBy, &permissions, &keyHash)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNoAPIKey
	}
	if err != nil {
		return nil, err
	}
	if userID != nil {
		var active bool
		if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE id=$1 AND status <> 'blocked')`, *userID).Scan(&active); err != nil || !active {
			return nil, ErrNoAPIKey
		}
	}
	wantHash := auth.HashAPIKey(s.apiKeySalt, fullKey)
	if subtle.ConstantTimeCompare([]byte(wantHash), []byte(keyHash)) != 1 {
		return nil, ErrNoAPIKey
	}
	access := &Access{KeyID: keyID, Permissions: permissions}
	if organizationID != nil {
		access.OrganizationID = organizationID
		access.Workspace.OwnerType = "organization"
		access.Workspace.OwnerID = *organizationID
		err = s.pool.QueryRow(ctx, `
			SELECT manager.user_id, COALESCE(owner.service_owner_id, o.created_by, manager.user_id)
			FROM organizations o
			JOIN LATERAL (
				SELECT om.user_id FROM organization_members om JOIN users u ON u.id=om.user_id AND u.status <> 'blocked'
				WHERE om.organization_id=o.id AND om.role IN ('owner','admin')
				ORDER BY CASE om.role WHEN 'owner' THEN 0 ELSE 1 END, om.created_at LIMIT 1
			) manager ON true
			LEFT JOIN LATERAL (
				SELECT service_owner_id FROM resource_ownership WHERE owner_type='organization' AND owner_organization_id=o.id ORDER BY created_at, resource_id LIMIT 1
			) owner ON true
			WHERE o.id=$1 AND o.status='active'
			  AND EXISTS (
				SELECT 1 FROM subscriptions s JOIN plans p ON p.id=s.plan_id
				WHERE s.owner_type='organization' AND s.owner_id=o.id AND s.status='active' AND p.slug IN ('pro','business')
			  )`, *organizationID).Scan(&access.ActorID, &access.UserID)
		access.Workspace.ActorID = access.ActorID
		access.Workspace.ServiceOwnerID = access.UserID
		access.Workspace.Role = "admin"
		if access.ActorID == uuid.Nil {
			return nil, ErrNoAPIKey
		}
	} else if userID != nil && (createdBy == nil || *createdBy == *userID) {
		var active bool
		if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM users WHERE id=$1 AND status <> 'blocked')`, *userID).Scan(&active); err != nil || !active {
			return nil, ErrNoAPIKey
		}
		access.UserID = *userID
		access.Workspace = Workspace{OwnerType: "user", OwnerID: *userID, ActorID: *userID, ServiceOwnerID: *userID, Role: "owner"}
	} else {
		return nil, ErrNoAPIKey
	}
	if err != nil {
		return nil, ErrNoAPIKey
	}
	return access, nil
}

func (s *Service) primaryKeyPrefix(ctx context.Context, userID uuid.UUID, organizationID *uuid.UUID, targetType string) (string, error) {
	var pfx string
	var err error
	readPermission := "memory:read"
	writePermission := "memory:write"
	if normalizeTargetType(targetType) == "agent" {
		readPermission, writePermission = "agents:read", "agents:write"
	}
	if organizationID != nil {
		err = s.pool.QueryRow(ctx, `
			SELECT key_prefix FROM api_keys WHERE organization_id = $1
			  AND (permissions @> ARRAY[$2]::text[] OR permissions @> ARRAY[$3]::text[] OR permissions @> ARRAY['*']::text[])
			ORDER BY (permissions @> ARRAY[$2]::text[]) DESC, COALESCE(last_used_at, created_at) DESC, created_at DESC LIMIT 1`, *organizationID, readPermission, writePermission).Scan(&pfx)
	} else {
		err = s.pool.QueryRow(ctx, `
			SELECT key_prefix FROM api_keys WHERE user_id = $1
			  AND (permissions @> ARRAY[$2]::text[] OR permissions @> ARRAY[$3]::text[] OR permissions @> ARRAY['*']::text[])
			ORDER BY (permissions @> ARRAY[$2]::text[]) DESC, COALESCE(last_used_at, created_at) DESC, created_at DESC LIMIT 1`, userID, readPermission, writePermission).Scan(&pfx)
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNoAPIKey
	}
	if err != nil {
		return "", err
	}
	return strings.TrimSpace(pfx), nil
}

func (s *Service) targetForWorkspace(ctx context.Context, workspace Workspace, targetType string, targetID uuid.UUID) (*TargetInfo, error) {
	targetType = normalizeTargetType(targetType)
	if targetType == "" {
		return nil, ErrTargetNotFound
	}
	var name string
	var cfgRaw []byte
	var err error
	if targetType == "instance" {
		if workspace.OwnerType == "organization" {
			err = s.pool.QueryRow(ctx, `
				SELECT mi.name FROM memory_instances mi
				JOIN resource_ownership ro ON ro.resource_type='memory_instance' AND ro.resource_id=mi.id
				WHERE mi.id=$1 AND mi.user_id=ro.service_owner_id AND ro.owner_type='organization' AND ro.owner_organization_id=$2`, targetID, workspace.OwnerID).Scan(&name)
		} else {
			err = s.pool.QueryRow(ctx, `
				SELECT mi.name FROM memory_instances mi
				JOIN resource_ownership ro ON ro.resource_type='memory_instance' AND ro.resource_id=mi.id
				WHERE mi.id=$1 AND ro.owner_type='user' AND ro.owner_user_id=$2`, targetID, workspace.OwnerID).Scan(&name)
		}
	} else if workspace.OwnerType == "organization" {
		err = s.pool.QueryRow(ctx, `
			SELECT a.name, a.config FROM agents a
			JOIN resource_ownership ro ON ro.resource_type='agent' AND ro.resource_id=a.id
			WHERE a.id=$1 AND a.user_id=ro.service_owner_id AND ro.owner_type='organization' AND ro.owner_organization_id=$2`, targetID, workspace.OwnerID).Scan(&name, &cfgRaw)
	} else {
		err = s.pool.QueryRow(ctx, `
			SELECT a.name, a.config FROM agents a
			JOIN resource_ownership ro ON ro.resource_type='agent' AND ro.resource_id=a.id
			WHERE a.id=$1 AND ro.owner_type='user' AND ro.owner_user_id=$2`, targetID, workspace.OwnerID).Scan(&name, &cfgRaw)
	}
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
		Type:             targetType,
		ID:               targetID,
		ServiceOwnerID:   workspace.ServiceOwnerID,
		Name:             name,
		SelfEditing:      se,
		SelfEditingLabel: label,
	}, nil
}

func (s *Service) Overview(ctx context.Context, workspace Workspace, targetType string, targetID uuid.UUID, baseURL string) (*Overview, error) {
	target, err := s.targetForWorkspace(ctx, workspace, targetType, targetID)
	if err != nil {
		return nil, err
	}

	planSlug, mcpAvailable := s.getPlanSlug(ctx, workspace.ServiceOwnerID)
	if workspace.OwnerType == "organization" {
		var slug string
		err = s.pool.QueryRow(ctx, `SELECT p.slug FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.owner_type='organization' AND s.owner_id=$1 AND s.status='active' ORDER BY s.created_at DESC LIMIT 1`, workspace.OwnerID).Scan(&slug)
		if errors.Is(err, pgx.ErrNoRows) {
			mcpAvailable = false
		} else if err != nil {
			return nil, err
		} else {
			planSlug = strings.ToLower(strings.TrimSpace(slug))
			mcpAvailable = planSlug == "pro" || planSlug == "business"
		}
	}

	var organizationID *uuid.UUID
	if workspace.OwnerType == "organization" {
		organizationID = &workspace.OwnerID
	}
	pfx, err := s.primaryKeyPrefix(ctx, workspace.ServiceOwnerID, organizationID, target.Type)
	if errors.Is(err, ErrNoAPIKey) {
		pfx = ""
	} else if err != nil {
		return nil, err
	}

	permissions := keyPermissionsForPrefix(ctx, s.pool, pfx)
	organizationKey := workspace.OwnerType == "organization"
	toolList := ToolsForAccess(target.Type, target.SelfEditing, permissions, organizationKey)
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
		MCPAvailable:      mcpAvailable,
		PlanSlug:          planSlug,
		WorkspaceType:     workspace.OwnerType,
		WorkspaceID:       workspace.OwnerID.String(),
		KeyRequiresHeader: true,
		TargetType:        target.Type,
		TargetID:          target.ID.String(),
		TargetName:        target.Name,
		SelfEditing:       target.SelfEditing,
		KeyPrefix:         pfx,
		HTTPURL:           httpURL,
		SSEURL:            sseURL,
		Reachable:         reachable,
		Tools:             toolList,
	}, nil
}

func (s *Service) ensureConnection(ctx context.Context, workspace Workspace, target *TargetInfo, clientName, transport, keyPrefix string) (uuid.UUID, error) {
	clientName = strings.TrimSpace(clientName)
	if clientName == "" {
		clientName = "Unknown client"
	}
	transport = normalizeTransport(transport)

	var existing uuid.UUID
	err := s.pool.QueryRow(ctx, `
		SELECT id
		FROM mcp_connections
		WHERE owner_type = $1 AND owner_id = $2
		  AND target_type = $3
		  AND target_id = $4
		  AND lower(client_name) = lower($5)
		  AND transport = $6
		  AND status = 'active'
		  AND revoked_at IS NULL
		ORDER BY updated_at DESC
		LIMIT 1`,
		workspace.OwnerType, workspace.OwnerID, target.Type, target.ID, clientName, transport,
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
			user_id, owner_type, owner_id, target_type, target_id, target_name, client_name, transport, key_prefix, status
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,'active')
		RETURNING id`,
		workspace.ServiceOwnerID, workspace.OwnerType, workspace.OwnerID, target.Type, target.ID, target.Name, clientName, transport, keyPrefix,
	).Scan(&id)
	if err != nil {
		return uuid.Nil, err
	}
	return id, nil
}

func (s *Service) appendCallLog(ctx context.Context, access *Access, connectionID *uuid.UUID, clientName, tool string, durationMS int, statusCode int, errText string) error {
	if access == nil {
		return nil
	}
	ownerType, ownerID := "user", access.UserID
	if access.OrganizationID != nil {
		ownerType, ownerID = "organization", *access.OrganizationID
	}
	userID := access.UserID
	if access.OrganizationID != nil && access.ActorID != uuid.Nil {
		userID = access.ActorID
	}
	_, err := s.pool.Exec(ctx, `
		INSERT INTO mcp_call_logs (
			user_id, owner_type, owner_id, connection_id, target_type, target_id, client_name, tool_name, duration_ms, status_code, error_message
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)`,
		userID, ownerType, ownerID, connectionID, access.TargetType, access.TargetID, strings.TrimSpace(clientName), strings.TrimSpace(tool), durationMS, statusCode, strings.TrimSpace(errText),
	)
	return err
}

func (s *Service) Test(ctx context.Context, workspace Workspace, in TestInput) (*TestResult, error) {
	start := time.Now()
	target, err := s.targetForWorkspace(ctx, workspace, in.TargetType, in.TargetID)
	if err != nil {
		return nil, err
	}
	var organizationID *uuid.UUID
	if workspace.OwnerType == "organization" {
		organizationID = &workspace.OwnerID
	}
	pfx, err := s.primaryKeyPrefix(ctx, workspace.ServiceOwnerID, organizationID, target.Type)
	if err != nil {
		return nil, err
	}
	connID, err := s.ensureConnection(ctx, workspace, target, in.ClientName, in.Transport, pfx)
	if err != nil {
		return nil, err
	}
	lat := int(time.Since(start).Milliseconds())
	if lat < 1 {
		lat = 1
	}
	permissions := keyPermissionsForPrefix(ctx, s.pool, pfx)
	access := &Access{UserID: workspace.ServiceOwnerID, ActorID: workspace.ActorID, Permissions: permissions, Workspace: workspace, TargetType: target.Type, TargetID: target.ID}
	if workspace.OwnerType == "organization" {
		access.OrganizationID = &workspace.OwnerID
	}
	_ = s.appendCallLog(ctx, access, &connID, in.ClientName, "memory_list_instances", lat, 200, "")
	toolsCount := len(ToolsForAccess(target.Type, target.SelfEditing, permissions, workspace.OwnerType == "organization"))
	return &TestResult{
		ConnectionID: connID.String(),
		Connected:    true,
		LatencyMS:    lat,
		ToolsCount:   toolsCount,
		StatusText:   fmt.Sprintf("Connected · %d tools available", toolsCount),
		CheckedAt:    time.Now().UTC().Format(time.RFC3339Nano),
	}, nil
}

func (s *Service) ListConnections(ctx context.Context, workspace Workspace, targetType string, targetID *uuid.UUID) ([]Connection, error) {
	whereType := normalizeTargetType(targetType)
	query := `
		SELECT
			c.id, c.client_name, c.transport, c.target_type, c.target_id, c.target_name, c.key_prefix, c.status, c.created_at, c.updated_at,
			MAX(l.created_at) AS last_call_at,
			COUNT(l.id) FILTER (WHERE l.created_at >= date_trunc('day', now())) AS calls_today,
			COUNT(l.id) AS calls_total
		FROM mcp_connections c
		LEFT JOIN mcp_call_logs l ON l.connection_id = c.id AND l.owner_type = c.owner_type AND l.owner_id = c.owner_id
		LEFT JOIN resource_ownership target_owner ON target_owner.resource_type = CASE c.target_type WHEN 'instance' THEN 'memory_instance' ELSE 'agent' END AND target_owner.resource_id = c.target_id AND target_owner.owner_type = c.owner_type AND COALESCE(target_owner.owner_user_id, target_owner.owner_organization_id) = c.owner_id
		WHERE c.owner_type = $1 AND c.owner_id = $2
		  AND target_owner.resource_id IS NOT NULL
		  AND EXISTS (
			SELECT 1 FROM api_keys k WHERE k.key_prefix = c.key_prefix
			  AND ((c.owner_type = 'user' AND k.user_id = c.owner_id) OR (c.owner_type = 'organization' AND k.organization_id = c.owner_id))
		  )
		  AND c.status = 'active'
		  AND c.revoked_at IS NULL`
	args := []any{workspace.OwnerType, workspace.OwnerID}
	if whereType != "" && targetID != nil {
		query += ` AND c.target_type = $3 AND c.target_id = $4`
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

func (s *Service) RevokeConnection(ctx context.Context, workspace Workspace, connectionID uuid.UUID) error {
	tag, err := s.pool.Exec(ctx, `
		UPDATE mcp_connections
		SET status = 'revoked', revoked_at = now(), updated_at = now()
		WHERE id = $1 AND owner_type = $2 AND owner_id = $3 AND revoked_at IS NULL`,
		connectionID, workspace.OwnerType, workspace.OwnerID,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrConnectionGone
	}
	return nil
}

func (s *Service) ListLogs(ctx context.Context, workspace Workspace, targetType string, targetID *uuid.UUID, tool string, limit int) ([]CallLog, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	whereType := normalizeTargetType(targetType)
	query := `
		SELECT
			l.id, l.created_at, l.tool_name, l.client_name, l.duration_ms, l.status_code, COALESCE(l.error_message, ''),
			l.target_type, l.target_id, COALESCE(l.connection_id::text, '')
		FROM mcp_call_logs l
		JOIN resource_ownership target_owner ON target_owner.resource_type = CASE l.target_type WHEN 'instance' THEN 'memory_instance' ELSE 'agent' END AND target_owner.resource_id = l.target_id AND target_owner.owner_type = l.owner_type AND COALESCE(target_owner.owner_user_id, target_owner.owner_organization_id) = l.owner_id
		WHERE l.owner_type = $1 AND l.owner_id = $2`
	args := []any{workspace.OwnerType, workspace.OwnerID}
	argIdx := 3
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

func (s *Service) ResolveAccessByPrefix(ctx context.Context, keyPrefix, fullKey string, targetID uuid.UUID) (*Access, error) {
	access, err := s.ValidateAPIKey(ctx, keyPrefix, fullKey)
	if err != nil {
		return nil, err
	}
	targetClass := "agents"
	target, err := s.targetForWorkspace(ctx, access.Workspace, "agent", targetID)
	if errors.Is(err, ErrTargetNotFound) {
		targetClass = "memory"
		target, err = s.targetForWorkspace(ctx, access.Workspace, "instance", targetID)
	}
	if err != nil {
		return nil, err
	}
	if access.OrganizationID != nil && !keyAllowsTargetPermission(access.Permissions, target.Type, targetClass) {
		return nil, ErrTargetNotFound
	}
	access.TargetType = target.Type
	access.TargetID = target.ID
	access.TargetName = target.Name
	access.SelfEditing = target.SelfEditing
	return access, nil
}

func keyAllowsTargetPermission(permissions []string, targetType string, resourceClass string) bool {
	if containsString(permissions, "*") {
		return true
	}
	return containsString(permissions, resourceClass+":read") || containsString(permissions, resourceClass+":write")
}

func KeyAllowsTool(permissions []string, targetType, tool string) bool {
	if containsString(permissions, "*") {
		return true
	}
	class := "memory"
	if targetType == "agent" {
		class = "agents"
	}
	readAllowed := containsString(permissions, class+":read")
	writeAllowed := containsString(permissions, class+":write")
	if tool == "tools/list" || tool == "sse/connect" {
		return readAllowed || writeAllowed
	}
	if tool == "memory_list_instances" {
		return containsString(permissions, "memory:read") || containsString(permissions, "agents:read")
	}
	write := tool == "memory_ingest" || tool == "core_memory_update" || tool == "core_memory_replace" || tool == "recall_memory_insert" || tool == "archival_memory_insert" || tool == "archival_memory_update" || tool == "archival_memory_delete"
	if write {
		return writeAllowed
	}
	return readAllowed
}

func containsString(items []string, value string) bool {
	for _, item := range items {
		if strings.TrimSpace(item) == value {
			return true
		}
	}
	return false
}

func (s *Service) OrganizationContainsUser(ctx context.Context, organizationID, userID uuid.UUID) bool {
	var exists bool
	err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM organization_members om JOIN organizations o ON o.id=om.organization_id AND o.status='active' WHERE om.organization_id=$1 AND om.user_id=$2)`, organizationID, userID).Scan(&exists)
	return err == nil && exists
}

func (s *Service) WorkspaceForUser(ctx context.Context, userID uuid.UUID, organizationID *uuid.UUID) (Workspace, error) {
	if organizationID == nil {
		return Workspace{OwnerType: "user", OwnerID: userID, ActorID: userID, ServiceOwnerID: userID, Role: "owner"}, nil
	}
	workspace := Workspace{OwnerType: "organization", OwnerID: *organizationID, ActorID: userID}
	err := s.pool.QueryRow(ctx, `
		SELECT om.role, COALESCE(owner.service_owner_id, o.created_by, om.user_id)
		FROM organizations o
		JOIN organization_members om ON om.organization_id=o.id AND om.user_id=$2
		LEFT JOIN LATERAL (
			SELECT ro.service_owner_id FROM resource_ownership ro
			WHERE ro.owner_type='organization' AND ro.owner_organization_id=o.id
			ORDER BY ro.created_at, ro.resource_id LIMIT 1
		) owner ON true
		WHERE o.id=$1 AND o.status='active'`, *organizationID, userID).Scan(&workspace.Role, &workspace.ServiceOwnerID)
	if errors.Is(err, pgx.ErrNoRows) {
		return Workspace{}, ErrTargetNotFound
	}
	return workspace, err
}

func (s *Service) ListResourcesForWorkspace(ctx context.Context, workspace Workspace, permissions []string) ([]map[string]any, error) {
	out := make([]map[string]any, 0, 16)
	if containsString(permissions, "*") || containsString(permissions, "memory:read") || containsString(permissions, "memory:write") {
		rows, err := s.pool.Query(ctx, `
			SELECT mi.id, mi.name, mi.memory_type
			FROM memory_instances mi JOIN resource_ownership ro ON ro.resource_type='memory_instance' AND ro.resource_id=mi.id
			WHERE ro.owner_type=$1 AND (($1='user' AND ro.owner_user_id=$2) OR ($1='organization' AND ro.owner_organization_id=$2)) AND mi.user_id=ro.service_owner_id AND mi.status != 'archived'
			ORDER BY mi.created_at DESC`, workspace.OwnerType, workspace.OwnerID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var id uuid.UUID
			var name, mt string
			if err := rows.Scan(&id, &name, &mt); err != nil {
				return nil, err
			}
			out = append(out, map[string]any{"id": id.String(), "name": name, "memory_type": mt, "kind": "instance"})
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	if containsString(permissions, "*") || containsString(permissions, "agents:read") || containsString(permissions, "agents:write") {
		rows, err := s.pool.Query(ctx, `
			SELECT a.id, a.name
			FROM agents a JOIN resource_ownership ro ON ro.resource_type='agent' AND ro.resource_id=a.id
			WHERE ro.owner_type=$1 AND (($1='user' AND ro.owner_user_id=$2) OR ($1='organization' AND ro.owner_organization_id=$2)) AND a.user_id=ro.service_owner_id
			ORDER BY a.created_at DESC`, workspace.OwnerType, workspace.OwnerID)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var id uuid.UUID
			var name string
			if err := rows.Scan(&id, &name); err != nil {
				return nil, err
			}
			out = append(out, map[string]any{"id": id.String(), "name": name, "kind": "agent"})
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}
	return out, nil
}

func (s *Service) ListResourcesForUser(ctx context.Context, userID uuid.UUID) ([]map[string]any, error) {
	return s.ListResourcesForWorkspace(ctx, Workspace{OwnerType: "user", OwnerID: userID}, []string{"*"})
}

func (s *Service) RecordMCPCall(ctx context.Context, access *Access, clientName, tool string, durationMS int, statusCode int, errText string) error {
	return s.appendCallLog(ctx, access, nil, clientName, tool, durationMS, statusCode, errText)
}
