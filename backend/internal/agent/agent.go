package agent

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

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/memory"
	"github.com/n8node/maas/backend/internal/models"
	"github.com/n8node/maas/backend/internal/resource"
)

var (
	ErrNotFound          = errors.New("agent not found")
	ErrDupLayerType      = errors.New("this memory type is already attached to the agent")
	ErrInstanceBusy      = errors.New("instance is already assigned to another agent")
	ErrLimitReached      = errors.New("agent limit reached for your plan")
	ErrBadTargetType     = errors.New("unsupported target_memory_type for ingest")
	ErrNoLayerMatch      = errors.New("no enabled layer matches target_memory_type")
	ErrScopeUserRequired = errors.New("user_id scope is required")
)

type Agent struct {
	ID          uuid.UUID          `json:"id"`
	UserID      uuid.UUID          `json:"user_id"`
	OwnerType   resource.OwnerType `json:"owner_type,omitempty"`
	OwnerID     uuid.UUID          `json:"owner_id,omitempty"`
	Name        string             `json:"name"`
	Description string             `json:"description"`
	Config      json.RawMessage    `json:"config"`
	Status      string             `json:"status"`
	CreatedAt   time.Time          `json:"created_at"`
	UpdatedAt   time.Time          `json:"updated_at"`
}

type LayerDetail struct {
	InstanceID uuid.UUID `json:"instance_id"`
	MemoryType string    `json:"memory_type"`
	Role       string    `json:"role"`
	Priority   int       `json:"priority"`
	Enabled    bool      `json:"enabled"`
	Name       string    `json:"name"`
}

type Service struct {
	pool *pgxpool.Pool
	mem  *memory.Service
	bill *billing.Service
}

func NewService(pool *pgxpool.Pool, mem *memory.Service, bill *billing.Service) *Service {
	return &Service{pool: pool, mem: mem, bill: bill}
}

func workspaceAgentOwner(ctx context.Context, userID uuid.UUID) (resource.OwnerType, uuid.UUID) {
	if scope, ok := resource.ScopeFromContext(ctx); ok {
		return scope.OwnerType, scope.OwnerID
	}
	return resource.OwnerUser, userID
}

func organizationActor(ctx context.Context) *uuid.UUID {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization && scope.ActorID != uuid.Nil {
		actor := scope.ActorID
		return &actor
	}
	return nil
}

func requireAgentManager(ctx context.Context) error {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization && scope.Role != "owner" && scope.Role != "admin" {
		return memory.ErrOrganizationPermissionDenied
	}
	return nil
}

func (s *Service) countAgents(ctx context.Context, userID uuid.UUID) (int, error) {
	var n int
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	err := s.pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM resource_ownership
		WHERE resource_type = 'agent' AND owner_type = $1
		  AND (($1 = 'user' AND owner_user_id = $2) OR ($1 = 'organization' AND owner_organization_id = $2))`, ownerType, ownerID).Scan(&n)
	return n, err
}

func (s *Service) canCreateAgent(ctx context.Context, userID uuid.UUID) error {
	if s.bill == nil {
		return nil
	}
	var plan *models.Plan
	var err error
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		if s.mem == nil {
			return fmt.Errorf("workspace plan is unavailable")
		}
		plan, err = s.mem.WorkspacePlan(ctx, userID)
	} else {
		var summary *billing.Summary
		summary, err = s.bill.GetSummary(ctx, userID)
		if err == nil {
			plan = summary.Plan
		}
	}
	if err != nil {
		return err
	}
	if plan == nil {
		return fmt.Errorf("no active plan")
	}
	maxA := plan.MaxAgents
	if maxA >= 100000 {
		return nil
	}
	n, err := s.countAgents(ctx, userID)
	if err != nil {
		return err
	}
	if n >= maxA {
		return ErrLimitReached
	}
	return nil
}

func (s *Service) WorkspacePlan(ctx context.Context, userID uuid.UUID) (*models.Plan, error) {
	if s.mem != nil {
		return s.mem.WorkspacePlan(ctx, userID)
	}
	if s.bill == nil {
		return nil, fmt.Errorf("billing is unavailable")
	}
	summary, err := s.bill.GetSummary(ctx, userID)
	if err != nil {
		return nil, err
	}
	return summary.Plan, nil
}

func (s *Service) WorkspaceAgentQueryCount(ctx context.Context, userID uuid.UUID) (int64, error) {
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	var count int64
	err := s.pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM agent_query_events
		WHERE owner_type = $1 AND owner_id = $2 AND created_at >= now() - interval '24 hours'`, ownerType, ownerID).Scan(&count)
	return count, err
}

func (s *Service) ownerAgent(ctx context.Context, agentID uuid.UUID, userID uuid.UUID) (*Agent, error) {
	var a Agent
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	err := s.pool.QueryRow(ctx, `
		SELECT a.id, a.user_id, ro.owner_type, COALESCE(ro.owner_user_id, ro.owner_organization_id),
		       a.name, a.description, a.config, a.status, a.created_at, a.updated_at
		FROM agents a
		JOIN resource_ownership ro ON ro.resource_type = 'agent' AND ro.resource_id = a.id
		WHERE a.id = $1 AND a.user_id = ro.service_owner_id AND ro.owner_type = $2
		  AND (($2 = 'user' AND ro.owner_user_id = $3)
		       OR ($2 = 'organization' AND ro.owner_organization_id = $4))`,
		agentID, ownerType, userID, ownerID,
	).Scan(&a.ID, &a.UserID, &a.OwnerType, &a.OwnerID, &a.Name, &a.Description, &a.Config, &a.Status, &a.CreatedAt, &a.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &a, err
}

func (s *Service) ListAgents(ctx context.Context, userID uuid.UUID) ([]Agent, error) {
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	rows, err := s.pool.Query(ctx, `
		SELECT a.id, a.user_id, ro.owner_type, COALESCE(ro.owner_user_id, ro.owner_organization_id),
		       a.name, a.description, a.config, a.status, a.created_at, a.updated_at
		FROM agents a
		JOIN resource_ownership ro ON ro.resource_type = 'agent' AND ro.resource_id = a.id
		WHERE a.user_id = ro.service_owner_id AND ro.owner_type = $1
		  AND (($1 = 'user' AND ro.owner_user_id = $2)
		       OR ($1 = 'organization' AND ro.owner_organization_id = $3))
		ORDER BY a.created_at DESC`, ownerType, userID, ownerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Agent
	for rows.Next() {
		var a Agent
		if err := rows.Scan(&a.ID, &a.UserID, &a.OwnerType, &a.OwnerID, &a.Name, &a.Description, &a.Config, &a.Status, &a.CreatedAt, &a.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Service) Create(ctx context.Context, userID uuid.UUID, name string, description string, configJSON []byte) (uuid.UUID, error) {
	if err := requireAgentManager(ctx); err != nil {
		return uuid.Nil, err
	}
	name = strings.TrimSpace(name)
	if name == "" {
		return uuid.Nil, fmt.Errorf("name required")
	}
	if s.bill != nil {
		if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
			if s.mem == nil {
				return uuid.Nil, fmt.Errorf("workspace plan is unavailable")
			}
			plan, planErr := s.mem.WorkspacePlan(ctx, userID)
			if planErr != nil {
				return uuid.Nil, planErr
			}
			if plan == nil {
				return uuid.Nil, fmt.Errorf("organization has no active plan")
			}
		} else {
			_ = s.bill.EnsureWelcomeSubscription(ctx, userID)
		}
		if err := s.canCreateAgent(ctx, userID); err != nil {
			return uuid.Nil, err
		}
	}
	if len(configJSON) == 0 {
		configJSON = DefaultAgentConfigJSON()
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer tx.Rollback(ctx)
	var id uuid.UUID
	if err := tx.QueryRow(ctx, `
		INSERT INTO agents (user_id, name, description, config)
		VALUES ($1,$2,$3,$4::JSONB)
		RETURNING id`, userID, name, strings.TrimSpace(description), string(configJSON)).Scan(&id); err != nil {
		return uuid.Nil, err
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	var ownerUserID, ownerOrganizationID any = userID, nil
	if ownerType == resource.OwnerOrganization {
		ownerUserID, ownerOrganizationID = nil, ownerID
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO resource_ownership (resource_type, resource_id, owner_type, owner_user_id, owner_organization_id, service_owner_id, created_by)
		VALUES ('agent', $1::uuid, $2::text, $3::uuid, $4::uuid, $5::uuid, COALESCE($6::uuid, $5::uuid))`,
		id, ownerType, ownerUserID, ownerOrganizationID, userID, organizationActor(ctx)); err != nil {
		return uuid.Nil, err
	}
	if ownerType == resource.OwnerOrganization {
		if _, err := tx.Exec(ctx, `UPDATE agents SET owner_type = 'organization', owner_organization_id = $2 WHERE id = $1`, id, ownerID); err != nil {
			return uuid.Nil, err
		}
	}
	return id, tx.Commit(ctx)
}

func (s *Service) Patch(ctx context.Context, agentID uuid.UUID, userID uuid.UUID, name *string, status *string, configPatch json.RawMessage) error {
	if err := requireAgentManager(ctx); err != nil {
		return err
	}
	if _, err := s.ownerAgent(ctx, agentID, userID); err != nil {
		return err
	}
	hasConfig := len(configPatch) > 0 && string(configPatch) != "null"
	if name == nil && status == nil && !hasConfig {
		return fmt.Errorf("nothing to patch")
	}
	if name != nil {
		n := strings.TrimSpace(*name)
		if n == "" {
			return fmt.Errorf("name required")
		}
		if _, err := s.pool.Exec(ctx, `UPDATE agents SET name=$3,updated_at=now() WHERE id=$1 AND user_id=$2`, agentID, userID, n); err != nil {
			return err
		}
	}
	if status != nil {
		st := strings.TrimSpace(*status)
		if st != "active" && st != "paused" {
			return fmt.Errorf("invalid status")
		}
		if _, err := s.pool.Exec(ctx, `UPDATE agents SET status=$3,updated_at=now() WHERE id=$1 AND user_id=$2`, agentID, userID, st); err != nil {
			return err
		}
	}
	if hasConfig {
		if _, err := s.pool.Exec(ctx, `
			UPDATE agents SET config = COALESCE(config, '{}'::jsonb) || $3::jsonb, updated_at = now()
			WHERE id = $1 AND user_id = $2`,
			agentID, userID, string(configPatch)); err != nil {
			return err
		}
	}
	return nil
}

// PatchLayer toggles layer participation in unified query/ingest.
func (s *Service) PatchLayer(ctx context.Context, agentID uuid.UUID, userID uuid.UUID, instanceID uuid.UUID, enabled bool) error {
	if err := requireAgentManager(ctx); err != nil {
		return err
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	tag, err := s.pool.Exec(ctx, `
		UPDATE agent_layers al SET enabled = $4
		FROM agents a
		JOIN resource_ownership ro ON ro.resource_type = 'agent' AND ro.resource_id = a.id
		WHERE al.agent_id = a.id
		  AND al.agent_id = $1
		  AND al.instance_id = $3
		  AND a.user_id = $2 AND ro.owner_type = $5
		  AND (($5 = 'user' AND ro.owner_user_id = $6) OR ($5 = 'organization' AND ro.owner_organization_id = $6))`,
		agentID, userID, instanceID, enabled, ownerType, ownerID,
	)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Service) Delete(ctx context.Context, agentID uuid.UUID, userID uuid.UUID) error {
	if err := requireAgentManager(ctx); err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	var cnt int64
	err = tx.QueryRow(ctx, `
		SELECT COUNT(*) FROM agents a
		JOIN resource_ownership ro ON ro.resource_type = 'agent' AND ro.resource_id = a.id
		WHERE a.id=$1 AND a.user_id=$2 AND ro.owner_type=$3
		  AND (($3 = 'user' AND ro.owner_user_id=$4) OR ($3 = 'organization' AND ro.owner_organization_id=$4))`,
		agentID, userID, ownerType, ownerID).Scan(&cnt)
	if err != nil {
		return err
	}
	if cnt == 0 {
		return ErrNotFound
	}
	_, err = tx.Exec(ctx, `
		UPDATE memory_instances mi SET agent_id = NULL
		FROM agent_layers al
		JOIN resource_ownership ro ON ro.resource_type = 'memory_instance' AND ro.resource_id = al.instance_id
		WHERE al.agent_id = $1 AND mi.id = al.instance_id AND mi.user_id = $2
		  AND ro.owner_type = $3
		  AND (($3 = 'user' AND ro.owner_user_id = $4) OR ($3 = 'organization' AND ro.owner_organization_id = $4))`,
		agentID, userID, ownerType, ownerID)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `DELETE FROM resource_ownership WHERE resource_type = 'agent' AND resource_id = $1`, agentID)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `DELETE FROM agents WHERE id=$1 AND user_id=$2`, agentID, userID)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) GetWithLayers(ctx context.Context, agentID uuid.UUID, userID uuid.UUID) (*Agent, []LayerDetail, error) {
	a, err := s.ownerAgent(ctx, agentID, userID)
	if err != nil {
		return nil, nil, err
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	rows, err := s.pool.Query(ctx, `
		SELECT al.instance_id, m.memory_type, al.role, al.priority, al.enabled, m.name
		FROM agent_layers al
		JOIN memory_instances m ON m.id = al.instance_id AND m.user_id = $2
		JOIN resource_ownership ro ON ro.resource_type = 'memory_instance' AND ro.resource_id = m.id
		WHERE al.agent_id = $1 AND ro.owner_type = $3
		  AND (($3 = 'user' AND ro.owner_user_id = $4) OR ($3 = 'organization' AND ro.owner_organization_id = $4))
		ORDER BY al.priority ASC, al.created_at ASC`, agentID, userID, ownerType, ownerID)
	if err != nil {
		return nil, nil, err
	}
	defer rows.Close()
	var layers []LayerDetail
	for rows.Next() {
		var d LayerDetail
		if err := rows.Scan(&d.InstanceID, &d.MemoryType, &d.Role, &d.Priority, &d.Enabled, &d.Name); err != nil {
			return nil, nil, err
		}
		layers = append(layers, d)
	}
	return a, layers, rows.Err()
}

func (s *Service) AddLayer(ctx context.Context, agentID uuid.UUID, userID uuid.UUID, instanceID uuid.UUID, role string, priority int) error {
	if err := requireAgentManager(ctx); err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if err := s.ownerAgentInTx(ctx, tx, agentID, userID); err != nil {
		return err
	}

	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	var memType string
	var instAgentID *uuid.UUID
	err = tx.QueryRow(ctx, `
		SELECT mi.memory_type, mi.agent_id
		FROM memory_instances mi
		JOIN resource_ownership ro ON ro.resource_type = 'memory_instance' AND ro.resource_id = mi.id
		WHERE mi.id = $1 AND mi.user_id = $2 AND ro.owner_type = $3
		  AND (($3 = 'user' AND ro.owner_user_id = $4) OR ($3 = 'organization' AND ro.owner_organization_id = $4))`,
		instanceID, userID, ownerType, ownerID).Scan(&memType, &instAgentID)
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("instance not found")
	}
	if err != nil {
		return err
	}
	memType = strings.ToLower(strings.TrimSpace(memType))
	if ownerType == resource.OwnerOrganization && s.mem != nil {
		plan, planErr := s.mem.WorkspacePlan(ctx, userID)
		if planErr != nil {
			return planErr
		}
		if len(plan.AllowedMemoryTypes) > 0 {
			allowed := false
			for _, allowedType := range plan.AllowedMemoryTypes {
				if strings.EqualFold(strings.TrimSpace(allowedType), memType) {
					allowed = true
					break
				}
			}
			if !allowed {
				return memory.ErrInvalidType
			}
		}
		if memType == "reflective" && !plan.ReflectiveEnabled {
			return memory.ErrInvalidType
		}
	}
	if instAgentID != nil && *instAgentID != agentID {
		return ErrInstanceBusy
	}
	var dup bool
	err = tx.QueryRow(ctx, `
		SELECT EXISTS (
		 SELECT 1 FROM agent_layers al
		 JOIN memory_instances m ON m.id = al.instance_id
		 WHERE al.agent_id = $1 AND lower(m.memory_type) = lower($2)
		)`, agentID, memType).Scan(&dup)
	if err != nil {
		return err
	}
	if dup {
		return ErrDupLayerType
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO agent_layers (agent_id, instance_id, role, priority)
		VALUES ($1,$2,$3,$4)
		ON CONFLICT (agent_id, instance_id) DO UPDATE SET role = EXCLUDED.role, priority = EXCLUDED.priority`,
		agentID, instanceID, strings.TrimSpace(role), priority)
	if err != nil {
		return err
	}

	_, err = tx.Exec(ctx, `UPDATE memory_instances SET agent_id = $2 WHERE id = $1 AND user_id = $3`, instanceID, agentID, userID)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) RemoveLayer(ctx context.Context, agentID uuid.UUID, userID uuid.UUID, instanceID uuid.UUID) error {
	if err := requireAgentManager(ctx); err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if err := s.ownerAgentInTx(ctx, tx, agentID, userID); err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `DELETE FROM agent_layers WHERE agent_id = $1 AND instance_id = $2`, agentID, instanceID)
	if err != nil {
		return err
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	_, err = tx.Exec(ctx, `
		UPDATE memory_instances mi SET agent_id = NULL
		FROM resource_ownership ro
		WHERE mi.id = $1 AND mi.user_id = $2 AND mi.agent_id = $3
		  AND ro.resource_type = 'memory_instance' AND ro.resource_id = mi.id AND ro.owner_type = $4
		  AND (($4 = 'user' AND ro.owner_user_id = $5) OR ($4 = 'organization' AND ro.owner_organization_id = $5))`,
		instanceID, userID, agentID, ownerType, ownerID)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) ownerAgentInTx(ctx context.Context, tx pgx.Tx, agentID uuid.UUID, userID uuid.UUID) error {
	var dummy uuid.UUID
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	err := tx.QueryRow(ctx, `
		SELECT a.id FROM agents a
		JOIN resource_ownership ro ON ro.resource_type = 'agent' AND ro.resource_id = a.id
		WHERE a.id = $1 AND a.user_id = $2 AND ro.owner_type = $3
		  AND (($3 = 'user' AND ro.owner_user_id = $4) OR ($3 = 'organization' AND ro.owner_organization_id = $4))
		FOR UPDATE OF a`, agentID, userID, ownerType, ownerID).Scan(&dummy)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	return err
}

type UnifiedIngestInput struct {
	TargetMemoryType string
	Text             string
	UserScope        *string
	SessionScope     *string
	SourceLabel      string
	Consent          *bool
	// Working-only
	SessionID    string
	Key          string
	WorkingValue json.RawMessage
}

func (s *Service) UnifiedIngest(ctx context.Context, agentID uuid.UUID, userID uuid.UUID, in UnifiedIngestInput) (*memory.IngestResult, uuid.UUID, error) {
	mt := strings.ToLower(strings.TrimSpace(in.TargetMemoryType))
	if mt == "" {
		return nil, uuid.Nil, ErrNoLayerMatch
	}
	_, layers, err := s.GetWithLayers(ctx, agentID, userID)
	if err != nil {
		return nil, uuid.Nil, err
	}

	var tgt *uuid.UUID
	for _, d := range layers {
		if !d.Enabled {
			continue
		}
		if strings.ToLower(strings.TrimSpace(d.MemoryType)) == mt {
			iid := d.InstanceID
			tgt = &iid
			break
		}
	}
	if tgt == nil {
		return nil, uuid.Nil, ErrNoLayerMatch
	}

	switch mt {
	case "working":
		if strings.TrimSpace(in.SessionID) == "" || strings.TrimSpace(in.Key) == "" {
			return nil, *tgt, fmt.Errorf("working ingest requires session_id and key JSON body")
		}
		win := memory.WorkingPutInput{Value: in.WorkingValue}
		if in.UserScope != nil {
			win.ScopeUserID = in.UserScope
		}
		if len(win.Value) == 0 {
			return nil, *tgt, fmt.Errorf("working value JSON required")
		}
		if err := s.mem.WorkingPutKey(ctx, userID, *tgt, strings.TrimSpace(in.SessionID), strings.TrimSpace(in.Key), win); err != nil {
			return nil, *tgt, err
		}
		return &memory.IngestResult{ChunksAdded: 1}, *tgt, nil
	case "rag", "wiki", "episodic", "graph", "reflective":
		res, err := s.mem.Ingest(ctx, userID, *tgt, memory.IngestInput{
			Text:         in.Text,
			UserScope:    in.UserScope,
			SessionScope: in.SessionScope,
			SourceLabel:  in.SourceLabel,
			Consent:      in.Consent,
		})
		return res, *tgt, err
	default:
		return nil, *tgt, ErrBadTargetType
	}
}

// LayersByAgentIDs returns layers for many agents in one query (dashboard list).
func (s *Service) LayersByAgentIDs(ctx context.Context, userID uuid.UUID, agentIDs []uuid.UUID) (map[uuid.UUID][]LayerDetail, error) {
	out := make(map[uuid.UUID][]LayerDetail)
	if len(agentIDs) == 0 {
		return out, nil
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	rows, err := s.pool.Query(ctx, `
		SELECT al.agent_id, al.instance_id, m.memory_type, al.role, al.priority, al.enabled, m.name
		FROM agent_layers al
		JOIN memory_instances m ON m.id = al.instance_id AND m.user_id = $1
		JOIN resource_ownership ro ON ro.resource_type = 'memory_instance' AND ro.resource_id = m.id
		JOIN resource_ownership agent_owner ON agent_owner.resource_type = 'agent' AND agent_owner.resource_id = al.agent_id
		WHERE al.agent_id = ANY($2::uuid[]) AND ro.owner_type = $3
		  AND (($3 = 'user' AND ro.owner_user_id = $4) OR ($3 = 'organization' AND ro.owner_organization_id = $4))
		  AND agent_owner.owner_type = $3
		  AND (($3 = 'user' AND agent_owner.owner_user_id = $4) OR ($3 = 'organization' AND agent_owner.owner_organization_id = $4))
		ORDER BY al.agent_id, al.priority ASC, al.created_at ASC`,
		userID, agentIDs, ownerType, ownerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	for rows.Next() {
		var aid uuid.UUID
		var d LayerDetail
		if err := rows.Scan(&aid, &d.InstanceID, &d.MemoryType, &d.Role, &d.Priority, &d.Enabled, &d.Name); err != nil {
			return nil, err
		}
		out[aid] = append(out[aid], d)
	}
	return out, rows.Err()
}
