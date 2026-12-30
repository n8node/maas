package billing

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

	"github.com/n8node/maas/backend/internal/models"
	"github.com/n8node/maas/backend/internal/resource"
)

var (
	ErrTokensExhausted                = errors.New("tokens exhausted")
	ErrStorageLimitReached            = errors.New("workspace storage limit reached")
	ErrOrganizationBillingUnavailable = errors.New("organization has no active billing plan; no member's personal balance was charged")
	ErrPlanDeleteInUse                = errors.New("plan has subscriptions; cannot delete")
	ErrPlanNotFound                   = errors.New("plan not found")
)

type Service struct {
	pool   *pgxpool.Pool
	events EventPublisher
}

// Owner identifies the financial workspace. ActorID remains the authenticated
// user and is never used as a substitute owner for an organization.
type Owner struct {
	Type    resource.OwnerType
	ID      uuid.UUID
	ActorID uuid.UUID
}

func ownerFor(ctx context.Context, userID uuid.UUID) Owner {
	owner := Owner{Type: resource.OwnerUser, ID: userID, ActorID: userID}
	if scope, ok := resource.ScopeFromContext(ctx); ok {
		owner.ActorID = scope.ActorID
		if scope.OwnerType == resource.OwnerOrganization {
			owner.Type = resource.OwnerOrganization
			owner.ID = scope.OwnerID
		}
	}
	return owner
}

func normalizeOwner(owner Owner) (Owner, error) {
	if owner.Type != resource.OwnerUser && owner.Type != resource.OwnerOrganization {
		return Owner{}, fmt.Errorf("invalid billing owner")
	}
	if owner.ID == uuid.Nil {
		return Owner{}, fmt.Errorf("billing owner id is required")
	}
	if owner.Type == resource.OwnerUser {
		owner.ActorID = owner.ID
	} else if owner.ActorID == uuid.Nil {
		return Owner{}, fmt.Errorf("organization billing actor id is required")
	}
	return owner, nil
}

func NewService(pool *pgxpool.Pool) *Service {
	return &Service{pool: pool}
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

func (s *Service) SetEventPublisher(pub EventPublisher) {
	s.events = pub
}

func (s *Service) EnsureWelcomeSubscription(ctx context.Context, userID uuid.UUID) error {
	if ownerFor(ctx, userID).Type == resource.OwnerOrganization {
		// Organizations require an explicit admin-assigned subscription. Never
		// create a welcome plan or inherit a creator's personal plan.
		return nil
	}
	var exists bool
	err := s.pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM subscriptions WHERE user_id = $1 AND status = 'active'
		)`, userID).Scan(&exists)
	if err != nil {
		return fmt.Errorf("check subscription: %w", err)
	}
	if exists {
		return nil
	}
	var planID uuid.UUID
	err = s.pool.QueryRow(ctx, `SELECT id FROM plans WHERE slug = 'free' AND is_archived = false LIMIT 1`).Scan(&planID)
	if err != nil {
		return fmt.Errorf("free plan: %w", err)
	}
	start := time.Now().UTC()
	end := start.AddDate(0, 1, 0)
	var monthly int64
	err = s.pool.QueryRow(ctx, `SELECT monthly_tokens FROM plans WHERE id = $1`, planID).Scan(&monthly)
	if err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var subID uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO subscriptions (user_id, owner_type, owner_id, plan_id, status, current_period_start, current_period_end)
		VALUES ($1, 'user', $1, $2, 'active', $3, $4) RETURNING id`,
		userID, planID, start, end).Scan(&subID)
	if err != nil {
		return fmt.Errorf("insert subscription: %w", err)
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO token_balances (user_id, owner_type, owner_id, bucket_type, subscription_id, tokens_total, tokens_used, expires_at)
		VALUES ($1, 'user', $1, 'plan', $2, $3, 0, $4)`,
		userID, subID, monthly, end)
	if err != nil {
		return fmt.Errorf("insert plan bucket: %w", err)
	}
	return tx.Commit(ctx)
}

// reconcileActivePlanBucket ensures the active subscription has exactly one plan bucket whose
// tokens_total matches plans.monthly_tokens (recovery after admin DB edits or missed inserts).
func (s *Service) reconcileActivePlanBucket(ctx context.Context, userID uuid.UUID) error {
	return s.reconcileActivePlanBucketForOwner(ctx, ownerFor(ctx, userID))
}

func (s *Service) reconcileActivePlanBucketForOwner(ctx context.Context, owner Owner) error {
	var subID uuid.UUID
	var planMonthly int64
	var periodEnd time.Time
	err := s.pool.QueryRow(ctx, `
		SELECT s.id, p.monthly_tokens, s.current_period_end
		FROM subscriptions s
		JOIN plans p ON p.id = s.plan_id
		WHERE s.owner_type = $1 AND s.owner_id = $2 AND s.status = 'active'
		LIMIT 1`, string(owner.Type), owner.ID).Scan(&subID, &planMonthly, &periodEnd)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil
	}
	if err != nil {
		return err
	}

	var bucketID uuid.UUID
	var tokTotal, tokUsed int64
	err = s.pool.QueryRow(ctx, `
		SELECT id, tokens_total, tokens_used FROM token_balances
		WHERE owner_type = $1 AND owner_id = $2 AND subscription_id = $3 AND bucket_type = 'plan'
		ORDER BY created_at ASC
		LIMIT 1`, string(owner.Type), owner.ID, subID).Scan(&bucketID, &tokTotal, &tokUsed)
	if errors.Is(err, pgx.ErrNoRows) {
		_, err = s.pool.Exec(ctx, `
			INSERT INTO token_balances (user_id, owner_type, owner_id, bucket_type, subscription_id, tokens_total, tokens_used, expires_at)
			VALUES ($1, $2, $3, 'plan', $4, $5, 0, $6)`,
			ownerLegacyUserID(owner), string(owner.Type), owner.ID, subID, planMonthly, periodEnd)
		return err
	}
	if err != nil {
		return err
	}
	if tokTotal == planMonthly && tokUsed <= tokTotal {
		return nil
	}
	newUsed := tokUsed
	if newUsed > planMonthly {
		newUsed = planMonthly
	}
	_, err = s.pool.Exec(ctx, `
		UPDATE token_balances SET tokens_total = $2, tokens_used = $3, expires_at = $4
		WHERE id = $1`,
		bucketID, planMonthly, newUsed, periodEnd)
	return err
}

// GardenerEnabledForUser reports whether the user's active subscription plan has gardener enabled.
func (s *Service) GardenerEnabledForUser(ctx context.Context, userID uuid.UUID) (bool, error) {
	owner := ownerFor(ctx, userID)
	var enabled bool
	err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(p.gardener_enabled, false)
		FROM subscriptions s
		JOIN plans p ON p.id = s.plan_id
		WHERE s.owner_type = $1 AND s.owner_id = $2 AND s.status = 'active'
		LIMIT 1`, string(owner.Type), owner.ID).Scan(&enabled)
	if errors.Is(err, pgx.ErrNoRows) {
		return false, nil
	}
	if err != nil {
		return false, err
	}
	return enabled, nil
}

// UsageLedger is appended to usage_events inside the same transaction as token debiting.
type UsageLedger struct {
	Operation    string         // stable code, e.g. ingest, query, synthesis
	InstanceID   *uuid.UUID     // nullable for non-instance drains
	MemoryType   string         // rag, wiki, episodic, ...
	ActorID      *uuid.UUID     // authenticated user who initiated organization usage
	LLMMetadata  map[string]any // provider/model/proxy attribution; secrets are forbidden
	IngestTaskID *uuid.UUID     // source background ingest task, when applicable
}

type ingestTaskContextKey struct{}

func WithIngestTask(ctx context.Context, taskID uuid.UUID) context.Context {
	return context.WithValue(ctx, ingestTaskContextKey{}, taskID)
}

func ingestTaskFromContext(ctx context.Context) *uuid.UUID {
	taskID, ok := ctx.Value(ingestTaskContextKey{}).(uuid.UUID)
	if !ok || taskID == uuid.Nil {
		return nil
	}
	return &taskID
}

func IngestTaskIDFromContext(ctx context.Context) *uuid.UUID {
	return ingestTaskFromContext(ctx)
}

func setUsageIngestTask(ctx context.Context, ledger *UsageLedger) {
	if ledger != nil && ledger.IngestTaskID == nil {
		ledger.IngestTaskID = ingestTaskFromContext(ctx)
	}
}

func lockIngestTask(ctx context.Context, tx pgx.Tx, taskID *uuid.UUID) error {
	if taskID == nil {
		return nil
	}
	var lockedID uuid.UUID
	return tx.QueryRow(ctx, `SELECT id FROM memory_file_ingest_tasks WHERE id=$1 FOR UPDATE`, taskID).Scan(&lockedID)
}

func usageEventExists(ctx context.Context, tx pgx.Tx, taskID *uuid.UUID, operation string) (bool, error) {
	if taskID == nil {
		return false, nil
	}
	var exists bool
	err := tx.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM usage_events WHERE ingest_task_id=$1 AND operation=$2)`, taskID, operation).Scan(&exists)
	return exists, err
}

// UsageSplitLine attributes part of a single debit to an operation (for dashboards / breakdown).
// Sum of Tokens across lines must equal the total amount debited in ConsumeTokensWithSplitUsage.
type UsageSplitLine struct {
	Operation string
	Tokens    int64
}

func (s *Service) ConsumeTokens(ctx context.Context, userID uuid.UUID, amount int64) error {
	return s.consumeTokens(ctx, userID, amount, nil)
}

// ConsumeTokensWithUsage records a usage_events row after a successful debit when ledger.Operation is non-empty.
func (s *Service) ConsumeTokensWithUsage(ctx context.Context, userID uuid.UUID, amount int64, ledger *UsageLedger) error {
	return s.consumeTokens(ctx, userID, amount, ledger)
}

// ConsumeTokensWithSplitUsage debits sum(lines.Tokens) once and inserts one usage_events row per line with that line's token attribution.
func (s *Service) ConsumeTokensWithSplitUsage(ctx context.Context, userID uuid.UUID, instanceID *uuid.UUID, memoryType string, lines []UsageSplitLine) error {
	taskID := ingestTaskFromContext(ctx)
	owner, err := normalizeOwner(ownerFor(ctx, userID))
	if err != nil {
		return err
	}
	mt := strings.TrimSpace(memoryType)
	var amount int64
	for _, l := range lines {
		op := strings.TrimSpace(l.Operation)
		if op == "" {
			return fmt.Errorf("usage split line missing operation")
		}
		if l.Tokens < 0 {
			return fmt.Errorf("usage split line negative tokens")
		}
		amount += l.Tokens
	}
	if amount <= 0 {
		return fmt.Errorf("usage split total must be positive")
	}
	beforeRemaining, beforeTotal, _ := s.spendableTotalsForOwner(ctx, owner)

	// Demo instances: log zero-token usage rows, do not debit.
	if instanceID != nil {
		var demo bool
		serviceOwnerID := userID
		if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
			serviceOwnerID = scope.ServiceOwnerID
		}
		err := s.pool.QueryRow(ctx, `
			SELECT COALESCE(is_demo, false) FROM memory_instances WHERE id = $1 AND user_id = $2`,
			*instanceID, serviceOwnerID).Scan(&demo)
		if err == nil && demo {
			if taskID == nil {
				for _, l := range lines {
					if l.Tokens <= 0 {
						continue
					}
					op := strings.TrimSpace(l.Operation)
					metadata, _ := json.Marshal(map[string]any{"source": "demo"})
					_, err := s.pool.Exec(ctx, `
						INSERT INTO usage_events (user_id, owner_type, owner_id, actor_user_id, operation, tokens, memory_instance_id, memory_type, llm_metadata)
						VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8::jsonb)`,
						ownerLegacyUserID(owner), string(owner.Type), owner.ID, owner.ActorID, op, instanceID, mt, metadata)
					if err != nil {
						return err
					}
				}
				return nil
			}
			tx, err := s.pool.Begin(ctx)
			if err != nil {
				return err
			}
			defer tx.Rollback(ctx)
			if err := lockIngestTask(ctx, tx, taskID); err != nil {
				return err
			}
			for _, l := range lines {
				if l.Tokens <= 0 {
					continue
				}
				op := strings.TrimSpace(l.Operation)
				exists, err := usageEventExists(ctx, tx, taskID, op)
				if err != nil {
					return err
				}
				if exists {
					return tx.Commit(ctx)
				}
				metadata, _ := json.Marshal(map[string]any{"source": "demo"})
				_, err = tx.Exec(ctx, `
					INSERT INTO usage_events (user_id, owner_type, owner_id, actor_user_id, operation, tokens, memory_instance_id, memory_type, llm_metadata, ingest_task_id)
					VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8::jsonb, $9)
					ON CONFLICT (ingest_task_id, operation) WHERE ingest_task_id IS NOT NULL DO NOTHING`,
					ownerLegacyUserID(owner), string(owner.Type), owner.ID, owner.ActorID, op, instanceID, mt, metadata, taskID)
				if err != nil {
					return err
				}
			}
			return tx.Commit(ctx)
		}
	}

	if err := s.reconcileActivePlanBucketForOwner(ctx, owner); err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err := lockIngestTask(ctx, tx, taskID); err != nil {
		return err
	}
	if taskID != nil {
		for _, line := range lines {
			exists, lockErr := usageEventExists(ctx, tx, taskID, strings.TrimSpace(line.Operation))
			if lockErr != nil {
				return lockErr
			}
			if exists {
				return tx.Commit(ctx)
			}
		}
	}

	remaining := amount
	for remaining > 0 {
		var id uuid.UUID
		var total, used int64
		err = tx.QueryRow(ctx, `
			SELECT tb.id, tb.tokens_total, tb.tokens_used
			FROM token_balances tb
			LEFT JOIN subscriptions s ON s.id = tb.subscription_id
			WHERE tb.owner_type = $1 AND tb.owner_id = $2
			  AND tb.tokens_used < tb.tokens_total
			  AND (tb.expires_at IS NULL OR tb.expires_at > now())
			  AND (
			    tb.bucket_type = 'purchase'
			    OR (tb.bucket_type = 'plan' AND s.status = 'active')
			  )
			ORDER BY CASE tb.bucket_type WHEN 'plan' THEN 0 ELSE 1 END, tb.created_at ASC
			LIMIT 1
			FOR UPDATE OF tb
		`, string(owner.Type), owner.ID).Scan(&id, &total, &used)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				if owner.Type == resource.OwnerUser {
					s.publishEvent(ctx, EventPublishInput{
						UserID: owner.ID,
						Event:  "tokens.exhausted",
						Payload: map[string]any{
							"amount": amount,
						},
					})
				}
				return ErrTokensExhausted
			}
			return err
		}
		avail := total - used
		take := remaining
		if take > avail {
			take = avail
		}
		_, err = tx.Exec(ctx, `
			UPDATE token_balances SET tokens_used = tokens_used + $2 WHERE id = $1`,
			id, take)
		if err != nil {
			return err
		}
		remaining -= take
	}

	for _, l := range lines {
		if l.Tokens <= 0 {
			continue
		}
		op := strings.TrimSpace(l.Operation)
		_, err := tx.Exec(ctx, `
			INSERT INTO usage_events (user_id, owner_type, owner_id, actor_user_id, operation, tokens, memory_instance_id, memory_type, ingest_task_id)
			VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)
			ON CONFLICT (ingest_task_id, operation) WHERE ingest_task_id IS NOT NULL DO NOTHING`,
			ownerLegacyUserID(owner), string(owner.Type), owner.ID, owner.ActorID, op, l.Tokens, instanceID, mt, taskID)
		if err != nil {
			return err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return err
	}

	afterRemaining, afterTotal, _ := s.spendableTotalsForOwner(ctx, owner)
	if beforeRemaining > 0 && afterRemaining <= 0 {
		if owner.Type == resource.OwnerUser {
			s.publishEvent(ctx, EventPublishInput{
				UserID: owner.ID,
				Event:  "tokens.exhausted",
				Payload: map[string]any{
					"amount": amount,
				},
			})
		}
		return nil
	}
	total := beforeTotal
	if afterTotal > total {
		total = afterTotal
	}
	if total > 0 {
		beforeRatio := float64(beforeRemaining) / float64(total)
		afterRatio := float64(afterRemaining) / float64(total)
		if beforeRatio > 0.2 && afterRatio <= 0.2 {
			if owner.Type == resource.OwnerUser {
				s.publishEvent(ctx, EventPublishInput{
					UserID: owner.ID,
					Event:  "tokens.threshold_reached",
					Payload: map[string]any{
						"threshold": 0.8,
						"used":      total - afterRemaining,
						"total":     total,
					},
				})
			}
		}
	}
	return nil
}

func (s *Service) consumeTokens(ctx context.Context, userID uuid.UUID, amount int64, ledger *UsageLedger) error {
	setUsageIngestTask(ctx, ledger)
	owner, err := normalizeOwner(ownerFor(ctx, userID))
	if err != nil {
		return err
	}
	if ledger != nil && ledger.ActorID == nil {
		ledger.ActorID = &owner.ActorID
	}
	beforeRemaining, beforeTotal, _ := s.spendableTotalsForOwner(ctx, owner)
	if amount < 0 {
		return fmt.Errorf("amount must not be negative")
	}
	// Record-only: no debit (e.g. BYOK); still write usage_events when operation is set.
	if amount == 0 {
		if ledger == nil || strings.TrimSpace(ledger.Operation) == "" {
			return fmt.Errorf("amount must be positive")
		}
		op := strings.TrimSpace(ledger.Operation)
		mt := strings.TrimSpace(ledger.MemoryType)
		if ledger.InstanceID != nil {
			var demo bool
			serviceOwnerID := userID
			if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
				serviceOwnerID = scope.ServiceOwnerID
			}
			err := s.pool.QueryRow(ctx, `
			SELECT COALESCE(is_demo, false) FROM memory_instances WHERE id = $1 AND user_id = $2`,
				*ledger.InstanceID, serviceOwnerID).Scan(&demo)
			if err == nil && demo {
				metadata, _ := json.Marshal(ledger.LLMMetadata)
				_, err := s.pool.Exec(ctx, `
					INSERT INTO usage_events (user_id, owner_type, owner_id, actor_user_id, operation, tokens, memory_instance_id, memory_type, llm_metadata, ingest_task_id)
					VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8::jsonb, $9)
					ON CONFLICT (ingest_task_id, operation) WHERE ingest_task_id IS NOT NULL DO NOTHING`,
					ownerLegacyUserID(owner), string(owner.Type), owner.ID, owner.ActorID, op, ledger.InstanceID, mt, metadata, ledger.IngestTaskID)
				return err
			}
		}
		metadata, _ := json.Marshal(ledger.LLMMetadata)
		_, err := s.pool.Exec(ctx, `
			INSERT INTO usage_events (user_id, owner_type, owner_id, actor_user_id, operation, tokens, memory_instance_id, memory_type, llm_metadata, ingest_task_id)
			VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8::jsonb, $9)
			ON CONFLICT (ingest_task_id, operation) WHERE ingest_task_id IS NOT NULL DO NOTHING`,
			ownerLegacyUserID(owner), string(owner.Type), owner.ID, owner.ActorID, op, ledger.InstanceID, mt, metadata, ledger.IngestTaskID)
		return err
	}
	if ledger != nil && ledger.InstanceID != nil {
		var demo bool
		serviceOwnerID := userID
		if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
			serviceOwnerID = scope.ServiceOwnerID
		}
		err := s.pool.QueryRow(ctx, `
			SELECT COALESCE(is_demo, false) FROM memory_instances WHERE id = $1 AND user_id = $2`,
			*ledger.InstanceID, serviceOwnerID).Scan(&demo)
		if err == nil && demo {
			op := strings.TrimSpace(ledger.Operation)
			if op != "" {
				mt := strings.TrimSpace(ledger.MemoryType)
				metadata, _ := json.Marshal(ledger.LLMMetadata)
				_, insErr := s.pool.Exec(ctx, `
					INSERT INTO usage_events (user_id, owner_type, owner_id, actor_user_id, operation, tokens, memory_instance_id, memory_type, llm_metadata, ingest_task_id)
					VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8::jsonb, $9)
					ON CONFLICT (ingest_task_id, operation) WHERE ingest_task_id IS NOT NULL DO NOTHING`,
					ownerLegacyUserID(owner), string(owner.Type), owner.ID, owner.ActorID, op, ledger.InstanceID, mt, metadata, ledger.IngestTaskID)
				if insErr != nil {
					return insErr
				}
			}
			return nil
		}
	}
	if err := s.reconcileActivePlanBucketForOwner(ctx, owner); err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var taskID *uuid.UUID
	if ledger != nil {
		taskID = ledger.IngestTaskID
	}
	if err := lockIngestTask(ctx, tx, taskID); err != nil {
		return err
	}
	if ledger != nil && ledger.IngestTaskID != nil && strings.TrimSpace(ledger.Operation) != "" {
		exists, lockErr := usageEventExists(ctx, tx, ledger.IngestTaskID, strings.TrimSpace(ledger.Operation))
		if lockErr != nil {
			return lockErr
		}
		if exists {
			return tx.Commit(ctx)
		}
	}

	remaining := amount
	for remaining > 0 {
		var id uuid.UUID
		var total, used int64
		err = tx.QueryRow(ctx, `
			SELECT tb.id, tb.tokens_total, tb.tokens_used
			FROM token_balances tb
			LEFT JOIN subscriptions s ON s.id = tb.subscription_id
			WHERE tb.owner_type = $1 AND tb.owner_id = $2
			  AND tb.tokens_used < tb.tokens_total
			  AND (tb.expires_at IS NULL OR tb.expires_at > now())
			  AND (
			    tb.bucket_type = 'purchase'
			    OR (tb.bucket_type = 'plan' AND s.status = 'active')
			  )
			ORDER BY CASE tb.bucket_type WHEN 'plan' THEN 0 ELSE 1 END, tb.created_at ASC
			LIMIT 1
			FOR UPDATE OF tb
		`, string(owner.Type), owner.ID).Scan(&id, &total, &used)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				if owner.Type == resource.OwnerUser {
					s.publishEvent(ctx, EventPublishInput{
						UserID: owner.ID,
						Event:  "tokens.exhausted",
						Payload: map[string]any{
							"amount": amount,
						},
					})
				}
				return ErrTokensExhausted
			}
			return err
		}
		avail := total - used
		take := remaining
		if take > avail {
			take = avail
		}
		_, err = tx.Exec(ctx, `
			UPDATE token_balances SET tokens_used = tokens_used + $2 WHERE id = $1`,
			id, take)
		if err != nil {
			return err
		}
		remaining -= take
	}
	if ledger != nil {
		op := strings.TrimSpace(ledger.Operation)
		if op != "" {
			mt := strings.TrimSpace(ledger.MemoryType)
			metadata, _ := json.Marshal(ledger.LLMMetadata)
			_, err := tx.Exec(ctx, `
				INSERT INTO usage_events (user_id, owner_type, owner_id, actor_user_id, operation, tokens, memory_instance_id, memory_type, llm_metadata, ingest_task_id)
				VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9::jsonb, $10)
				ON CONFLICT (ingest_task_id, operation) WHERE ingest_task_id IS NOT NULL DO NOTHING`,
				ownerLegacyUserID(owner), string(owner.Type), owner.ID, owner.ActorID, op, amount, ledger.InstanceID, mt, metadata, ledger.IngestTaskID)
			if err != nil {
				return err
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	afterRemaining, afterTotal, _ := s.spendableTotalsForOwner(ctx, owner)
	if beforeRemaining > 0 && afterRemaining <= 0 {
		if owner.Type == resource.OwnerUser {
			s.publishEvent(ctx, EventPublishInput{
				UserID: owner.ID,
				Event:  "tokens.exhausted",
				Payload: map[string]any{
					"amount": amount,
				},
			})
		}
		return nil
	}
	total := beforeTotal
	if afterTotal > total {
		total = afterTotal
	}
	if total > 0 {
		beforeRatio := float64(beforeRemaining) / float64(total)
		afterRatio := float64(afterRemaining) / float64(total)
		if beforeRatio > 0.2 && afterRatio <= 0.2 {
			if owner.Type == resource.OwnerUser {
				s.publishEvent(ctx, EventPublishInput{
					UserID: owner.ID,
					Event:  "tokens.threshold_reached",
					Payload: map[string]any{
						"threshold": 0.8,
						"used":      total - afterRemaining,
						"total":     total,
					},
				})
			}
		}
	}
	return nil
}

func (s *Service) spendableTotals(ctx context.Context, userID uuid.UUID) (remaining int64, total int64, err error) {
	return s.spendableTotalsForOwner(ctx, ownerFor(ctx, userID))
}

func (s *Service) spendableTotalsForOwner(ctx context.Context, owner Owner) (remaining int64, total int64, err error) {
	err = s.pool.QueryRow(ctx, `
SELECT COALESCE(SUM(tb.tokens_total - tb.tokens_used), 0)::bigint,
       COALESCE(SUM(tb.tokens_total), 0)::bigint
FROM token_balances tb
LEFT JOIN subscriptions sub ON sub.id = tb.subscription_id
WHERE tb.owner_type = $1 AND tb.owner_id = $2
  AND tb.tokens_used < tb.tokens_total
  AND (tb.expires_at IS NULL OR tb.expires_at > now())
  AND (
    tb.bucket_type = 'purchase'
    OR (tb.bucket_type = 'plan' AND sub.status = 'active')
  )
	`, string(owner.Type), owner.ID).Scan(&remaining, &total)
	return remaining, total, err
}

func ownerLegacyUserID(owner Owner) *uuid.UUID {
	if owner.Type == resource.OwnerUser {
		id := owner.ID
		return &id
	}
	return nil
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

type UsageBreakdownRow struct {
	MemoryType string     `json:"memory_type"`
	Operation  string     `json:"operation"`
	Tokens     int64      `json:"tokens"`
	EventCount int64      `json:"events"`
	ActorID    *uuid.UUID `json:"actor_id,omitempty"`
	ActorEmail string     `json:"actor_email,omitempty"`
}

// UsageBreakdownSince aggregates billed usage_events by memory type and operation for the authenticated user.
func (s *Service) UsageBreakdownSince(ctx context.Context, userID uuid.UUID, since time.Time, limit int) ([]UsageBreakdownRow, error) {
	owner, err := normalizeOwner(ownerFor(ctx, userID))
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	rows, err := s.pool.Query(ctx, `
		SELECT COALESCE(trim(ue.memory_type), '') AS mt,
		       ue.operation,
		       SUM(ue.tokens)::bigint,
		       COUNT(*)::bigint,
		       ue.actor_user_id, COALESCE(actor.email, '')
		FROM usage_events ue LEFT JOIN users actor ON actor.id = ue.actor_user_id
		WHERE ue.owner_type = $1 AND ue.owner_id = $2 AND ue.created_at >= $3
		GROUP BY 1, 2, 5, 6
		ORDER BY SUM(ue.tokens) DESC NULLS LAST
		LIMIT $4`, string(owner.Type), owner.ID, since.UTC(), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []UsageBreakdownRow
	for rows.Next() {
		var r UsageBreakdownRow
		if err := rows.Scan(&r.MemoryType, &r.Operation, &r.Tokens, &r.EventCount, &r.ActorID, &r.ActorEmail); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

type UsageRecentEvent struct {
	ID         int64
	Operation  string
	MemoryType string
	Tokens     int64
	CreatedAt  time.Time
	InstanceID *uuid.UUID
	Instance   string
	ActorID    *uuid.UUID
	ActorEmail string
}

// UsageRecentEvents returns latest billed usage_events for dashboard activity feeds.
func (s *Service) UsageRecentEvents(ctx context.Context, userID uuid.UUID, since time.Time, limit int) ([]UsageRecentEvent, error) {
	owner, err := normalizeOwner(ownerFor(ctx, userID))
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 200 {
		limit = 20
	}
	rows, err := s.pool.Query(ctx, `
		SELECT ue.id,
		       ue.operation,
		       COALESCE(trim(ue.memory_type), ''),
		       ue.tokens::bigint,
		       ue.created_at,
		       ue.memory_instance_id,
		       COALESCE(mi.name, ''), ue.actor_user_id, COALESCE(actor.email, '')
		FROM usage_events ue
		LEFT JOIN memory_instances mi
		  ON mi.id = ue.memory_instance_id
		LEFT JOIN users actor ON actor.id = ue.actor_user_id
		WHERE ue.owner_type = $1 AND ue.owner_id = $2 AND ue.created_at >= $3
		ORDER BY ue.created_at DESC
		LIMIT $4`, string(owner.Type), owner.ID, since.UTC(), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []UsageRecentEvent
	for rows.Next() {
		var row UsageRecentEvent
		var iid *uuid.UUID
		if err := rows.Scan(&row.ID, &row.Operation, &row.MemoryType, &row.Tokens, &row.CreatedAt, &iid, &row.Instance, &row.ActorID, &row.ActorEmail); err != nil {
			return nil, err
		}
		row.InstanceID = iid
		out = append(out, row)
	}
	return out, rows.Err()
}

type Summary struct {
	Subscription     *models.Subscription `json:"subscription,omitempty"`
	Plan             *models.Plan         `json:"plan,omitempty"`
	Buckets          []BucketSummary      `json:"buckets"`
	TokensLeft       int64                `json:"tokens_remaining"`
	StorageUsedBytes int64                `json:"storage_used_bytes"`
}

type StorageUsage struct {
	StoredFiles   int64
	OriginalBytes int64
	DerivedBytes  int64
	TotalBytes    int64
}

type storageQueryRower interface {
	QueryRow(context.Context, string, ...any) pgx.Row
}

const ownerStorageUsageQuery = `
	WITH owned_files AS (
		SELECT f.id, f.byte_size
		FROM memory_stored_files f
		JOIN resource_ownership ro ON ro.resource_type = 'stored_file' AND ro.resource_id = f.id
		WHERE f.user_id = ro.service_owner_id
		  AND ro.owner_type = $1
		  AND (($1 = 'user' AND ro.owner_user_id = $2)
		    OR ($1 = 'organization' AND ro.owner_organization_id = $2))
	),
	rag_sources_owned AS (
		SELECT DISTINCT rs.id
		FROM rag_sources rs
		JOIN memory_file_attachments a ON a.instance_id = rs.instance_id AND a.rag_source_id = rs.id
		JOIN owned_files f ON f.id = a.file_id
	),
	wiki_sources_owned AS (
		SELECT DISTINCT ws.id
		FROM wiki_sources ws
		JOIN memory_file_attachments a ON a.instance_id = ws.instance_id AND a.wiki_source_id = ws.id
		JOIN owned_files f ON f.id = a.file_id
	),
	derived AS (
		SELECT COALESCE(SUM(octet_length(c.content)::bigint + CASE WHEN c.embedding IS NULL THEN 0 ELSE 6144 END + 256), 0)::bigint AS bytes
		FROM rag_chunks c JOIN rag_sources_owned rs ON rs.id = c.source_id
		UNION ALL
		SELECT COALESCE(SUM(octet_length(rs.filename)::bigint + octet_length(rs.mime_type)::bigint + 256), 0)::bigint
		FROM rag_sources rs JOIN rag_sources_owned owned ON owned.id = rs.id
		UNION ALL
		SELECT COALESCE(SUM(octet_length(seg.content)::bigint + 256), 0)::bigint
		FROM wiki_segments seg JOIN wiki_sources_owned ws ON ws.id = seg.source_id
		UNION ALL
		SELECT COALESCE(SUM(octet_length(ws.title)::bigint + 256), 0)::bigint
		FROM wiki_sources ws JOIN wiki_sources_owned owned ON owned.id = ws.id
	)
	SELECT
		(SELECT COUNT(*) FROM owned_files)::bigint,
		COALESCE((SELECT SUM(byte_size) FROM owned_files), 0)::bigint,
		COALESCE((SELECT SUM(bytes) FROM derived), 0)::bigint`

func scanOwnerStorageUsage(ctx context.Context, q storageQueryRower, owner Owner) (StorageUsage, error) {
	var usage StorageUsage
	if err := q.QueryRow(ctx, ownerStorageUsageQuery, string(owner.Type), owner.ID).Scan(&usage.StoredFiles, &usage.OriginalBytes, &usage.DerivedBytes); err != nil {
		return usage, err
	}
	usage.TotalBytes = usage.OriginalBytes + usage.DerivedBytes
	return usage, nil
}

type BucketSummary struct {
	ID              uuid.UUID  `json:"id"`
	BucketType      string     `json:"bucket_type"`
	TokensTotal     int64      `json:"tokens_total"`
	TokensUsed      int64      `json:"tokens_used"`
	TokensRemaining int64      `json:"tokens_remaining"`
	ExpiresAt       *time.Time `json:"expires_at,omitempty"`
}

func (s *Service) GetSummary(ctx context.Context, userID uuid.UUID) (*Summary, error) {
	return s.GetOwnerSummary(ctx, ownerFor(ctx, userID))
}

func (s *Service) GetOwnerSummary(ctx context.Context, owner Owner) (*Summary, error) {
	var err error
	owner, err = normalizeOwner(owner)
	if err != nil {
		return nil, err
	}
	if owner.Type == resource.OwnerUser {
		_ = s.EnsureWelcomeSubscription(ctx, owner.ID)
	}
	if err := s.reconcileActivePlanBucketForOwner(ctx, owner); err != nil {
		return nil, err
	}

	var sub models.Subscription
	var plan models.Plan
	err = s.pool.QueryRow(ctx, `
		SELECT s.id, COALESCE(s.user_id, $3), s.plan_id, s.status, s.current_period_start, s.current_period_end,
		       s.cancel_at_period_end, s.created_at, s.updated_at,
		       p.id, p.name, p.slug, p.price_monthly_rub, p.price_yearly_rub, p.max_instances, p.max_agents,
		       p.api_requests_per_day, p.monthly_tokens, p.max_storage_mb, p.allowed_memory_types,
		       p.gardener_enabled, p.reflective_enabled, p.bi_temporal_enabled,
	       p.custom_models, p.priority_workers, p.personal_proxy_enabled, p.support_level, p.organizations_enabled, p.max_organizations, p.max_members_per_organization,
		       p.is_public, p.is_archived, p.sort_order, p.created_at, p.updated_at
		FROM subscriptions s
		JOIN plans p ON p.id = s.plan_id
		WHERE s.owner_type = $1 AND s.owner_id = $2 AND s.status = 'active'
		LIMIT 1`, string(owner.Type), owner.ID, owner.ActorID).Scan(
		&sub.ID, &sub.UserID, &sub.PlanID, &sub.Status, &sub.CurrentPeriodStart, &sub.CurrentPeriodEnd,
		&sub.CancelAtPeriodEnd, &sub.CreatedAt, &sub.UpdatedAt,
		&plan.ID, &plan.Name, &plan.Slug, &plan.PriceMonthlyUSD, &plan.PriceYearlyUSD, &plan.MaxInstances, &plan.MaxAgents,
		&plan.APIRequestsPerDay, &plan.MonthlyTokens, &plan.MaxStorageMB, &plan.AllowedMemoryTypes,
		&plan.GardenerEnabled, &plan.ReflectiveEnabled, &plan.BiTemporalEnabled,
		&plan.CustomModels, &plan.PriorityWorkers, &plan.PersonalProxyEnabled, &plan.SupportLevel, &plan.OrganizationsEnabled, &plan.MaxOrganizations, &plan.MaxMembersPerOrganization,
		&plan.IsPublic, &plan.IsArchived, &plan.SortOrder, &plan.CreatedAt, &plan.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			summary := &Summary{Buckets: []BucketSummary{}}
			if err := s.loadOwnerBalance(ctx, owner, summary); err != nil {
				return nil, err
			}
			if err := s.loadOwnerStorage(ctx, owner, summary); err != nil {
				return nil, err
			}
			return summary, nil
		}
		return nil, err
	}

	summary := &Summary{Subscription: &sub, Plan: &plan}
	if err := s.loadOwnerStorage(ctx, owner, summary); err != nil {
		return nil, err
	}
	if err := s.loadOwnerBalance(ctx, owner, summary); err != nil {
		return nil, err
	}
	return summary, nil
}

func (s *Service) loadOwnerBalance(ctx context.Context, owner Owner, summary *Summary) error {
	rows, err := s.pool.Query(ctx, `
		SELECT tb.id, tb.bucket_type, tb.tokens_total, tb.tokens_used, tb.expires_at
		FROM token_balances tb
		LEFT JOIN subscriptions s ON s.id = tb.subscription_id
		WHERE tb.owner_type = $1 AND tb.owner_id = $2
		  AND tb.tokens_used < tb.tokens_total
		  AND (tb.expires_at IS NULL OR tb.expires_at > now())
		  AND (
		    tb.bucket_type = 'purchase'
		    OR (tb.bucket_type = 'plan' AND s.status = 'active')
		  )
		ORDER BY CASE tb.bucket_type WHEN 'plan' THEN 0 ELSE 1 END, tb.created_at ASC
	`, string(owner.Type), owner.ID)
	if err != nil {
		return err
	}
	defer rows.Close()
	var buckets []BucketSummary
	var totalLeft int64
	for rows.Next() {
		var b BucketSummary
		if err := rows.Scan(&b.ID, &b.BucketType, &b.TokensTotal, &b.TokensUsed, &b.ExpiresAt); err != nil {
			return err
		}
		b.TokensRemaining = b.TokensTotal - b.TokensUsed
		totalLeft += b.TokensRemaining
		buckets = append(buckets, b)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	summary.Buckets = buckets
	summary.TokensLeft = totalLeft
	return nil
}

func (s *Service) LoadOwnerStorageUsage(ctx context.Context, owner Owner) (StorageUsage, error) {
	return scanOwnerStorageUsage(ctx, s.pool, owner)
}

func (s *Service) loadOwnerStorage(ctx context.Context, owner Owner, summary *Summary) error {
	usage, err := s.LoadOwnerStorageUsage(ctx, owner)
	if err != nil {
		return err
	}
	summary.StorageUsedBytes = usage.TotalBytes
	return nil
}

func (s *Service) OrganizationExists(ctx context.Context, organizationID uuid.UUID) error {
	var exists bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM organizations WHERE id = $1)`, organizationID).Scan(&exists); err != nil {
		return err
	}
	if !exists {
		return pgx.ErrNoRows
	}
	return nil
}

func (s *Service) OrganizationIsActive(ctx context.Context, organizationID uuid.UUID) error {
	var active bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM organizations WHERE id = $1 AND status = 'active')`, organizationID).Scan(&active); err != nil {
		return err
	}
	if !active {
		return pgx.ErrNoRows
	}
	return nil
}

type OrganizationBillingDetails struct {
	OrganizationID   uuid.UUID
	OrganizationName string
	Status           string
	OwnerID          *uuid.UUID
	OwnerEmail       string
	MemberCount      int
	ActiveInstances  int
	StorageFiles     int64
	Summary          *Summary
	Payments         []paymentRow
	Usage            []UsageRecentEvent
}

func (s *Service) AdminOrganizationBilling(ctx context.Context, organizationID uuid.UUID, actorID uuid.UUID) (*OrganizationBillingDetails, error) {
	details := &OrganizationBillingDetails{}
	err := s.pool.QueryRow(ctx, `
		SELECT o.id, o.name, o.status, o.created_by, COALESCE(u.email, ''),
		       (SELECT COUNT(*)::int FROM organization_members om WHERE om.organization_id = o.id),
		       (SELECT COUNT(*)::int FROM resource_ownership ro JOIN memory_instances mi ON mi.id = ro.resource_id WHERE ro.resource_type = 'memory_instance' AND ro.owner_type = 'organization' AND ro.owner_organization_id = o.id AND mi.status = 'active'),
	       (SELECT COUNT(*)::bigint FROM resource_ownership ro WHERE ro.resource_type = 'stored_file' AND ro.owner_type = 'organization' AND ro.owner_organization_id = o.id)
		FROM organizations o LEFT JOIN users u ON u.id = o.created_by WHERE o.id = $1`, organizationID).
		Scan(&details.OrganizationID, &details.OrganizationName, &details.Status, &details.OwnerID, &details.OwnerEmail, &details.MemberCount, &details.ActiveInstances, &details.StorageFiles)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, pgx.ErrNoRows
	}
	if err != nil {
		return nil, err
	}
	owner := Owner{Type: resource.OwnerOrganization, ID: organizationID, ActorID: actorID}
	details.Summary, err = s.GetOwnerSummary(ctx, owner)
	if err != nil {
		return nil, err
	}
	var subID uuid.NullUUID
	err = s.pool.QueryRow(ctx, `SELECT id FROM subscriptions WHERE owner_type='organization' AND owner_id=$1 AND status='active' LIMIT 1`, organizationID).Scan(&subID)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	details.Payments, err = s.ListPaymentsForOwner(ctx, owner, 100)
	if err != nil {
		return nil, err
	}
	workspaceCtx := resource.WithScope(ctx, resource.Scope{OwnerType: resource.OwnerOrganization, OwnerID: organizationID, ActorID: actorID, Role: "admin"})
	details.Usage, err = s.UsageRecentEvents(workspaceCtx, organizationID, time.Now().UTC().AddDate(0, -1, 0), 100)
	return details, err
}

// EnsureStorageAvailable enforces the active workspace plan's storage cap.
// No organization plan means no organization-funded storage operation.
func (s *Service) EnsureStorageAvailable(ctx context.Context, userID uuid.UUID, additionalBytes int64, objectKeys ...string) error {
	objectKey := ""
	if len(objectKeys) > 0 {
		objectKey = strings.TrimSpace(objectKeys[0])
	}
	return s.withStorageCapacity(ctx, userID, objectKey, additionalBytes, nil)
}

// WithStorageCapacity serializes a workspace storage check and its database
// write on the workspace owner row, so parallel uploads cannot exceed the plan.
func (s *Service) WithStorageCapacity(ctx context.Context, userID uuid.UUID, objectKey string, additionalBytes int64, persist func(pgx.Tx) error) error {
	return s.withStorageCapacity(ctx, userID, objectKey, additionalBytes, persist)
}

func (s *Service) withStorageCapacity(ctx context.Context, userID uuid.UUID, objectKey string, additionalBytes int64, persist func(pgx.Tx) error) error {
	owner := ownerFor(ctx, userID)
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if owner.Type == resource.OwnerOrganization {
		var locked uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT id FROM organizations WHERE id=$1 AND status='active' FOR UPDATE`, owner.ID).Scan(&locked); err != nil {
			return ErrOrganizationBillingUnavailable
		}
	} else {
		var locked uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT id FROM users WHERE id=$1 FOR UPDATE`, owner.ID).Scan(&locked); err != nil {
			return err
		}
	}
	var maxStorageMB int64
	err = tx.QueryRow(ctx, `
		SELECT p.max_storage_mb FROM subscriptions sub JOIN plans p ON p.id = sub.plan_id
		WHERE sub.owner_type = $1 AND sub.owner_id = $2 AND sub.status = 'active'
		ORDER BY sub.created_at DESC LIMIT 1`, string(owner.Type), owner.ID).Scan(&maxStorageMB)
	if errors.Is(err, pgx.ErrNoRows) {
		if owner.Type == resource.OwnerOrganization {
			return ErrOrganizationBillingUnavailable
		}
		maxStorageMB = 0
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return err
	}
	usage, err := scanOwnerStorageUsage(ctx, tx, owner)
	if err != nil {
		return err
	}
	usedBytes := usage.TotalBytes
	if objectKey != "" {
		var alreadyCountedBytes int64
		if err := tx.QueryRow(ctx, `
			SELECT COALESCE(SUM(f.byte_size), 0)::bigint
			FROM memory_stored_files f
			JOIN resource_ownership ro ON ro.resource_type = 'stored_file' AND ro.resource_id = f.id
			WHERE f.object_key = $3 AND f.user_id = ro.service_owner_id AND ro.owner_type = $1 AND (($1 = 'user' AND ro.owner_user_id = $2)
			  OR ($1 = 'organization' AND ro.owner_organization_id = $2))`,
			string(owner.Type), owner.ID, objectKey).Scan(&alreadyCountedBytes); err != nil {
			return err
		}
		// Replacing an already-accounted object only consumes the increase in
		// size. Unregistered uploads are not in usedBytes yet, so their declared
		// size remains reserved until completion persists the object.
		additionalBytes -= alreadyCountedBytes
		if additionalBytes < 0 {
			additionalBytes = 0
		}
	}
	if maxStorageMB > 0 && (usedBytes > maxStorageMB*1024*1024 || additionalBytes > maxStorageMB*1024*1024-usedBytes) {
		return ErrStorageLimitReached
	}
	if persist != nil {
		if err := persist(tx); err != nil {
			return err
		}
	}
	return tx.Commit(ctx)
}

type SubscribeInput struct {
	PlanSlug string
}

func (s *Service) Subscribe(ctx context.Context, userID uuid.UUID, in SubscribeInput) error {
	return s.SubscribeOwner(ctx, ownerFor(ctx, userID), in)
}

func (s *Service) SubscribeOwner(ctx context.Context, owner Owner, in SubscribeInput) error {
	var err error
	owner, err = normalizeOwner(owner)
	if err != nil {
		return err
	}
	slug := in.PlanSlug
	if slug == "" {
		return fmt.Errorf("plan_slug required")
	}
	var planID uuid.UUID
	var monthly int64
	err = s.pool.QueryRow(ctx, `
		SELECT id, monthly_tokens FROM plans WHERE slug = $1 AND is_archived = false`, slug,
	).Scan(&planID, &monthly)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return fmt.Errorf("unknown plan")
		}
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	// Drop plan buckets tied to the subscription(s) we are about to cancel so limits always match the new plan row.
	_, err = tx.Exec(ctx, `
		DELETE FROM token_balances
		WHERE bucket_type = 'plan'
		  AND subscription_id IN (SELECT id FROM subscriptions WHERE owner_type = $1 AND owner_id = $2 AND status = 'active')`,
		string(owner.Type), owner.ID)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		UPDATE subscriptions SET status = 'canceled', updated_at = now()
		WHERE owner_type = $1 AND owner_id = $2 AND status = 'active'`, string(owner.Type), owner.ID)
	if err != nil {
		return err
	}
	start := time.Now().UTC()
	end := start.AddDate(0, 1, 0)
	var subID uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO subscriptions (user_id, owner_type, owner_id, plan_id, status, current_period_start, current_period_end)
		VALUES ($1, $2, $3, $4, 'active', $5, $6) RETURNING id`,
		ownerLegacyUserID(owner), string(owner.Type), owner.ID, planID, start, end).Scan(&subID)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO token_balances (user_id, owner_type, owner_id, bucket_type, subscription_id, tokens_total, tokens_used, expires_at)
		VALUES ($1, $2, $3, 'plan', $4, $5, 0, $6)`,
		ownerLegacyUserID(owner), string(owner.Type), owner.ID, subID, monthly, end)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

type CancelInput struct {
	CancelAtPeriodEnd bool
}

func (s *Service) Cancel(ctx context.Context, userID uuid.UUID, in CancelInput) error {
	return s.CancelOwner(ctx, ownerFor(ctx, userID), in)
}

func (s *Service) CancelOwner(ctx context.Context, owner Owner, in CancelInput) error {
	if in.CancelAtPeriodEnd {
		_, err := s.pool.Exec(ctx, `
			UPDATE subscriptions SET cancel_at_period_end = true, updated_at = now()
			WHERE owner_type = $1 AND owner_id = $2 AND status = 'active'`, string(owner.Type), owner.ID)
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var sid uuid.UUID
	err = tx.QueryRow(ctx, `
		UPDATE subscriptions SET status = 'canceled', updated_at = now()
		WHERE owner_type = $1 AND owner_id = $2 AND status = 'active'
		RETURNING id`, string(owner.Type), owner.ID).Scan(&sid)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return tx.Commit(ctx)
		}
		return err
	}
	_, err = tx.Exec(ctx, `DELETE FROM token_balances WHERE subscription_id = $1 AND bucket_type = 'plan'`, sid)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) ListPlansPublic(ctx context.Context) ([]models.Plan, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, name, slug, price_monthly_rub, price_yearly_rub, max_instances, max_agents, api_requests_per_day, monthly_tokens, max_storage_mb,
		       allowed_memory_types, gardener_enabled, reflective_enabled, bi_temporal_enabled,
	       custom_models, priority_workers, personal_proxy_enabled, support_level, organizations_enabled, max_organizations, max_members_per_organization, is_public, is_archived, sort_order, created_at, updated_at
		FROM plans WHERE is_public = true AND is_archived = false ORDER BY sort_order ASC, name ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanPlans(rows)
}

func (s *Service) ListPlansAdmin(ctx context.Context) ([]models.Plan, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT id, name, slug, price_monthly_rub, price_yearly_rub, max_instances, max_agents, api_requests_per_day, monthly_tokens, max_storage_mb,
		       allowed_memory_types, gardener_enabled, reflective_enabled, bi_temporal_enabled,
	       custom_models, priority_workers, personal_proxy_enabled, support_level, organizations_enabled, max_organizations, max_members_per_organization, is_public, is_archived, sort_order, created_at, updated_at
		FROM plans ORDER BY sort_order ASC, name ASC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanPlans(rows)
}

func scanPlans(rows pgx.Rows) ([]models.Plan, error) {
	var out []models.Plan
	for rows.Next() {
		var p models.Plan
		if err := rows.Scan(
			&p.ID, &p.Name, &p.Slug, &p.PriceMonthlyUSD, &p.PriceYearlyUSD, &p.MaxInstances, &p.MaxAgents,
			&p.APIRequestsPerDay, &p.MonthlyTokens, &p.MaxStorageMB, &p.AllowedMemoryTypes,
			&p.GardenerEnabled, &p.ReflectiveEnabled, &p.BiTemporalEnabled,
			&p.CustomModels, &p.PriorityWorkers, &p.PersonalProxyEnabled, &p.SupportLevel, &p.OrganizationsEnabled, &p.MaxOrganizations, &p.MaxMembersPerOrganization,
			&p.IsPublic, &p.IsArchived, &p.SortOrder, &p.CreatedAt, &p.UpdatedAt,
		); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

type PlanUpsert struct {
	Name                      string
	Slug                      string
	PriceMonthlyUSD           int
	PriceYearlyUSD            int
	MaxInstances              int
	MaxAgents                 int
	APIRequestsPerDay         int
	MonthlyTokens             int64
	MaxStorageMB              int64
	AllowedMemoryTypes        []string
	GardenerEnabled           bool
	PersonalProxyEnabled      *bool
	OrganizationsEnabled      *bool
	MaxOrganizations          *int
	MaxMembersPerOrganization *int
	SortOrder                 int
	IsPublic                  bool
	IsArchived                bool
}

func (s *Service) AdminCreatePlan(ctx context.Context, in PlanUpsert) (uuid.UUID, error) {
	var id uuid.UUID
	maxMembers := 0
	if in.MaxMembersPerOrganization != nil {
		maxMembers = *in.MaxMembersPerOrganization
	}
	if maxMembers < 0 {
		return uuid.Nil, errors.New("max_members_per_organization cannot be negative")
	}
	organizationsEnabled := false
	if in.OrganizationsEnabled != nil {
		organizationsEnabled = *in.OrganizationsEnabled
	}
	maxOrganizations := 0
	if in.MaxOrganizations != nil {
		maxOrganizations = *in.MaxOrganizations
	}
	err := s.pool.QueryRow(ctx, `
	INSERT INTO plans (name, slug, price_monthly_rub, price_yearly_rub, max_instances, max_agents, api_requests_per_day, monthly_tokens, max_storage_mb,
		allowed_memory_types, gardener_enabled, personal_proxy_enabled, organizations_enabled, max_organizations, max_members_per_organization, sort_order, is_public, is_archived)
	VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18) RETURNING id`,
		in.Name, in.Slug, in.PriceMonthlyUSD, in.PriceYearlyUSD, in.MaxInstances, in.MaxAgents, in.APIRequestsPerDay, in.MonthlyTokens, in.MaxStorageMB,
		in.AllowedMemoryTypes, in.GardenerEnabled, false, organizationsEnabled, maxOrganizations, maxMembers, in.SortOrder, in.IsPublic, in.IsArchived,
	).Scan(&id)
	return id, err
}

func (s *Service) AdminUpdatePlan(ctx context.Context, id uuid.UUID, in PlanUpsert) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE plans SET
			name = $2, slug = $3, price_monthly_rub = $4, price_yearly_rub = $5,
			max_instances = $6, max_agents = $7, api_requests_per_day = $8, monthly_tokens = $9, max_storage_mb = $10,
			allowed_memory_types = $11, gardener_enabled = $12,
			personal_proxy_enabled = COALESCE($13, personal_proxy_enabled), organizations_enabled = COALESCE($14, organizations_enabled), max_organizations = COALESCE($15, max_organizations),
			max_members_per_organization = COALESCE($16, max_members_per_organization),
			sort_order = $17, is_public = $18, is_archived = $19,
			updated_at = now()
		WHERE id = $1`,
		id, in.Name, in.Slug, in.PriceMonthlyUSD, in.PriceYearlyUSD, in.MaxInstances, in.MaxAgents, in.APIRequestsPerDay, in.MonthlyTokens, in.MaxStorageMB,
		in.AllowedMemoryTypes, in.GardenerEnabled, in.PersonalProxyEnabled, in.OrganizationsEnabled, in.MaxOrganizations, in.MaxMembersPerOrganization, in.SortOrder, in.IsPublic, in.IsArchived,
	)
	return err
}

func (s *Service) AdminDeletePlan(ctx context.Context, id uuid.UUID) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var n int
	if err := tx.QueryRow(ctx, `SELECT COUNT(*) FROM subscriptions WHERE plan_id = $1`, id).Scan(&n); err != nil {
		return err
	}
	if n > 0 {
		return ErrPlanDeleteInUse
	}
	if _, err := tx.Exec(ctx, `UPDATE payments SET plan_id = NULL WHERE plan_id = $1`, id); err != nil {
		return err
	}
	tag, err := tx.Exec(ctx, `DELETE FROM plans WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrPlanNotFound
	}
	return tx.Commit(ctx)
}

func (s *Service) ListTokenPackages(ctx context.Context, activeOnly bool) ([]models.TokenPackage, error) {
	q := `SELECT id, name, tokens, price_rub, is_active, sort_order, created_at, updated_at FROM token_packages`
	if activeOnly {
		q += ` WHERE is_active = true`
	}
	q += ` ORDER BY sort_order ASC, name ASC`
	rows, err := s.pool.Query(ctx, q)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.TokenPackage
	for rows.Next() {
		var p models.TokenPackage
		if err := rows.Scan(&p.ID, &p.Name, &p.Tokens, &p.PriceUSD, &p.IsActive, &p.SortOrder, &p.CreatedAt, &p.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

type PackageUpsert struct {
	Name      string
	Tokens    int64
	PriceUSD  int
	SortOrder int
	IsActive  bool
}

func (s *Service) AdminCreatePackage(ctx context.Context, in PackageUpsert) (uuid.UUID, error) {
	var id uuid.UUID
	err := s.pool.QueryRow(ctx, `
		INSERT INTO token_packages (name, tokens, price_rub, sort_order, is_active)
		VALUES ($1,$2,$3,$4,$5) RETURNING id`,
		in.Name, in.Tokens, in.PriceUSD, in.SortOrder, in.IsActive).Scan(&id)
	return id, err
}

func (s *Service) AdminUpdatePackage(ctx context.Context, id uuid.UUID, in PackageUpsert) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE token_packages SET name=$2, tokens=$3, price_rub=$4, sort_order=$5, is_active=$6, updated_at=now()
		WHERE id=$1`,
		id, in.Name, in.Tokens, in.PriceUSD, in.SortOrder, in.IsActive)
	return err
}

type ManualPaymentInput struct {
	UserID        uuid.UUID
	Owner         Owner
	PackageID     *uuid.UUID
	PlanID        *uuid.UUID
	AmountKopecks int
	Notes         string
}

func (s *Service) RecordManualPayment(ctx context.Context, in ManualPaymentInput) (uuid.UUID, error) {
	owner := in.Owner
	if owner.Type == "" {
		owner = Owner{Type: resource.OwnerUser, ID: in.UserID, ActorID: in.UserID}
	}
	var err error
	owner, err = normalizeOwner(owner)
	if err != nil {
		return uuid.Nil, err
	}
	if owner.Type == resource.OwnerOrganization && in.PackageID != nil {
		return uuid.Nil, fmt.Errorf("token packages cannot be granted to an organization")
	}
	if owner.Type == resource.OwnerUser {
		in.UserID = owner.ID
	} else if err := s.OrganizationIsActive(ctx, owner.ID); err != nil {
		return uuid.Nil, err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer tx.Rollback(ctx)
	if owner.Type == resource.OwnerOrganization {
		var locked uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT id FROM organizations WHERE id=$1 AND status='active' FOR UPDATE`, owner.ID).Scan(&locked); err != nil {
			return uuid.Nil, err
		}
	}
	payType := "manual"
	if in.PackageID != nil {
		payType = "token_package"
	}
	var payID uuid.UUID
	err = tx.QueryRow(ctx, `
			INSERT INTO payments (user_id, owner_type, owner_id, created_by_user_id, type, amount_kopecks, currency, status, plan_id, package_id, notes, completed_at)
			VALUES ($1, $2, $3, $4, $5, $6, 'USD', 'completed', $7, $8, $9, now())
		RETURNING id`,
		ownerLegacyUserID(owner), string(owner.Type), owner.ID, nullIfZero(owner.ActorID), payType, in.AmountKopecks, in.PlanID, in.PackageID, nullIfEmpty(in.Notes),
	).Scan(&payID)
	if err != nil {
		return uuid.Nil, err
	}
	if in.PackageID != nil {
		var tok int64
		err = tx.QueryRow(ctx, `SELECT tokens FROM token_packages WHERE id = $1 AND is_active = true`, *in.PackageID).Scan(&tok)
		if err != nil {
			return uuid.Nil, fmt.Errorf("package: %w", err)
		}
		_, err = tx.Exec(ctx, `
			INSERT INTO token_balances (user_id, owner_type, owner_id, bucket_type, subscription_id, payment_id, tokens_total, tokens_used, expires_at)
			VALUES ($1, $2, $3, 'purchase', NULL, $4, $5, 0, NULL)`,
			ownerLegacyUserID(owner), string(owner.Type), owner.ID, payID, tok)
		if err != nil {
			return uuid.Nil, err
		}
	}
	return payID, tx.Commit(ctx)
}

func nullIfZero(id uuid.UUID) *uuid.UUID {
	if id == uuid.Nil {
		return nil
	}
	return &id
}

func nullIfEmpty(s string) *string {
	if s == "" {
		return nil
	}
	return &s
}

// PurchaseTokenPackage records a completed package payment for the authenticated user,
// increments their purchase-token bucket via RecordManualPayment. price_rub on the catalog
// row is interpreted as whole USD units; stored payment amount_kopecks carries USD cents.
func (s *Service) PurchaseTokenPackage(ctx context.Context, userID, packageID uuid.UUID) (uuid.UUID, error) {
	owner := ownerFor(ctx, userID)
	return s.PurchaseTokenPackageForOwner(ctx, owner, packageID)
}

func (s *Service) PurchaseTokenPackageForOwner(ctx context.Context, owner Owner, packageID uuid.UUID) (uuid.UUID, error) {
	var err error
	owner, err = normalizeOwner(owner)
	if err != nil {
		return uuid.Nil, err
	}
	if owner.Type == resource.OwnerOrganization {
		return uuid.Nil, fmt.Errorf("organization token packages are not enabled; use an admin grant")
	}
	var priceUSD int
	var active bool
	err = s.pool.QueryRow(ctx, `SELECT price_rub, is_active FROM token_packages WHERE id = $1`, packageID).Scan(&priceUSD, &active)
	if err != nil {
		return uuid.Nil, fmt.Errorf("package: %w", err)
	}
	if !active {
		return uuid.Nil, fmt.Errorf("package is not active")
	}
	if priceUSD < 0 {
		return uuid.Nil, fmt.Errorf("invalid package price")
	}
	pid := packageID
	return s.RecordManualPayment(ctx, ManualPaymentInput{
		UserID:        owner.ID,
		Owner:         owner,
		PackageID:     &pid,
		AmountKopecks: priceUSD * 100,
		Notes:         "Token package (dashboard purchase)",
	})
}

// MarshalMetadata helper for payments list - skip for MVP

func (s *Service) ListPaymentsUser(ctx context.Context, userID uuid.UUID, limit int) ([]paymentRow, error) {
	return s.ListPaymentsForOwner(ctx, ownerFor(ctx, userID), limit)
}

func (s *Service) ListPaymentsForOwner(ctx context.Context, owner Owner, limit int) ([]paymentRow, error) {
	var err error
	owner, err = normalizeOwner(owner)
	if err != nil {
		return nil, err
	}
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, type, amount_kopecks, currency, status, created_at, completed_at, notes
		FROM payments WHERE owner_type = $1 AND owner_id = $2 ORDER BY created_at DESC LIMIT $3`, string(owner.Type), owner.ID, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []paymentRow
	for rows.Next() {
		var r paymentRow
		if err := rows.Scan(&r.ID, &r.Type, &r.AmountKopecks, &r.Currency, &r.Status, &r.CreatedAt, &r.CompletedAt, &r.Notes); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

type paymentRow struct {
	ID            uuid.UUID  `json:"id"`
	Type          string     `json:"type"`
	AmountKopecks int        `json:"amount_kopecks"`
	Currency      string     `json:"currency"`
	Status        string     `json:"status"`
	CreatedAt     time.Time  `json:"created_at"`
	CompletedAt   *time.Time `json:"completed_at,omitempty"`
	Notes         *string    `json:"notes,omitempty"`
}

type paymentAdminRow struct {
	ID            uuid.UUID  `json:"id"`
	UserID        *uuid.UUID `json:"user_id,omitempty"`
	OwnerType     string     `json:"owner_type"`
	OwnerID       uuid.UUID  `json:"owner_id"`
	Organization  string     `json:"organization_name,omitempty"`
	Type          string     `json:"type"`
	AmountKopecks int        `json:"amount_kopecks"`
	Currency      string     `json:"currency"`
	Status        string     `json:"status"`
	CreatedAt     time.Time  `json:"created_at"`
	CompletedAt   *time.Time `json:"completed_at,omitempty"`
	Notes         *string    `json:"notes,omitempty"`
}

func (s *Service) ListPaymentsAdmin(ctx context.Context, limit int) ([]paymentAdminRow, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	rows, err := s.pool.Query(ctx, `
		SELECT pay.id, pay.user_id, pay.owner_type, pay.owner_id, COALESCE(o.name, ''), pay.type,
		       pay.amount_kopecks, pay.currency, pay.status, pay.created_at, pay.completed_at, pay.notes
		FROM payments pay LEFT JOIN organizations o ON pay.owner_type = 'organization' AND o.id = pay.owner_id
		ORDER BY pay.created_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []paymentAdminRow
	for rows.Next() {
		var r paymentAdminRow
		if err := rows.Scan(&r.ID, &r.UserID, &r.OwnerType, &r.OwnerID, &r.Organization, &r.Type, &r.AmountKopecks, &r.Currency, &r.Status, &r.CreatedAt, &r.CompletedAt, &r.Notes); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// AdminGrantTokens adds a purchase bucket funded by a completed manual payment (no package catalog row).
func (s *Service) AdminGrantTokens(ctx context.Context, userID uuid.UUID, tokens int64, notes string) (uuid.UUID, error) {
	return s.AdminGrantTokensToOwner(ctx, Owner{Type: resource.OwnerUser, ID: userID, ActorID: userID}, tokens, notes)
}

func (s *Service) AdminGrantTokensToOwner(ctx context.Context, owner Owner, tokens int64, notes string) (uuid.UUID, error) {
	var err error
	owner, err = normalizeOwner(owner)
	if err != nil {
		return uuid.Nil, err
	}
	if tokens <= 0 {
		return uuid.Nil, fmt.Errorf("tokens must be positive")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer tx.Rollback(ctx)
	if owner.Type == resource.OwnerOrganization {
		var locked uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT id FROM organizations WHERE id=$1 AND status='active' FOR UPDATE`, owner.ID).Scan(&locked); err != nil {
			return uuid.Nil, err
		}
	} else {
		var locked uuid.UUID
		if err := tx.QueryRow(ctx, `SELECT id FROM users WHERE id=$1 FOR UPDATE`, owner.ID).Scan(&locked); err != nil {
			return uuid.Nil, err
		}
	}
	var payID uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO payments (user_id, owner_type, owner_id, created_by_user_id, type, amount_kopecks, currency, status, notes, completed_at)
		VALUES ($1, $2, $3, $4, 'manual', 0, 'USD', 'completed', $5, now())
		RETURNING id`,
		ownerLegacyUserID(owner), string(owner.Type), owner.ID, nullIfZero(owner.ActorID), nullIfEmpty(notes),
	).Scan(&payID)
	if err != nil {
		return uuid.Nil, err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO token_balances (user_id, owner_type, owner_id, bucket_type, subscription_id, payment_id, tokens_total, tokens_used, expires_at)
		VALUES ($1, $2, $3, 'purchase', NULL, $4, $5, 0, NULL)`,
		ownerLegacyUserID(owner), string(owner.Type), owner.ID, payID, tokens,
	)
	if err != nil {
		return uuid.Nil, err
	}
	return payID, tx.Commit(ctx)
}

// UsageTotalsSince returns aggregate token usage for admin dashboards.
func (s *Service) UsageTotalsSince(ctx context.Context, since time.Time) (totalTokens int64, eventCount int64, err error) {
	err = s.pool.QueryRow(ctx, `
		       SELECT COALESCE(SUM(tokens), 0)::bigint, COUNT(*)::bigint
		       FROM usage_events WHERE created_at >= $1`, since.UTC()).Scan(&totalTokens, &eventCount)
	return totalTokens, eventCount, err
}

// UsageByMemoryTypeSince aggregates billed tokens by memory_type.
func (s *Service) UsageByMemoryTypeSince(ctx context.Context, since time.Time) (map[string]int64, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT COALESCE(NULLIF(trim(memory_type), ''), '_unknown'), SUM(tokens)::bigint
		FROM usage_events WHERE created_at >= $1
		GROUP BY 1`, since.UTC())
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make(map[string]int64)
	for rows.Next() {
		var k string
		var v int64
		if err := rows.Scan(&k, &v); err != nil {
			return nil, err
		}
		out[k] = v
	}
	return out, rows.Err()
}

// AdminMRRUSD monthly recurring revenue estimate: sum of active subscribers' monthly plan prices (USD).
func (s *Service) AdminMRRUSD(ctx context.Context) (int64, error) {
	var mrr int64
	err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(p.price_monthly_rub), 0)::bigint
		FROM subscriptions s
		JOIN plans p ON p.id = s.plan_id
		WHERE s.status = 'active'`).Scan(&mrr)
	return mrr, err
}

func (s *Service) AdminCountPayingSubs(ctx context.Context) (int64, error) {
	var n int64
	err := s.pool.QueryRow(ctx, `
		SELECT COUNT(*)::bigint FROM subscriptions s
		JOIN plans p ON p.id = s.plan_id
		WHERE s.status = 'active' AND p.price_monthly_rub > 0`).Scan(&n)
	return n, err
}

// PlanToJSON maps plan to API shape
func PlanToJSON(p models.Plan) map[string]any {
	return map[string]any{
		"id":                           p.ID.String(),
		"name":                         p.Name,
		"slug":                         p.Slug,
		"price_monthly_usd":            p.PriceMonthlyUSD,
		"price_yearly_usd":             p.PriceYearlyUSD,
		"max_instances":                p.MaxInstances,
		"max_agents":                   p.MaxAgents,
		"api_requests_per_day":         p.APIRequestsPerDay,
		"monthly_tokens":               p.MonthlyTokens,
		"max_storage_mb":               p.MaxStorageMB,
		"allowed_memory_types":         p.AllowedMemoryTypes,
		"gardener_enabled":             p.GardenerEnabled,
		"reflective_enabled":           p.ReflectiveEnabled,
		"bi_temporal_enabled":          p.BiTemporalEnabled,
		"custom_models":                p.CustomModels,
		"priority_workers":             p.PriorityWorkers,
		"personal_proxy_enabled":       p.PersonalProxyEnabled,
		"support_level":                p.SupportLevel,
		"organizations_enabled":        p.OrganizationsEnabled,
		"max_organizations":            p.MaxOrganizations,
		"max_members_per_organization": p.MaxMembersPerOrganization,
		"is_public":                    p.IsPublic,
		"is_archived":                  p.IsArchived,
		"sort_order":                   p.SortOrder,
		"created_at":                   p.CreatedAt.UTC().Format(time.RFC3339Nano),
		"updated_at":                   p.UpdatedAt.UTC().Format(time.RFC3339Nano),
	}
}
