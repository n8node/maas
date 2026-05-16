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
	ID          uuid.UUID       `json:"id"`
	UserID      uuid.UUID       `json:"user_id"`
	Name        string          `json:"name"`
	Description string          `json:"description"`
	Config      json.RawMessage `json:"config"`
	Status      string          `json:"status"`
	CreatedAt   time.Time       `json:"created_at"`
	UpdatedAt   time.Time       `json:"updated_at"`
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

func (s *Service) countAgents(ctx context.Context, userID uuid.UUID) (int, error) {
	var n int
	err := s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM agents WHERE user_id = $1`, userID).Scan(&n)
	return n, err
}

func (s *Service) canCreateAgent(ctx context.Context, userID uuid.UUID) error {
	if s.bill == nil {
		return nil
	}
	sum, err := s.bill.GetSummary(ctx, userID)
	if err != nil {
		return err
	}
	if sum.Plan == nil {
		return fmt.Errorf("no active plan")
	}
	maxA := sum.Plan.MaxAgents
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

func (s *Service) ownerAgent(ctx context.Context, agentID uuid.UUID, userID uuid.UUID) (*Agent, error) {
	var a Agent
	err := s.pool.QueryRow(ctx, `
		SELECT id, user_id, name, description, config, status, created_at, updated_at
		FROM agents WHERE id = $1 AND user_id = $2`,
		agentID, userID,
	).Scan(&a.ID, &a.UserID, &a.Name, &a.Description, &a.Config, &a.Status, &a.CreatedAt, &a.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &a, err
}

func (s *Service) ListAgents(ctx context.Context, userID uuid.UUID) ([]Agent, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, user_id, name, description, config, status, created_at, updated_at
		FROM agents WHERE user_id = $1 ORDER BY created_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Agent
	for rows.Next() {
		var a Agent
		if err := rows.Scan(&a.ID, &a.UserID, &a.Name, &a.Description, &a.Config, &a.Status, &a.CreatedAt, &a.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}

func (s *Service) Create(ctx context.Context, userID uuid.UUID, name string, description string, configJSON []byte) (uuid.UUID, error) {
	name = strings.TrimSpace(name)
	if name == "" {
		return uuid.Nil, fmt.Errorf("name required")
	}
	if s.bill != nil {
		_ = s.bill.EnsureWelcomeSubscription(ctx, userID)
		if err := s.canCreateAgent(ctx, userID); err != nil {
			return uuid.Nil, err
		}
	}
	if len(configJSON) == 0 {
		configJSON = DefaultAgentConfigJSON()
	}
	var id uuid.UUID
	err := s.pool.QueryRow(ctx, `
		INSERT INTO agents (user_id, name, description, config)
		VALUES ($1,$2,$3,$4::JSONB)
		RETURNING id`,
		userID, name, strings.TrimSpace(description), string(configJSON),
	).Scan(&id)
	return id, err
}

func (s *Service) Patch(ctx context.Context, agentID uuid.UUID, userID uuid.UUID, name *string, status *string, configPatch json.RawMessage) error {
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
	tag, err := s.pool.Exec(ctx, `
		UPDATE agent_layers al SET enabled = $4
		FROM agents a
		WHERE al.agent_id = a.id
		  AND al.agent_id = $1
		  AND al.instance_id = $3
		  AND a.user_id = $2`,
		agentID, userID, instanceID, enabled,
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
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var cnt int64
	err = tx.QueryRow(ctx, `SELECT COUNT(*) FROM agents WHERE id=$1 AND user_id=$2`, agentID, userID).Scan(&cnt)
	if err != nil {
		return err
	}
	if cnt == 0 {
		return ErrNotFound
	}
	_, err = tx.Exec(ctx, `UPDATE memory_instances SET agent_id = NULL WHERE agent_id = $1`, agentID)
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
	rows, err := s.pool.Query(ctx, `
		SELECT al.instance_id, m.memory_type, al.role, al.priority, al.enabled, m.name
		FROM agent_layers al
		JOIN memory_instances m ON m.id = al.instance_id AND m.user_id = $2
		WHERE al.agent_id = $1 ORDER BY al.priority ASC, al.created_at ASC`,
		agentID, userID)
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
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	if err := s.ownerAgentInTx(ctx, tx, agentID, userID); err != nil {
		return err
	}

	var memType string
	var instAgentID *uuid.UUID
	err = tx.QueryRow(ctx, `
		SELECT memory_type, agent_id FROM memory_instances WHERE id = $1 AND user_id = $2`,
		instanceID, userID).Scan(&memType, &instAgentID)
	if errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("instance not found")
	}
	if err != nil {
		return err
	}
	memType = strings.ToLower(strings.TrimSpace(memType))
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
	_, err = tx.Exec(ctx, `UPDATE memory_instances SET agent_id = NULL WHERE id = $1 AND user_id = $2 AND agent_id = $3`, instanceID, userID, agentID)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) ownerAgentInTx(ctx context.Context, tx pgx.Tx, agentID uuid.UUID, userID uuid.UUID) error {
	var dummy uuid.UUID
	err := tx.QueryRow(ctx, `
		SELECT id FROM agents WHERE id = $1 AND user_id = $2 FOR UPDATE`,
		agentID, userID).Scan(&dummy)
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
	rows, err := s.pool.Query(ctx, `
		SELECT al.agent_id, al.instance_id, m.memory_type, al.role, al.priority, al.enabled, m.name
		FROM agent_layers al
		JOIN memory_instances m ON m.id = al.instance_id AND m.user_id = $1
		WHERE al.agent_id = ANY($2::uuid[])
		ORDER BY al.agent_id, al.priority ASC, al.created_at ASC`,
		userID, agentIDs)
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
