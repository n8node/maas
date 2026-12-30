package memory

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"sync"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/models"
	"github.com/n8node/maas/backend/internal/objectstore"
	"github.com/n8node/maas/backend/internal/openrouter"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/resource"
	"github.com/n8node/maas/backend/internal/usersecrets"
)

var (
	ErrNotFound                       = errors.New("instance not found")
	ErrLimitReached                   = errors.New("instance limit reached for your plan")
	ErrInvalidType                    = errors.New("memory type not allowed on your plan")
	ErrEmptyContent                   = errors.New("content must not be empty")
	ErrEmptyQuery                     = errors.New("query must not be empty")
	ErrEmbeddingsDisabled             = errors.New("file ingestion requires embeddings and LLM API configuration on the server")
	ErrGardenerNotAllowed             = errors.New("gardener is not enabled on your plan")
	ErrObjectStorageUnavailable       = errors.New("object storage is not configured for this deployment")
	ErrOrganizationBillingUnavailable = billing.ErrOrganizationBillingUnavailable
	ErrOrganizationPermissionDenied   = errors.New("organization owner or admin permission is required")
)

func ensureOrganizationBillingAvailable(ctx context.Context) error {
	// Workspace billing is enforced by the shared billing service at the exact
	// debit/storage operation. Do not block organization resources here.
	return nil
}

func logOrganizationInstanceActivity(ctx context.Context, tx pgx.Tx, scope resource.Scope, instanceID uuid.UUID, action string) error {
	if scope.OwnerType != resource.OwnerOrganization {
		return nil
	}
	_, err := tx.Exec(ctx, `
		INSERT INTO resource_activity_log (resource_type, resource_id, owner_type, owner_id, actor_user_id, action, details)
		VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
		resource.MemoryInstanceType, instanceID, string(scope.OwnerType), scope.OwnerID, scope.ActorID,
		action, mustResourceJSON(map[string]any{"role": scope.Role}))
	return err
}

func mustResourceJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return `{}`
	}
	return string(b)
}

type Service struct {
	pool        *pgxpool.Pool
	bill        *billing.Service
	embed       *openrouter.EmbeddingClient
	chat        *openrouter.ChatClient
	llmUserRepo *repository.UserLLMSettingsRepo
	llmCipher   *usersecrets.Cipher
	// Optional; from config. Empty means fall back to chat client model in helpers.
	gardenerTriageModel   string
	gardenerRefactorModel string
	obj                   *objectstore.Client
	events                EventPublisher
	platformLLMRepo       *repository.PlatformLLMSettingsRepo
	llmProviderRepo       *repository.LLMProviderRegistryRepo
	platformMu            sync.Mutex
	platformCached        *platformLLMResolved
}

type EventPublisher interface {
	PublishEvent(ctx context.Context, userID uuid.UUID, event string, payload map[string]any, instanceID *uuid.UUID, agentID *uuid.UUID) error
}

type WorkspaceEventPublisher interface {
	PublishWorkspaceEvent(ctx context.Context, owner resource.Scope, actorID uuid.UUID, event string, payload map[string]any, instanceID *uuid.UUID, agentID *uuid.UUID) error
}

type EventPublishInput struct {
	UserID     uuid.UUID
	Event      string
	Payload    map[string]any
	InstanceID *uuid.UUID
	AgentID    *uuid.UUID
}

func (s *Service) publishEvent(ctx context.Context, in EventPublishInput) {
	if s.events == nil {
		return
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		if publisher, supported := s.events.(WorkspaceEventPublisher); supported {
			_ = publisher.PublishWorkspaceEvent(ctx, scope, scope.ActorID, in.Event, in.Payload, in.InstanceID, in.AgentID)
		}
		return
	}
	_ = s.events.PublishEvent(ctx, in.UserID, in.Event, in.Payload, in.InstanceID, in.AgentID)
}

func NewService(pool *pgxpool.Pool, bill *billing.Service, opts ...ServiceOption) *Service {
	s := &Service{pool: pool, bill: bill}
	for _, o := range opts {
		o(s)
	}
	return s
}

func estimateTokens(s string) int64 {
	n := utf8.RuneCountInString(s)
	if n == 0 {
		return 1
	}
	t := int64(n / 4)
	if t < 1 {
		t = 1
	}
	return t
}

func decodeConfig(raw []byte) map[string]any {
	if len(raw) == 0 || string(raw) == "null" {
		return map[string]any{}
	}
	var m map[string]any
	if err := json.Unmarshal(raw, &m); err != nil || m == nil {
		return map[string]any{}
	}
	return m
}

func (s *Service) countActiveInstances(ctx context.Context, userID uuid.UUID) (int, error) {
	var n int
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		err := s.pool.QueryRow(ctx, `
			SELECT COUNT(*)
			FROM resource_ownership ro JOIN memory_instances mi ON mi.id = ro.resource_id
			WHERE ro.resource_type = $1 AND ro.owner_type = 'organization' AND ro.owner_organization_id = $2 AND mi.user_id = ro.service_owner_id AND mi.status = 'active'`,
			resource.MemoryInstanceType, scope.OwnerID).Scan(&n)
		return n, err
	}
	err := s.pool.QueryRow(ctx, `SELECT COUNT(*) FROM memory_instances WHERE user_id = $1 AND status = 'active'`, userID).Scan(&n)
	return n, err
}

func (s *Service) planAllowsMemoryType(ctx context.Context, userID uuid.UUID, want string) (bool, error) {
	plan, err := s.workspacePlan(ctx, userID)
	if err != nil {
		return false, err
	}
	if plan == nil {
		return false, fmt.Errorf("no active plan")
	}
	want = strings.ToLower(strings.TrimSpace(want))
	if len(plan.AllowedMemoryTypes) == 0 {
		return true, nil
	}
	for _, t := range plan.AllowedMemoryTypes {
		if strings.EqualFold(strings.TrimSpace(t), want) {
			if want == "reflective" && !plan.ReflectiveEnabled {
				return false, nil
			}
			return true, nil
		}
	}
	return false, nil
}

func (s *Service) workspacePlan(ctx context.Context, userID uuid.UUID) (*models.Plan, error) {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		var plan models.Plan
		err := s.pool.QueryRow(ctx, `
			SELECT p.id, p.name, p.slug, p.price_monthly_rub, p.price_yearly_rub, p.max_instances, p.max_agents,
			       p.api_requests_per_day, p.monthly_tokens, p.max_storage_mb, p.allowed_memory_types,
			       p.gardener_enabled, p.reflective_enabled, p.bi_temporal_enabled,
			       p.custom_models, p.priority_workers, p.personal_proxy_enabled, p.support_level, p.organizations_enabled, p.max_organizations, p.max_members_per_organization,
			       p.is_public, p.is_archived, p.sort_order, p.created_at, p.updated_at
			FROM organizations o
			JOIN subscriptions s ON s.owner_type = 'organization' AND s.owner_id = o.id AND s.status = 'active'
			JOIN plans p ON p.id = s.plan_id
			WHERE o.id = $1 AND o.status = 'active'
			LIMIT 1`, scope.OwnerID).Scan(
			&plan.ID, &plan.Name, &plan.Slug, &plan.PriceMonthlyUSD, &plan.PriceYearlyUSD, &plan.MaxInstances, &plan.MaxAgents,
			&plan.APIRequestsPerDay, &plan.MonthlyTokens, &plan.MaxStorageMB, &plan.AllowedMemoryTypes,
			&plan.GardenerEnabled, &plan.ReflectiveEnabled, &plan.BiTemporalEnabled,
			&plan.CustomModels, &plan.PriorityWorkers, &plan.PersonalProxyEnabled, &plan.SupportLevel, &plan.OrganizationsEnabled, &plan.MaxOrganizations, &plan.MaxMembersPerOrganization,
			&plan.IsPublic, &plan.IsArchived, &plan.SortOrder, &plan.CreatedAt, &plan.UpdatedAt,
		)
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, billing.ErrOrganizationBillingUnavailable
		}
		if err != nil {
			return nil, err
		}
		return &plan, nil
	}
	sum, err := s.bill.GetSummary(ctx, userID)
	if err != nil {
		return nil, err
	}
	if sum.Plan == nil {
		return nil, fmt.Errorf("no active plan")
	}
	return sum.Plan, nil
}

func (s *Service) canCreateInstance(ctx context.Context, userID uuid.UUID) error {
	plan, err := s.workspacePlan(ctx, userID)
	if err != nil {
		return err
	}
	n, err := s.countActiveInstances(ctx, userID)
	if err != nil {
		return err
	}
	maxI := plan.MaxInstances
	if maxI >= 100000 {
		return nil
	}
	if n >= maxI {
		return ErrLimitReached
	}
	return nil
}

// WorkspacePlan returns only plan entitlements for the current workspace owner;
// it intentionally never returns or exposes the owner's token balance.
func (s *Service) WorkspacePlan(ctx context.Context, userID uuid.UUID) (*models.Plan, error) {
	return s.workspacePlan(ctx, userID)
}

func (s *Service) WorkspaceBillingSummary(ctx context.Context, userID uuid.UUID) (*billing.Summary, error) {
	scope, ok := resource.ScopeFromContext(ctx)
	if !ok || scope.OwnerType != resource.OwnerOrganization {
		return s.bill.GetSummary(ctx, userID)
	}
	return s.bill.GetOwnerSummary(ctx, billing.Owner{Type: resource.OwnerOrganization, ID: scope.OwnerID, ActorID: scope.ActorID})
}

// AuthorizeOrganizationInstance validates the caller's role and ensures the
// target instance belongs to the active organization workspace.
func (s *Service) AuthorizeOrganizationInstance(ctx context.Context, userID, instanceID uuid.UUID, requireManager bool) error {
	scope, ok := resource.ScopeFromContext(ctx)
	if !ok || scope.OwnerType != resource.OwnerOrganization {
		return ErrNotFound
	}
	if requireManager && scope.Role != "owner" && scope.Role != "admin" {
		return ErrOrganizationPermissionDenied
	}
	_, err := s.Get(ctx, userID, instanceID)
	return err
}

func (s *Service) List(ctx context.Context, userID uuid.UUID) ([]models.MemoryInstance, error) {
	query := `
		SELECT mi.id, mi.user_id, mi.name, mi.memory_type, mi.status, mi.config, mi.created_at, mi.updated_at
		FROM memory_instances mi
		JOIN resource_ownership ro ON ro.resource_type = $2 AND ro.resource_id = mi.id
		WHERE ro.owner_type = 'user' AND ro.owner_user_id = $1 AND mi.status != 'archived'
		ORDER BY mi.created_at DESC`
	args := []any{userID, resource.MemoryInstanceType}
	if scope, ok := resource.ScopeFromContext(ctx); ok {
		args[0] = scope.OwnerID
		if scope.OwnerType == resource.OwnerOrganization {
			query = `
				SELECT mi.id, mi.user_id, mi.name, mi.memory_type, mi.status, mi.config, mi.created_at, mi.updated_at
				FROM memory_instances mi
				JOIN resource_ownership ro ON ro.resource_type = $2 AND ro.resource_id = mi.id
				WHERE ro.owner_type = 'organization' AND ro.owner_organization_id = $1 AND mi.user_id = ro.service_owner_id AND mi.status != 'archived'
				ORDER BY mi.created_at DESC`
		}
	}
	rows, err := s.pool.Query(ctx, query, args...)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.MemoryInstance
	for rows.Next() {
		var m models.MemoryInstance
		var raw []byte
		if err := rows.Scan(&m.ID, &m.UserID, &m.Name, &m.MemoryType, &m.Status, &raw, &m.CreatedAt, &m.UpdatedAt); err != nil {
			return nil, err
		}
		m.Config = decodeConfig(raw)
		out = append(out, m)
	}
	return out, rows.Err()
}

func (s *Service) CreateOrganization(ctx context.Context, actorID uuid.UUID, in CreateInput) (uuid.UUID, error) {
	scope, ok := resource.ScopeFromContext(ctx)
	if !ok || scope.OwnerType != resource.OwnerOrganization || scope.Role != "owner" && scope.Role != "admin" {
		return uuid.Nil, ErrOrganizationPermissionDenied
	}
	plan, err := s.workspacePlan(ctx, scope.ServiceOwnerID)
	if err != nil {
		return uuid.Nil, err
	}
	if len(plan.AllowedMemoryTypes) > 0 && !containsMemoryType(plan.AllowedMemoryTypes, in.MemoryType) || strings.EqualFold(in.MemoryType, "reflective") && !plan.ReflectiveEnabled {
		return uuid.Nil, ErrInvalidType
	}
	if err := s.canCreateInstance(ctx, scope.ServiceOwnerID); err != nil {
		return uuid.Nil, err
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return uuid.Nil, fmt.Errorf("name required")
	}
	cfg, err := normalizeInstanceConfigByType(strings.ToLower(strings.TrimSpace(in.MemoryType)), in.Config)
	if err != nil {
		return uuid.Nil, err
	}
	if cfg == nil {
		cfg = map[string]any{}
	}
	config, err := json.Marshal(cfg)
	if err != nil {
		return uuid.Nil, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer tx.Rollback(ctx)
	var id uuid.UUID
	if err := tx.QueryRow(ctx, `
		INSERT INTO memory_instances (user_id, name, memory_type, status, config)
		VALUES ($1, $2, $3, 'active', $4) RETURNING id`,
		scope.ServiceOwnerID, name, strings.ToLower(strings.TrimSpace(in.MemoryType)), config).Scan(&id); err != nil {
		return uuid.Nil, err
	}
	if _, err := tx.Exec(ctx, `
		INSERT INTO resource_ownership (resource_type, resource_id, owner_type, owner_organization_id, service_owner_id, created_by, updated_by)
		VALUES ($1, $2, 'organization', $3, $4, $5, $5)`,
		resource.MemoryInstanceType, id, scope.OwnerID, scope.ServiceOwnerID, actorID); err != nil {
		return uuid.Nil, err
	}
	if err := logOrganizationInstanceActivity(ctx, tx, scope, id, "memory.instance.created"); err != nil {
		return uuid.Nil, err
	}
	return id, tx.Commit(ctx)
}

func containsMemoryType(allowed []string, want string) bool {
	for _, item := range allowed {
		if strings.EqualFold(strings.TrimSpace(item), strings.TrimSpace(want)) {
			return true
		}
	}
	return false
}

type CreateInput struct {
	Name       string
	MemoryType string
	Config     map[string]any
}

func (s *Service) Create(ctx context.Context, userID uuid.UUID, in CreateInput) (uuid.UUID, error) {
	scope, scoped := resource.ScopeFromContext(ctx)
	if scoped && scope.OwnerType == resource.OwnerOrganization {
		return s.CreateOrganization(ctx, scope.ActorID, in)
	}
	mt := strings.ToLower(strings.TrimSpace(in.MemoryType))
	var allowed bool
	var err error
	switch mt {
	case "rag":
		allowed, err = s.planAllowsMemoryType(ctx, userID, "rag")
	case "wiki":
		allowed, err = s.planAllowsMemoryType(ctx, userID, "wiki")
	case "episodic":
		allowed, err = s.planAllowsMemoryType(ctx, userID, "episodic")
	case "working":
		allowed, err = s.planAllowsMemoryType(ctx, userID, "working")
	case "graph":
		allowed, err = s.planAllowsMemoryType(ctx, userID, "graph")
	case "reflective":
		allowed, err = s.planAllowsMemoryType(ctx, userID, "reflective")
	default:
		return uuid.Nil, ErrInvalidType
	}
	if err != nil {
		return uuid.Nil, err
	}
	if !allowed {
		return uuid.Nil, ErrInvalidType
	}
	if err := s.canCreateInstance(ctx, userID); err != nil {
		return uuid.Nil, err
	}
	name := strings.TrimSpace(in.Name)
	if name == "" {
		return uuid.Nil, fmt.Errorf("name required")
	}
	cfg := in.Config
	if cfg == nil {
		cfg = map[string]any{}
	}
	cfg, err = normalizeInstanceConfigByType(mt, cfg)
	if err != nil {
		return uuid.Nil, err
	}
	cfgBytes, err := json.Marshal(cfg)
	if err != nil {
		return uuid.Nil, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer tx.Rollback(ctx)
	var id uuid.UUID
	legacyOwnerID := userID
	ownerType, ownerUserID, ownerOrganizationID, actorID := "user", any(userID), any(nil), userID
	if scoped && scope.OwnerType == resource.OwnerOrganization {
		legacyOwnerID = scope.ServiceOwnerID
		ownerType, ownerUserID, ownerOrganizationID, actorID = "organization", nil, scope.OwnerID, scope.ActorID
	}
	err = tx.QueryRow(ctx, `
		INSERT INTO memory_instances (user_id, name, memory_type, status, config)
		VALUES ($1, $2, $3, 'active', $4) RETURNING id`,
		userID, name, mt, cfgBytes).Scan(&id)
	if err != nil {
		return uuid.Nil, err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO resource_ownership (resource_type, resource_id, owner_type, owner_user_id, owner_organization_id, service_owner_id, created_by, updated_by)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $7)`,
		resource.MemoryInstanceType, id, ownerType, ownerUserID, ownerOrganizationID, legacyOwnerID, actorID)
	if err != nil {
		return uuid.Nil, err
	}
	if err := logOrganizationInstanceActivity(ctx, tx, scope, id, "memory.instance.created"); err != nil {
		return uuid.Nil, err
	}
	return id, tx.Commit(ctx)
}

func (s *Service) Get(ctx context.Context, userID, id uuid.UUID) (*models.MemoryInstance, error) {
	var m models.MemoryInstance
	var raw []byte
	query := `
		SELECT mi.id, mi.user_id, mi.name, mi.memory_type, mi.status, mi.config, mi.created_at, mi.updated_at
		FROM memory_instances mi JOIN resource_ownership ro ON ro.resource_type = $3 AND ro.resource_id = mi.id
		WHERE mi.id = $1 AND ro.owner_type = 'user' AND ro.owner_user_id = $2`
	args := []any{id, userID, resource.MemoryInstanceType}
	if scope, ok := resource.ScopeFromContext(ctx); ok {
		args[1] = scope.OwnerID
		if scope.OwnerType == resource.OwnerOrganization {
			query = `
				SELECT mi.id, mi.user_id, mi.name, mi.memory_type, mi.status, mi.config, mi.created_at, mi.updated_at
				FROM memory_instances mi JOIN resource_ownership ro ON ro.resource_type = $3 AND ro.resource_id = mi.id
				WHERE mi.id = $1 AND mi.user_id = ro.service_owner_id AND ro.owner_type = 'organization' AND ro.owner_organization_id = $2`
		}
	}
	err := s.pool.QueryRow(ctx, query, args...).Scan(&m.ID, &m.UserID, &m.Name, &m.MemoryType, &m.Status, &raw, &m.CreatedAt, &m.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	m.Config = decodeConfig(raw)
	return &m, nil
}

type PatchInput struct {
	Name   *string
	Status *string
	Config map[string]any
}

func (s *Service) Patch(ctx context.Context, userID, id uuid.UUID, in PatchInput) error {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization && scope.Role != "owner" && scope.Role != "admin" {
		return ErrOrganizationPermissionDenied
	}
	m, err := s.Get(ctx, userID, id)
	if err != nil {
		return err
	}
	name := m.Name
	if in.Name != nil {
		name = strings.TrimSpace(*in.Name)
		if name == "" {
			return fmt.Errorf("name required")
		}
	}
	status := m.Status
	if in.Status != nil {
		st := strings.TrimSpace(*in.Status)
		if st != "active" && st != "paused" && st != "archived" {
			return fmt.Errorf("invalid status")
		}
		status = st
	}
	cfg := m.Config
	if in.Config != nil {
		cfg = in.Config
	}
	if cfg == nil {
		cfg = map[string]any{}
	}
	cfg, err = normalizeInstanceConfigByType(strings.ToLower(strings.TrimSpace(m.MemoryType)), cfg)
	if err != nil {
		return err
	}
	cfgBytes, err := json.Marshal(cfg)
	if err != nil {
		return err
	}
	scope, scoped := resource.ScopeFromContext(ctx)
	if scoped && scope.OwnerType == resource.OwnerOrganization {
		userID = m.UserID
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	ct, err := tx.Exec(ctx, `
		UPDATE memory_instances SET name = $3, status = $4, config = $5, updated_at = now()
		WHERE id = $1 AND user_id = $2`,
		id, userID, name, status, cfgBytes)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return ErrNotFound
	}
	if scoped && scope.OwnerType == resource.OwnerOrganization {
		ownershipTag, err := tx.Exec(ctx, `UPDATE resource_ownership SET updated_by = $3, updated_at = now() WHERE resource_type = $1 AND resource_id = $2 AND owner_type = 'organization' AND owner_organization_id = $4`, resource.MemoryInstanceType, id, scope.ActorID, scope.OwnerID)
		if err != nil {
			return err
		}
		if ownershipTag.RowsAffected() != 1 {
			return ErrNotFound
		}
	}
	if err := logOrganizationInstanceActivity(ctx, tx, scope, id, "memory.instance.updated"); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) Delete(ctx context.Context, userID, id uuid.UUID) error {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization && scope.Role != "owner" && scope.Role != "admin" {
		return ErrOrganizationPermissionDenied
	}
	inst, err := s.Get(ctx, userID, id)
	if err != nil {
		return err
	}
	scope, scoped := resource.ScopeFromContext(ctx)
	if scoped && scope.OwnerType == resource.OwnerOrganization {
		userID = inst.UserID
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	keys, _ := s.listStoredObjectKeysForInstance(ctx, userID, id)
	if err := logOrganizationInstanceActivity(ctx, tx, scope, id, "memory.instance.deleted"); err != nil {
		return err
	}
	ct, err := tx.Exec(ctx, `DELETE FROM memory_instances WHERE id = $1 AND user_id = $2`, id, userID)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return ErrNotFound
	}
	ownershipTag, err := tx.Exec(ctx, `DELETE FROM resource_ownership WHERE resource_type = $1 AND resource_id = $2 AND ($3::boolean = false OR (owner_type = 'organization' AND owner_organization_id = $4))`, resource.MemoryInstanceType, id, scoped && scope.OwnerType == resource.OwnerOrganization, scope.OwnerID)
	if err != nil {
		return err
	}
	if ownershipTag.RowsAffected() != 1 {
		return ErrNotFound
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	if len(keys) > 0 && s.obj != nil {
		_ = s.obj.DeleteKeys(ctx, keys)
	}
	return nil
}

func requireOrganizationManagement(ctx context.Context) error {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization && scope.Role != "owner" && scope.Role != "admin" {
		return ErrOrganizationPermissionDenied
	}
	return nil
}

func (s *Service) listStoredObjectKeysForInstance(ctx context.Context, userID, instanceID uuid.UUID) ([]string, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT DISTINCT f.object_key
		FROM memory_file_attachments a
		INNER JOIN memory_stored_files f ON f.id = a.file_id
		INNER JOIN memory_instances m ON m.id = a.instance_id AND m.user_id = $2
		WHERE a.instance_id = $1
		  AND NOT EXISTS (
		    SELECT 1 FROM memory_file_attachments a2
		    WHERE a2.file_id = a.file_id AND a2.instance_id <> $1
		  )`, instanceID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var keys []string
	for rows.Next() {
		var k string
		if err := rows.Scan(&k); err != nil {
			return nil, err
		}
		if strings.TrimSpace(k) != "" {
			keys = append(keys, k)
		}
	}
	return keys, rows.Err()
}

type IngestInput struct {
	Text         string
	UserScope    *string
	SessionScope *string
	ValidFrom    *time.Time
	ValidUntil   *time.Time
	SourceLabel  string
	// Wiki: optional display title for the source (falls back to SourceLabel).
	SourceTitle string
	Concepts    []WikiConceptInput
	// Reflective: optional telemetry for UserReaction ingestion.
	Consent       *bool
	ReactionState *string
	Epistemic     *string
	Intensity     *float64
	Valence       *string
}

type IngestResult struct {
	ChunksAdded         int
	TokensConsumed      int64
	SourceID            uuid.UUID // wiki_sources.id for wiki ingests; zero for RAG JSON ingest.
	WikiConceptsAdded   int       // concepts inserted by auto-extract (wiki only)
	WikiExtractionNote  string    // non-empty if extraction skipped/failed (wiki only)
	GraphEntitiesAdded  int
	GraphRelationsAdded int
	GraphExtractionNote string
}

func (s *Service) Ingest(ctx context.Context, userID, instanceID uuid.UUID, in IngestInput) (*IngestResult, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return nil, err
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	switch inst.MemoryType {
	case "rag":
		return s.ingestRAG(ctx, userID, inst, in)
	case "wiki":
		return s.ingestWiki(ctx, userID, inst, in)
	case "episodic":
		return s.ingestEpisodic(ctx, userID, instanceID, inst, in)
	case "working":
		return nil, fmt.Errorf("working memory: use session key API (PUT /sessions/:session_id/keys/:key), not text ingest")
	case "reflective":
		return s.ingestReflective(ctx, userID, instanceID, inst, in)
	case "graph":
		return s.ingestGraph(ctx, userID, instanceID, inst, in)
	default:
		return nil, ErrInvalidType
	}
}

func (s *Service) ingestRAG(ctx context.Context, userID uuid.UUID, inst *models.MemoryInstance, in IngestInput) (*IngestResult, error) {
	text := strings.TrimSpace(in.Text)
	if text == "" {
		return nil, ErrEmptyContent
	}
	instanceID := inst.ID
	chunks := splitChunksWithConfig(text, effectiveChunkingConfig(inst.Config))
	if len(chunks) == 0 {
		return nil, ErrEmptyContent
	}
	var totalTok int64
	for _, c := range chunks {
		totalTok += estimateTokens(c)
	}
	_ = s.bill.EnsureWelcomeSubscription(ctx, userID)

	label := strings.TrimSpace(in.SourceLabel)
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var inserted []uuid.UUID
	for _, content := range chunks {
		te := int(estimateTokens(content))
		var cid uuid.UUID
		err := tx.QueryRow(ctx, `
			INSERT INTO rag_chunks (instance_id, user_scope, source_label, content, token_estimate)
			VALUES ($1, $2, $3, $4, $5) RETURNING id`,
			instanceID, in.UserScope, label, content, te).Scan(&cid)
		if err != nil {
			return nil, err
		}
		inserted = append(inserted, cid)
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	instPtr := instanceID
	if err := s.billPlatformTokens(ctx, userID, totalTok, &billing.UsageLedger{
		Operation:  "rag_text_index",
		InstanceID: &instPtr,
		MemoryType: "rag",
	}); err != nil {
		for _, cid := range inserted {
			_, _ = s.pool.Exec(ctx, `DELETE FROM rag_chunks WHERE id = $1`, cid)
		}
		return nil, err
	}

	return &IngestResult{ChunksAdded: len(inserted), TokensConsumed: totalTok}, nil
}

type Citation struct {
	ChunkID string  `json:"chunk_id"`
	Snippet string  `json:"snippet"`
	Score   float32 `json:"score"`
}

// WikiRelatedConcept is returned for wiki queries when citations link to sources that have concepts.
type WikiRelatedConcept struct {
	ID    string `json:"id"`
	Title string `json:"title"`
	State string `json:"state"`
}

type QueryResult struct {
	Message             string               `json:"message"`
	Citations           []Citation           `json:"citations"`
	TokensUsed          int64                `json:"tokens_used"`
	Synthesized         bool                 `json:"synthesized,omitempty"`
	WikiRelatedConcepts []WikiRelatedConcept `json:"wiki_related_concepts,omitempty"`
}

type QueryInput struct {
	Query        string
	TopK         int
	UserScope    *string
	SessionScope *string
	AsOf         *time.Time
	Synthesize   *bool // nil or true: synthesize when chat is configured; false: citations only
}

func (s *Service) Query(ctx context.Context, userID, instanceID uuid.UUID, in QueryInput) (*QueryResult, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return nil, err
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	switch inst.MemoryType {
	case "rag":
		return s.queryRAG(ctx, userID, instanceID, in)
	case "wiki":
		return s.queryWiki(ctx, userID, instanceID, in)
	case "episodic":
		return s.queryEpisodic(ctx, userID, instanceID, inst, in)
	case "graph":
		return s.queryGraph(ctx, userID, instanceID, in)
	case "reflective":
		return s.queryReflective(ctx, userID, instanceID, inst, in)
	case "working":
		return nil, fmt.Errorf("working memory: use session key API for reads, not text query")
	default:
		return nil, ErrInvalidType
	}
}

func (s *Service) queryRAG(ctx context.Context, userID, instanceID uuid.UUID, in QueryInput) (*QueryResult, error) {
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
	tokCost := int64(100 + utf8.RuneCountInString(q)/4)
	if tokCost < 50 {
		tokCost = 50
	}
	qInstPtr := instanceID
	embedder := s.embedForUser(ctx, userID)
	useVec := embedder != nil
	if useVec {
		has, err := s.instanceHasVectorChunks(ctx, instanceID)
		if err != nil {
			return nil, err
		}
		useVec = has
	}
	var ragBillLines []billing.UsageSplitLine
	if useVec {
		em := estimateTokens(q)
		if em < 1 {
			em = 1
		}
		if em > tokCost {
			em = tokCost
		}
		rest := tokCost - em
		ragBillLines = append(ragBillLines, billing.UsageSplitLine{Operation: "embedding", Tokens: em})
		if rest > 0 {
			ragBillLines = append(ragBillLines, billing.UsageSplitLine{Operation: "memory_query", Tokens: rest})
		}
	} else {
		ragBillLines = append(ragBillLines, billing.UsageSplitLine{Operation: "memory_query", Tokens: tokCost})
	}
	if err := s.billPlatformTokensSplit(ctx, userID, &qInstPtr, "rag", ragBillLines); err != nil {
		return nil, err
	}

	var rows pgx.Rows
	var errQ error

	if useVec {
		qemb, err := embedder.EmbedOne(ctx, q)
		if err != nil {
			useVec = false
		} else {
			vecStr := vectorLiteral(qemb)
			rows, errQ = s.pool.Query(ctx, `
				SELECT id::text, content,
				  (embedding <=> $3::vector)::float8 AS dist
				FROM rag_chunks
				WHERE instance_id = $1
				  AND embedding IS NOT NULL
				  AND ($2::text IS NULL OR user_scope IS NULL OR user_scope = $2)
				ORDER BY embedding <=> $3::vector
				LIMIT $4`, instanceID, in.UserScope, vecStr, topK)
			if errQ != nil {
				useVec = false
			}
		}
	}

	if !useVec {
		if rows != nil {
			rows.Close()
		}
		if len(q) >= 2 {
			rows, errQ = s.pool.Query(ctx, `
				SELECT id::text, content,
				  ts_rank(to_tsvector('simple', content), plainto_tsquery('simple', $3))::float4 AS rank
				FROM rag_chunks
				WHERE instance_id = $1
				  AND ($2::text IS NULL OR user_scope IS NULL OR user_scope = $2)
				  AND to_tsvector('simple', content) @@ plainto_tsquery('simple', $3)
				ORDER BY rank DESC NULLS LAST
				LIMIT $4`, instanceID, in.UserScope, q, topK)
		} else {
			rows, errQ = s.pool.Query(ctx, `
				SELECT id::text, content, 1.0::float4 AS rank
				FROM rag_chunks
				WHERE instance_id = $1
				  AND ($2::text IS NULL OR user_scope IS NULL OR user_scope = $2)
				  AND content ILIKE '%' || $3 || '%'
				LIMIT $4`, instanceID, in.UserScope, q, topK)
		}
	}

	if errQ != nil {
		return nil, errQ
	}
	defer rows.Close()
	cites := make([]Citation, 0)
	if useVec {
		for rows.Next() {
			var id, content string
			var dist float64
			if err := rows.Scan(&id, &content, &dist); err != nil {
				return nil, err
			}
			snippet := content
			runes := []rune(snippet)
			if len(runes) > 400 {
				snippet = string(runes[:400]) + "…"
			}
			score := float32(1.0 - dist)
			if score < 0 {
				score = 0
			}
			if score > 1 {
				score = 1
			}
			cites = append(cites, Citation{ChunkID: id, Snippet: snippet, Score: score})
		}
	} else {
		for rows.Next() {
			var id, content string
			var rank float32
			if err := rows.Scan(&id, &content, &rank); err != nil {
				return nil, err
			}
			snippet := content
			runes := []rune(snippet)
			if len(runes) > 400 {
				snippet = string(runes[:400]) + "…"
			}
			cites = append(cites, Citation{ChunkID: id, Snippet: snippet, Score: rank})
		}
	}
	msg := "No matching passages found in this instance."
	synthesized := false
	totalTok := tokCost

	if len(cites) > 0 {
		wantSynth := in.Synthesize == nil || (in.Synthesize != nil && *in.Synthesize)
		retrievalHint := "full-text / keyword search"
		if useVec {
			retrievalHint = "vector similarity"
		}
		if wantSynth && s.chatForUser(ctx, userID) != nil {
			ans, synthTok, err := s.ragSynthesizeAnswer(ctx, userID, instanceID, q, cites, "rag")
			switch {
			case err == nil && ans != "":
				msg = ans
				synthesized = true
				totalTok = tokCost + synthTok
			case err == nil && ans == "":
				msg = fmt.Sprintf("Found %d passage(s) via %s. The model returned an empty answer; see citations below.", len(cites), retrievalHint)
			case errors.Is(err, billing.ErrTokensExhausted):
				msg = fmt.Sprintf("Found %d passage(s) via %s. Insufficient tokens to generate a synthesized answer; see citations below.", len(cites), retrievalHint)
			default:
				msg = fmt.Sprintf("Found %d passage(s) via %s. Answer synthesis failed; see citations below.", len(cites), retrievalHint)
			}
		} else if wantSynth && s.chatForUser(ctx, userID) == nil {
			msg = fmt.Sprintf("Found %d passage(s) via %s. Answer synthesis needs a configured language model (server or your LLM settings); see citations below.", len(cites), retrievalHint)
		} else {
			msg = fmt.Sprintf("Found %d passage(s) via %s. Synthesis disabled for this request; see citations below.", len(cites), retrievalHint)
		}
	}

	return &QueryResult{
		Message:     msg,
		Citations:   cites,
		TokensUsed:  totalTok,
		Synthesized: synthesized,
	}, rows.Err()
}

func InstanceToJSON(m models.MemoryInstance) map[string]any {
	return map[string]any{
		"id":          m.ID.String(),
		"name":        m.Name,
		"memory_type": m.MemoryType,
		"status":      m.Status,
		"config":      m.Config,
		"created_at":  m.CreatedAt.UTC().Format(time.RFC3339Nano),
		"updated_at":  m.UpdatedAt.UTC().Format(time.RFC3339Nano),
	}
}
