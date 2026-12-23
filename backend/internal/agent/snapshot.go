package agent

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/resource"
)

var (
	ErrSnapshotNotFound = errors.New("snapshot not found")
	ErrSnapshotStale    = errors.New("snapshot is stale")
)

// Snapshot represents a cached context snapshot
type Snapshot struct {
	ID               uuid.UUID       `json:"id"`
	AgentID          uuid.UUID       `json:"agent_id"`
	UserID           uuid.UUID       `json:"user_id"`
	ScopeUserID      string          `json:"scope_user_id,omitempty"`
	ScopeSessionID   string          `json:"scope_session_id,omitempty"`
	CombinedContext  string          `json:"combined_context"`
	TotalTokens      int             `json:"total_tokens"`
	MaxContextTokens int             `json:"max_context_tokens"`
	Truncated        bool            `json:"truncated"`
	LayersUsed       []string        `json:"layers_used"`
	LayersSkipped    []string        `json:"layers_skipped"`
	LayerDetails     json.RawMessage `json:"layer_details"`
	CreatedAt        time.Time       `json:"created_at"`
	UpdatedAt        time.Time       `json:"updated_at"`
	IsStale          bool            `json:"is_stale"`
	StaleReason      string          `json:"stale_reason,omitempty"`
	Version          int             `json:"version"`
}

// SnapshotFreshness проверка свежести снимка
type SnapshotFreshness struct {
	IsFresh       bool      `json:"is_fresh"`
	LastUpdated   time.Time `json:"last_updated"`
	AgeSeconds    int       `json:"age_seconds"`
	MaxAgeSeconds int       `json:"max_age_seconds"`
}

// SnapshotService работа со снимками контекста
type SnapshotService struct {
	pool     *pgxpool.Pool
	agentSvc *Service
}

// NewSnapshotService создаёт новый сервис снимков
func NewSnapshotService(pool *pgxpool.Pool, agentSvc *Service) *SnapshotService {
	return &SnapshotService{pool: pool, agentSvc: agentSvc}
}

// GetOrCreateSnapshot получает существующий снимок или создаёт новый
func (s *SnapshotService) GetOrCreateSnapshot(ctx context.Context, agentID, userID uuid.UUID, scopeUserID, scopeSessionID *string, maxAge time.Duration) (*Snapshot, error) {
	if _, err := s.agentSvc.ownerAgent(ctx, agentID, userID); err != nil {
		return nil, err
	}
	// Пытаемся получить существующий свежий снимок
	snapshot, err := s.GetSnapshot(ctx, agentID, scopeUserID, scopeSessionID)
	if err != nil && !errors.Is(err, ErrSnapshotNotFound) {
		return nil, err
	}

	// Если снимок есть и он свежий - возвращаем
	if snapshot != nil && !snapshot.IsStale {
		age := time.Since(snapshot.UpdatedAt)
		if age <= maxAge {
			return snapshot, nil
		}
		// Снимок старше maxAge - считаем устаревшим
		snapshot.IsStale = true
		snapshot.StaleReason = fmt.Sprintf("Snapshot age %v exceeds max %v", age, maxAge)
	}

	// Создаём новый снимок
	return s.CreateSnapshot(ctx, agentID, userID, scopeUserID, scopeSessionID)
}

// GetSnapshot получает снимок по agent_id и scope
func (s *SnapshotService) GetSnapshot(ctx context.Context, agentID uuid.UUID, scopeUserID, scopeSessionID *string) (*Snapshot, error) {
	userID := agentServiceOwnerID(ctx)
	if _, err := s.agentSvc.ownerAgent(ctx, agentID, userID); err != nil {
		return nil, err
	}
	var su, ss sql.NullString
	if scopeUserID != nil {
		su.String = *scopeUserID
		su.Valid = true
	}
	if scopeSessionID != nil {
		ss.String = *scopeSessionID
		ss.Valid = true
	}

	var sn Snapshot
	var layerDetails []byte

	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	err := s.pool.QueryRow(ctx, `
		SELECT id, agent_id, user_id, scope_user_id, scope_session_id,
		       combined_context, total_tokens, max_context_tokens, truncated,
		       layers_used, layers_skipped, layer_details,
		       created_at, updated_at, is_stale, stale_reason, version
		FROM agent_context_snapshots
		WHERE agent_id = $1 
		  AND (scope_user_id IS NOT DISTINCT FROM $2)
		  AND (scope_session_id IS NOT DISTINCT FROM $3)
		  AND owner_type = $4 AND owner_id = $5`,
		agentID, su, ss, ownerType, ownerID,
	).Scan(
		&sn.ID, &sn.AgentID, &sn.UserID, &sn.ScopeUserID, &sn.ScopeSessionID,
		&sn.CombinedContext, &sn.TotalTokens, &sn.MaxContextTokens, &sn.Truncated,
		&sn.LayersUsed, &sn.LayersSkipped, &layerDetails,
		&sn.CreatedAt, &sn.UpdatedAt, &sn.IsStale, &sn.StaleReason, &sn.Version,
	)

	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrSnapshotNotFound
	}
	if err != nil {
		return nil, err
	}

	sn.LayerDetails = layerDetails
	return &sn, nil
}

// CreateSnapshot создаёт новый снимок контекста
func (s *SnapshotService) CreateSnapshot(ctx context.Context, agentID, userID uuid.UUID, scopeUserID, scopeSessionID *string) (*Snapshot, error) {
	if _, err := s.agentSvc.ownerAgent(ctx, agentID, userID); err != nil {
		return nil, err
	}
	// Получаем актуальный контекст через агент-сервис
	ctxResult, err := s.agentSvc.GetContext(ctx, agentID, userID, scopeUserID, scopeSessionID)
	if err != nil {
		return nil, fmt.Errorf("failed to get context: %w", err)
	}

	// Сериализуем детали слоёв
	layerDetails, err := json.Marshal(ctxResult.Layers)
	if err != nil {
		return nil, err
	}

	var su, ss sql.NullString
	if scopeUserID != nil {
		su.String = *scopeUserID
		su.Valid = true
	}
	if scopeSessionID != nil {
		ss.String = *scopeSessionID
		ss.Valid = true
	}

	// Проверяем существование снимка для обновления или создания
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	var existingID uuid.UUID
	err = s.pool.QueryRow(ctx, `
		SELECT id FROM agent_context_snapshots
		WHERE agent_id = $1 
		  AND (scope_user_id IS NOT DISTINCT FROM $2)
		  AND (scope_session_id IS NOT DISTINCT FROM $3)
		  AND owner_type = $4 AND owner_id = $5`,
		agentID, su, ss, ownerType, ownerID,
	).Scan(&existingID)

	now := time.Now()

	if err == nil {
		// Обновляем существующий снимок, сохраняя историю
		return s.updateSnapshot(ctx, existingID, ctxResult, layerDetails, now)
	}

	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}

	// Создаём новый снимок
	var id uuid.UUID
	err = s.pool.QueryRow(ctx, `
		INSERT INTO agent_context_snapshots (
			agent_id, user_id, scope_user_id, scope_session_id, owner_type, owner_id,
			combined_context, total_tokens, max_context_tokens, truncated,
			layers_used, layers_skipped, layer_details,
			created_at, updated_at, is_stale, version
		) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $14, false, 1)
		RETURNING id`,
		agentID, userID, su, ss, ownerType, ownerID,
		ctxResult.CombinedContext, ctxResult.TotalTokens, ctxResult.MaxContextTokens, ctxResult.Truncated,
		ctxResult.LayersUsed, ctxResult.LayersSkipped, layerDetails,
		time.Now(),
	).Scan(&id)

	if err != nil {
		return nil, err
	}

	return s.GetSnapshot(ctx, agentID, scopeUserID, scopeSessionID)
}

// updateSnapshot обновляет существующий снимок и сохраняет историю
func (s *SnapshotService) updateSnapshot(ctx context.Context, id uuid.UUID, ctxResult *ContextResult, layerDetails []byte, now time.Time) (*Snapshot, error) {
	// Начинаем транзакцию
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	ownerType, ownerID := workspaceAgentOwner(ctx, agentServiceOwnerID(ctx))

	// Сохраняем текущую версию в историю
	_, err = tx.Exec(ctx, `
		INSERT INTO agent_context_snapshot_history (
			snapshot_id, version, combined_context, total_tokens, 
			layers_used, created_at, rollback_reason
		)
		SELECT id, version, combined_context, total_tokens, 
		       layers_used, updated_at, 'auto-update before new version'
		FROM agent_context_snapshots
		WHERE id = $1 AND owner_type = $2 AND owner_id = $3`,
		id, ownerType, ownerID,
	)
	if err != nil {
		return nil, err
	}

	// Обновляем снимок
	_, err = tx.Exec(ctx, `
		UPDATE agent_context_snapshots SET
			combined_context = $2,
			total_tokens = $3,
			max_context_tokens = $4,
			truncated = $5,
			layers_used = $6,
			layers_skipped = $7,
			layer_details = $8,
			updated_at = $9,
			is_stale = false,
			stale_reason = NULL,
			version = version + 1
		WHERE id = $1
		  AND owner_type = $10 AND owner_id = $11`,
		id,
		ctxResult.CombinedContext, ctxResult.TotalTokens, ctxResult.MaxContextTokens, ctxResult.Truncated,
		ctxResult.LayersUsed, ctxResult.LayersSkipped, layerDetails,
		now,
		ownerType, ownerID,
	)
	if err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	// Получаем обновлённый снимок
	var agentID uuid.UUID
	err = s.pool.QueryRow(ctx, `SELECT agent_id FROM agent_context_snapshots WHERE id = $1`, id).Scan(&agentID)
	if err != nil {
		return nil, err
	}

	// Получаем scope для возврата
	var sn Snapshot
	err = s.pool.QueryRow(ctx, `
		SELECT scope_user_id, scope_session_id 
		FROM agent_context_snapshots 
		WHERE id = $1`, id).Scan(&sn.ScopeUserID, &sn.ScopeSessionID)
	if err != nil {
		return nil, err
	}

	var su, ss *string
	if sn.ScopeUserID != "" {
		su = &sn.ScopeUserID
	}
	if sn.ScopeSessionID != "" {
		ss = &sn.ScopeSessionID
	}

	return s.GetSnapshot(ctx, agentID, su, ss)
}

// MarkStale помечает снимок как устаревший (вызывается при новых данных)
func (s *SnapshotService) MarkStale(ctx context.Context, agentID uuid.UUID, scopeUserID, scopeSessionID *string, reason string) error {
	var su, ss sql.NullString
	if scopeUserID != nil {
		su.String = *scopeUserID
		su.Valid = true
	}
	if scopeSessionID != nil {
		ss.String = *scopeSessionID
		ss.Valid = true
	}

	_, err := s.pool.Exec(ctx, `
		UPDATE agent_context_snapshots 
		SET is_stale = true, stale_reason = $4, updated_at = now()
		WHERE agent_id = $1 
		  AND (scope_user_id IS NOT DISTINCT FROM $2)
		  AND (scope_session_id IS NOT DISTINCT FROM $3)
		  AND owner_type = $5 AND owner_id = $6`,
		agentID, su, ss, reason, func() resource.OwnerType {
			owner, _ := workspaceAgentOwner(ctx, agentServiceOwnerID(ctx))
			return owner
		}(), func() uuid.UUID { _, owner := workspaceAgentOwner(ctx, agentServiceOwnerID(ctx)); return owner }(),
	)
	return err
}

// MarkStaleByAgent помечает все снимки агента как устаревшие
func (s *SnapshotService) MarkStaleByAgent(ctx context.Context, agentID uuid.UUID, reason string) error {
	ownerType, ownerID := workspaceAgentOwner(ctx, agentServiceOwnerID(ctx))
	_, err := s.pool.Exec(ctx, `
		UPDATE agent_context_snapshots 
		SET is_stale = true, stale_reason = $2, updated_at = now()
		WHERE agent_id = $1 AND owner_type = $3 AND owner_id = $4`,
		agentID, reason, ownerType, ownerID,
	)
	return err
}

// RollbackSnapshot откатывает снимок к предыдущей версии
func (s *SnapshotService) RollbackSnapshot(ctx context.Context, snapshotID uuid.UUID, targetVersion int) (*Snapshot, error) {
	if err := requireAgentManager(ctx); err != nil {
		return nil, err
	}
	principalID := agentServiceOwnerID(ctx)
	ownerType, ownerID := workspaceAgentOwner(ctx, principalID)
	if ownerID == uuid.Nil {
		return nil, ErrSnapshotNotFound
	}
	var owned bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM agent_context_snapshots WHERE id=$1 AND owner_type=$2 AND owner_id=$3)`, snapshotID, ownerType, ownerID).Scan(&owned); err != nil {
		return nil, err
	}
	if !owned {
		return nil, ErrSnapshotNotFound
	}
	// Получаем историческую версию
	var history struct {
		CombinedContext string
		TotalTokens     int
		LayersUsed      []string
	}

	err := s.pool.QueryRow(ctx, `
		SELECT h.combined_context, h.total_tokens, h.layers_used
		FROM agent_context_snapshot_history h
		JOIN agent_context_snapshots s ON s.id = h.snapshot_id
		JOIN agents a ON a.id = s.agent_id
		JOIN resource_ownership ro ON ro.resource_type = 'agent' AND ro.resource_id = a.id
		WHERE h.snapshot_id = $1 AND h.version = $2
		  AND s.owner_type = $3 AND s.owner_id = $4
		  AND ro.owner_type = $3
		  AND (($3 = 'user' AND ro.owner_user_id = $4) OR ($3 = 'organization' AND ro.owner_organization_id = $4))`,
		snapshotID, targetVersion, ownerType, ownerID,
	).Scan(&history.CombinedContext, &history.TotalTokens, &history.LayersUsed)

	if errors.Is(err, pgx.ErrNoRows) {
		return nil, fmt.Errorf("version %d not found in history", targetVersion)
	}
	if err != nil {
		return nil, err
	}

	// Обновляем текущий снимок данными из истории
	tag, err := s.pool.Exec(ctx, `
		UPDATE agent_context_snapshots SET
			combined_context = $2,
			total_tokens = $3,
			layers_used = $4,
			updated_at = now(),
			is_stale = false,
			stale_reason = NULL
		WHERE id = $1 AND owner_type = $5 AND owner_id = $6`,
		snapshotID, history.CombinedContext, history.TotalTokens, history.LayersUsed, ownerType, ownerID,
	)
	if err != nil {
		return nil, err
	}
	if tag.RowsAffected() == 0 {
		return nil, ErrSnapshotNotFound
	}

	// Получаем обновлённый снимок
	var agentID uuid.UUID
	var su, ss string
	err = s.pool.QueryRow(ctx, `
		SELECT agent_id, scope_user_id, scope_session_id
		FROM agent_context_snapshots
		WHERE id = $1 AND owner_type = $2 AND owner_id = $3`, snapshotID, ownerType, ownerID).Scan(&agentID, &su, &ss)
	if err != nil {
		return nil, err
	}

	var suPtr, ssPtr *string
	if su != "" {
		suPtr = &su
	}
	if ss != "" {
		ssPtr = &ss
	}

	return s.GetSnapshot(ctx, agentID, suPtr, ssPtr)
}

// ListSnapshots возвращает все снимки агента
func (s *SnapshotService) ListSnapshots(ctx context.Context, agentID uuid.UUID, ownerUserID uuid.UUID) ([]Snapshot, error) {
	if _, err := s.agentSvc.ownerAgent(ctx, agentID, ownerUserID); err != nil {
		return nil, err
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, ownerUserID)
	rows, err := s.pool.Query(ctx, `
		SELECT s.id, s.agent_id, s.user_id, s.scope_user_id, s.scope_session_id,
		       s.combined_context, s.total_tokens, s.max_context_tokens, s.truncated,
		       s.layers_used, s.layers_skipped, s.layer_details,
		       s.created_at, s.updated_at, s.is_stale, s.stale_reason, s.version
		FROM agent_context_snapshots s
		JOIN agents a ON a.id = s.agent_id
		WHERE s.agent_id = $1 AND s.owner_type = $2 AND s.owner_id = $3
		ORDER BY s.updated_at DESC`,
		agentID,
		ownerType,
		ownerID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []Snapshot
	for rows.Next() {
		var sn Snapshot
		var layerDetails []byte

		err := rows.Scan(
			&sn.ID, &sn.AgentID, &sn.UserID, &sn.ScopeUserID, &sn.ScopeSessionID,
			&sn.CombinedContext, &sn.TotalTokens, &sn.MaxContextTokens, &sn.Truncated,
			&sn.LayersUsed, &sn.LayersSkipped, &layerDetails,
			&sn.CreatedAt, &sn.UpdatedAt, &sn.IsStale, &sn.StaleReason, &sn.Version,
		)
		if err != nil {
			continue
		}
		sn.LayerDetails = layerDetails
		out = append(out, sn)
	}

	return out, rows.Err()
}

// GetSnapshotHistory возвращает историю версий снимка
func (s *SnapshotService) GetSnapshotHistory(ctx context.Context, snapshotID uuid.UUID) ([]map[string]any, error) {
	if !s.snapshotOwnedByContext(ctx, snapshotID) {
		return nil, ErrSnapshotNotFound
	}
	rows, err := s.pool.Query(ctx, `
		SELECT version, combined_context, total_tokens, layers_used, 
		       created_at, rollback_reason
		FROM agent_context_snapshot_history
		WHERE snapshot_id = $1
		ORDER BY version DESC`,
		snapshotID,
	)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var out []map[string]any
	for rows.Next() {
		var v int
		var content string
		var tokens int
		var layers []string
		var created time.Time
		var reason sql.NullString

		err := rows.Scan(&v, &content, &tokens, &layers, &created, &reason)
		if err != nil {
			continue
		}

		m := map[string]any{
			"version":    v,
			"tokens":     tokens,
			"layers":     len(layers),
			"created_at": created,
			"preview":    content[:min(200, len(content))],
		}
		if reason.Valid {
			m["rollback_reason"] = reason.String
		}
		out = append(out, m)
	}

	return out, rows.Err()
}

// CheckFreshness проверяет свежесть снимка
func (s *SnapshotService) CheckFreshness(ctx context.Context, snapshotID uuid.UUID, maxAge time.Duration) (*SnapshotFreshness, error) {
	if !s.snapshotOwnedByContext(ctx, snapshotID) {
		return nil, ErrSnapshotNotFound
	}
	var updatedAt time.Time
	err := s.pool.QueryRow(ctx, `
		SELECT s.updated_at
		FROM agent_context_snapshots s
		JOIN agents a ON a.id = s.agent_id
		JOIN resource_ownership ro ON ro.resource_type = 'agent' AND ro.resource_id = a.id
		WHERE s.id = $1 AND s.owner_type = ro.owner_type
		  AND s.owner_id = COALESCE(ro.owner_user_id, ro.owner_organization_id)
		  AND a.user_id = ro.service_owner_id`,
		snapshotID,
	).Scan(&updatedAt)

	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrSnapshotNotFound
	}
	if err != nil {
		return nil, err
	}

	age := time.Since(updatedAt)

	return &SnapshotFreshness{
		IsFresh:       age <= maxAge,
		LastUpdated:   updatedAt,
		AgeSeconds:    int(age.Seconds()),
		MaxAgeSeconds: int(maxAge.Seconds()),
	}, nil
}

func (s *SnapshotService) snapshotOwnedByContext(ctx context.Context, snapshotID uuid.UUID) bool {
	userID := agentServiceOwnerID(ctx)
	if userID == uuid.Nil {
		return false
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	var owned bool
	err := s.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM agent_context_snapshots s
			JOIN agents a ON a.id = s.agent_id
			JOIN resource_ownership ro ON ro.resource_type = 'agent' AND ro.resource_id = a.id
			WHERE s.id = $1 AND s.owner_type = $2 AND s.owner_id = $3
			  AND ro.owner_type = $2
			  AND (($2 = 'user' AND ro.owner_user_id = $3) OR ($2 = 'organization' AND ro.owner_organization_id = $3))
		)`, snapshotID, ownerType, ownerID).Scan(&owned)
	return err == nil && owned
}

func agentServiceOwnerID(ctx context.Context) uuid.UUID {
	if scope, ok := resource.ScopeFromContext(ctx); ok {
		if scope.OwnerType == resource.OwnerOrganization && scope.ServiceOwnerID != uuid.Nil {
			return scope.ServiceOwnerID
		}
		if scope.OwnerType == resource.OwnerUser && scope.OwnerID != uuid.Nil {
			return scope.OwnerID
		}
	}
	if principal, ok := auth.PrincipalFromContext(ctx); ok {
		return principal.UserID
	}
	return uuid.Nil
}

func min(a, b int) int {
	if a < b {
		return a
	}
	return b
}
