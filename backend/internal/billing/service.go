package billing

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/models"
)

var (
	ErrTokensExhausted = errors.New("tokens exhausted")
	ErrPlanDeleteInUse = errors.New("plan has subscriptions; cannot delete")
	ErrPlanNotFound    = errors.New("plan not found")
)

type Service struct {
	pool   *pgxpool.Pool
	events EventPublisher
}

func NewService(pool *pgxpool.Pool) *Service {
	return &Service{pool: pool}
}

type EventPublisher interface {
	PublishEvent(ctx context.Context, userID uuid.UUID, event string, payload map[string]any, instanceID *uuid.UUID, agentID *uuid.UUID) error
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
		INSERT INTO subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
		VALUES ($1, $2, 'active', $3, $4) RETURNING id`,
		userID, planID, start, end).Scan(&subID)
	if err != nil {
		return fmt.Errorf("insert subscription: %w", err)
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO token_balances (user_id, bucket_type, subscription_id, tokens_total, tokens_used, expires_at)
		VALUES ($1, 'plan', $2, $3, 0, $4)`,
		userID, subID, monthly, end)
	if err != nil {
		return fmt.Errorf("insert plan bucket: %w", err)
	}
	return tx.Commit(ctx)
}

// reconcileActivePlanBucket ensures the active subscription has exactly one plan bucket whose
// tokens_total matches plans.monthly_tokens (recovery after admin DB edits or missed inserts).
func (s *Service) reconcileActivePlanBucket(ctx context.Context, userID uuid.UUID) error {
	var subID uuid.UUID
	var planMonthly int64
	var periodEnd time.Time
	err := s.pool.QueryRow(ctx, `
		SELECT s.id, p.monthly_tokens, s.current_period_end
		FROM subscriptions s
		JOIN plans p ON p.id = s.plan_id
		WHERE s.user_id = $1 AND s.status = 'active'
		LIMIT 1`, userID).Scan(&subID, &planMonthly, &periodEnd)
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
		WHERE user_id = $1 AND subscription_id = $2 AND bucket_type = 'plan'
		ORDER BY created_at ASC
		LIMIT 1`, userID, subID).Scan(&bucketID, &tokTotal, &tokUsed)
	if errors.Is(err, pgx.ErrNoRows) {
		_, err = s.pool.Exec(ctx, `
			INSERT INTO token_balances (user_id, bucket_type, subscription_id, tokens_total, tokens_used, expires_at)
			VALUES ($1, 'plan', $2, $3, 0, $4)`,
			userID, subID, planMonthly, periodEnd)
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
	var enabled bool
	err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(p.gardener_enabled, false)
		FROM subscriptions s
		JOIN plans p ON p.id = s.plan_id
		WHERE s.user_id = $1 AND s.status = 'active'
		LIMIT 1`, userID).Scan(&enabled)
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
	Operation  string     // stable code, e.g. ingest, query, synthesis
	InstanceID *uuid.UUID // nullable for non-instance drains
	MemoryType string     // rag, wiki, episodic, ...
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
	beforeRemaining, beforeTotal, _ := s.spendableTotals(ctx, userID)

	// Demo instances: log zero-token usage rows, do not debit.
	if instanceID != nil {
		var demo bool
		err := s.pool.QueryRow(ctx, `
			SELECT COALESCE(is_demo, false) FROM memory_instances WHERE id = $1 AND user_id = $2`,
			*instanceID, userID).Scan(&demo)
		if err == nil && demo {
			for _, l := range lines {
				if l.Tokens <= 0 {
					continue
				}
				op := strings.TrimSpace(l.Operation)
				_, err := s.pool.Exec(ctx, `
					INSERT INTO usage_events (user_id, operation, tokens, memory_instance_id, memory_type)
					VALUES ($1, $2, 0, $3, $4)`,
					userID, op, instanceID, mt)
				if err != nil {
					return err
				}
			}
			return nil
		}
	}

	if err := s.reconcileActivePlanBucket(ctx, userID); err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	remaining := amount
	for remaining > 0 {
		var id uuid.UUID
		var total, used int64
		err = tx.QueryRow(ctx, `
			SELECT tb.id, tb.tokens_total, tb.tokens_used
			FROM token_balances tb
			LEFT JOIN subscriptions s ON s.id = tb.subscription_id
			WHERE tb.user_id = $1
			  AND tb.tokens_used < tb.tokens_total
			  AND (tb.expires_at IS NULL OR tb.expires_at > now())
			  AND (
			    tb.bucket_type = 'purchase'
			    OR (tb.bucket_type = 'plan' AND s.status = 'active')
			  )
			ORDER BY CASE tb.bucket_type WHEN 'plan' THEN 0 ELSE 1 END, tb.created_at ASC
			LIMIT 1
			FOR UPDATE OF tb
		`, userID).Scan(&id, &total, &used)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				s.publishEvent(ctx, EventPublishInput{
					UserID: userID,
					Event:  "tokens.exhausted",
					Payload: map[string]any{
						"amount": amount,
					},
				})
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
			INSERT INTO usage_events (user_id, operation, tokens, memory_instance_id, memory_type)
			VALUES ($1, $2, $3, $4, $5)`,
			userID, op, l.Tokens, instanceID, mt)
		if err != nil {
			return err
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return err
	}

	afterRemaining, afterTotal, _ := s.spendableTotals(ctx, userID)
	if beforeRemaining > 0 && afterRemaining <= 0 {
		s.publishEvent(ctx, EventPublishInput{
			UserID: userID,
			Event:  "tokens.exhausted",
			Payload: map[string]any{
				"amount": amount,
			},
		})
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
			s.publishEvent(ctx, EventPublishInput{
				UserID: userID,
				Event:  "tokens.threshold_reached",
				Payload: map[string]any{
					"threshold": 0.8,
					"used":      total - afterRemaining,
					"total":     total,
				},
			})
		}
	}
	return nil
}

func (s *Service) consumeTokens(ctx context.Context, userID uuid.UUID, amount int64, ledger *UsageLedger) error {
	beforeRemaining, beforeTotal, _ := s.spendableTotals(ctx, userID)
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
			err := s.pool.QueryRow(ctx, `
			SELECT COALESCE(is_demo, false) FROM memory_instances WHERE id = $1 AND user_id = $2`,
				*ledger.InstanceID, userID).Scan(&demo)
			if err == nil && demo {
				_, err := s.pool.Exec(ctx, `
					INSERT INTO usage_events (user_id, operation, tokens, memory_instance_id, memory_type)
					VALUES ($1, $2, 0, $3, $4)`,
					userID, op, ledger.InstanceID, mt)
				return err
			}
		}
		_, err := s.pool.Exec(ctx, `
			INSERT INTO usage_events (user_id, operation, tokens, memory_instance_id, memory_type)
			VALUES ($1, $2, 0, $3, $4)`,
			userID, op, ledger.InstanceID, mt)
		return err
	}
	if ledger != nil && ledger.InstanceID != nil {
		var demo bool
		err := s.pool.QueryRow(ctx, `
			SELECT COALESCE(is_demo, false) FROM memory_instances WHERE id = $1 AND user_id = $2`,
			*ledger.InstanceID, userID).Scan(&demo)
		if err == nil && demo {
			op := strings.TrimSpace(ledger.Operation)
			if op != "" {
				mt := strings.TrimSpace(ledger.MemoryType)
				_, insErr := s.pool.Exec(ctx, `
					INSERT INTO usage_events (user_id, operation, tokens, memory_instance_id, memory_type)
					VALUES ($1, $2, 0, $3, $4)`,
					userID, op, ledger.InstanceID, mt)
				if insErr != nil {
					return insErr
				}
			}
			return nil
		}
	}
	if err := s.reconcileActivePlanBucket(ctx, userID); err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	remaining := amount
	for remaining > 0 {
		var id uuid.UUID
		var total, used int64
		err = tx.QueryRow(ctx, `
			SELECT tb.id, tb.tokens_total, tb.tokens_used
			FROM token_balances tb
			LEFT JOIN subscriptions s ON s.id = tb.subscription_id
			WHERE tb.user_id = $1
			  AND tb.tokens_used < tb.tokens_total
			  AND (tb.expires_at IS NULL OR tb.expires_at > now())
			  AND (
			    tb.bucket_type = 'purchase'
			    OR (tb.bucket_type = 'plan' AND s.status = 'active')
			  )
			ORDER BY CASE tb.bucket_type WHEN 'plan' THEN 0 ELSE 1 END, tb.created_at ASC
			LIMIT 1
			FOR UPDATE OF tb
		`, userID).Scan(&id, &total, &used)
		if err != nil {
			if errors.Is(err, pgx.ErrNoRows) {
				s.publishEvent(ctx, EventPublishInput{
					UserID: userID,
					Event:  "tokens.exhausted",
					Payload: map[string]any{
						"amount": amount,
					},
				})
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
			_, err := tx.Exec(ctx, `
				INSERT INTO usage_events (user_id, operation, tokens, memory_instance_id, memory_type)
				VALUES ($1, $2, $3, $4, $5)`,
				userID, op, amount, ledger.InstanceID, mt)
			if err != nil {
				return err
			}
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	afterRemaining, afterTotal, _ := s.spendableTotals(ctx, userID)
	if beforeRemaining > 0 && afterRemaining <= 0 {
		s.publishEvent(ctx, EventPublishInput{
			UserID: userID,
			Event:  "tokens.exhausted",
			Payload: map[string]any{
				"amount": amount,
			},
		})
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
			s.publishEvent(ctx, EventPublishInput{
				UserID: userID,
				Event:  "tokens.threshold_reached",
				Payload: map[string]any{
					"threshold": 0.8,
					"used":      total - afterRemaining,
					"total":     total,
				},
			})
		}
	}
	return nil
}

func (s *Service) spendableTotals(ctx context.Context, userID uuid.UUID) (remaining int64, total int64, err error) {
	err = s.pool.QueryRow(ctx, `
SELECT COALESCE(SUM(tb.tokens_total - tb.tokens_used), 0)::bigint,
       COALESCE(SUM(tb.tokens_total), 0)::bigint
FROM token_balances tb
LEFT JOIN subscriptions sub ON sub.id = tb.subscription_id
WHERE tb.user_id = $1
  AND tb.tokens_used < tb.tokens_total
  AND (tb.expires_at IS NULL OR tb.expires_at > now())
  AND (
    tb.bucket_type = 'purchase'
    OR (tb.bucket_type = 'plan' AND sub.status = 'active')
  )
`, userID).Scan(&remaining, &total)
	return remaining, total, err
}

func (s *Service) publishEvent(ctx context.Context, in EventPublishInput) {
	if s.events == nil {
		return
	}
	_ = s.events.PublishEvent(ctx, in.UserID, in.Event, in.Payload, in.InstanceID, in.AgentID)
}

type UsageBreakdownRow struct {
	MemoryType string `json:"memory_type"`
	Operation  string `json:"operation"`
	Tokens     int64  `json:"tokens"`
	EventCount int64  `json:"events"`
}

// UsageBreakdownSince aggregates billed usage_events by memory type and operation for the authenticated user.
func (s *Service) UsageBreakdownSince(ctx context.Context, userID uuid.UUID, since time.Time, limit int) ([]UsageBreakdownRow, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	rows, err := s.pool.Query(ctx, `
		SELECT COALESCE(trim(memory_type), '') AS mt,
		       operation,
		       SUM(tokens)::bigint,
		       COUNT(*)::bigint
		FROM usage_events
		WHERE user_id = $1 AND created_at >= $2
		GROUP BY 1, 2
		ORDER BY SUM(tokens) DESC NULLS LAST
		LIMIT $3`, userID, since.UTC(), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []UsageBreakdownRow
	for rows.Next() {
		var r UsageBreakdownRow
		if err := rows.Scan(&r.MemoryType, &r.Operation, &r.Tokens, &r.EventCount); err != nil {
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
}

// UsageRecentEvents returns latest billed usage_events for dashboard activity feeds.
func (s *Service) UsageRecentEvents(ctx context.Context, userID uuid.UUID, since time.Time, limit int) ([]UsageRecentEvent, error) {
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
		       COALESCE(mi.name, '')
		FROM usage_events ue
		LEFT JOIN memory_instances mi
		  ON mi.id = ue.memory_instance_id AND mi.user_id = ue.user_id
		WHERE ue.user_id = $1 AND ue.created_at >= $2
		ORDER BY ue.created_at DESC
		LIMIT $3`, userID, since.UTC(), limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []UsageRecentEvent
	for rows.Next() {
		var row UsageRecentEvent
		var iid *uuid.UUID
		if err := rows.Scan(&row.ID, &row.Operation, &row.MemoryType, &row.Tokens, &row.CreatedAt, &iid, &row.Instance); err != nil {
			return nil, err
		}
		row.InstanceID = iid
		out = append(out, row)
	}
	return out, rows.Err()
}

type Summary struct {
	Subscription     *models.Subscription
	Plan             *models.Plan
	Buckets          []BucketSummary
	TokensLeft       int64
	StorageUsedBytes int64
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
	_ = s.EnsureWelcomeSubscription(ctx, userID)
	if err := s.reconcileActivePlanBucket(ctx, userID); err != nil {
		return nil, err
	}

	var sub models.Subscription
	var plan models.Plan
	err := s.pool.QueryRow(ctx, `
		SELECT s.id, s.user_id, s.plan_id, s.status, s.current_period_start, s.current_period_end,
		       s.cancel_at_period_end, s.created_at, s.updated_at,
		       p.id, p.name, p.slug, p.price_monthly_rub, p.price_yearly_rub, p.max_instances, p.max_agents,
		       p.api_requests_per_day, p.monthly_tokens, p.max_storage_mb, p.allowed_memory_types,
		       p.gardener_enabled, p.reflective_enabled, p.bi_temporal_enabled,
	       p.custom_models, p.priority_workers, p.support_level, p.organizations_enabled, p.max_organizations, p.max_members_per_organization,
		       p.is_public, p.is_archived, p.sort_order, p.created_at, p.updated_at
		FROM subscriptions s
		JOIN plans p ON p.id = s.plan_id
		WHERE s.user_id = $1 AND s.status = 'active'
		LIMIT 1`, userID).Scan(
		&sub.ID, &sub.UserID, &sub.PlanID, &sub.Status, &sub.CurrentPeriodStart, &sub.CurrentPeriodEnd,
		&sub.CancelAtPeriodEnd, &sub.CreatedAt, &sub.UpdatedAt,
		&plan.ID, &plan.Name, &plan.Slug, &plan.PriceMonthlyUSD, &plan.PriceYearlyUSD, &plan.MaxInstances, &plan.MaxAgents,
		&plan.APIRequestsPerDay, &plan.MonthlyTokens, &plan.MaxStorageMB, &plan.AllowedMemoryTypes,
		&plan.GardenerEnabled, &plan.ReflectiveEnabled, &plan.BiTemporalEnabled,
		&plan.CustomModels, &plan.PriorityWorkers, &plan.SupportLevel, &plan.OrganizationsEnabled, &plan.MaxOrganizations, &plan.MaxMembersPerOrganization,
		&plan.IsPublic, &plan.IsArchived, &plan.SortOrder, &plan.CreatedAt, &plan.UpdatedAt,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return &Summary{Buckets: nil, TokensLeft: 0}, nil
		}
		return nil, err
	}

	rows, err := s.pool.Query(ctx, `
		SELECT tb.id, tb.bucket_type, tb.tokens_total, tb.tokens_used, tb.expires_at
		FROM token_balances tb
		LEFT JOIN subscriptions s ON s.id = tb.subscription_id
		WHERE tb.user_id = $1
		  AND tb.tokens_used < tb.tokens_total
		  AND (tb.expires_at IS NULL OR tb.expires_at > now())
		  AND (
		    tb.bucket_type = 'purchase'
		    OR (tb.bucket_type = 'plan' AND s.status = 'active')
		  )
		ORDER BY CASE tb.bucket_type WHEN 'plan' THEN 0 ELSE 1 END, tb.created_at ASC
	`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var buckets []BucketSummary
	var totalLeft int64
	for rows.Next() {
		var b BucketSummary
		if err := rows.Scan(&b.ID, &b.BucketType, &b.TokensTotal, &b.TokensUsed, &b.ExpiresAt); err != nil {
			return nil, err
		}
		b.TokensRemaining = b.TokensTotal - b.TokensUsed
		totalLeft += b.TokensRemaining
		buckets = append(buckets, b)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	var storageUsedBytes int64
	if err := s.pool.QueryRow(ctx, `
		SELECT COALESCE(SUM(byte_size), 0)::bigint
		FROM memory_stored_files
		WHERE user_id = $1`, userID).Scan(&storageUsedBytes); err != nil {
		return nil, err
	}
	return &Summary{
		Subscription:     &sub,
		Plan:             &plan,
		Buckets:          buckets,
		TokensLeft:       totalLeft,
		StorageUsedBytes: storageUsedBytes,
	}, nil
}

type SubscribeInput struct {
	PlanSlug string
}

func (s *Service) Subscribe(ctx context.Context, userID uuid.UUID, in SubscribeInput) error {
	slug := in.PlanSlug
	if slug == "" {
		return fmt.Errorf("plan_slug required")
	}
	var planID uuid.UUID
	var monthly int64
	err := s.pool.QueryRow(ctx, `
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
		  AND subscription_id IN (SELECT id FROM subscriptions WHERE user_id = $1 AND status = 'active')`,
		userID)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		UPDATE subscriptions SET status = 'canceled', updated_at = now()
		WHERE user_id = $1 AND status = 'active'`, userID)
	if err != nil {
		return err
	}
	start := time.Now().UTC()
	end := start.AddDate(0, 1, 0)
	var subID uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO subscriptions (user_id, plan_id, status, current_period_start, current_period_end)
		VALUES ($1, $2, 'active', $3, $4) RETURNING id`,
		userID, planID, start, end).Scan(&subID)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO token_balances (user_id, bucket_type, subscription_id, tokens_total, tokens_used, expires_at)
		VALUES ($1, 'plan', $2, $3, 0, $4)`,
		userID, subID, monthly, end)
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

type CancelInput struct {
	CancelAtPeriodEnd bool
}

func (s *Service) Cancel(ctx context.Context, userID uuid.UUID, in CancelInput) error {
	if in.CancelAtPeriodEnd {
		_, err := s.pool.Exec(ctx, `
			UPDATE subscriptions SET cancel_at_period_end = true, updated_at = now()
			WHERE user_id = $1 AND status = 'active'`, userID)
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
		WHERE user_id = $1 AND status = 'active'
		RETURNING id`, userID).Scan(&sid)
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
	       custom_models, priority_workers, support_level, organizations_enabled, max_organizations, max_members_per_organization, is_public, is_archived, sort_order, created_at, updated_at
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
	       custom_models, priority_workers, support_level, organizations_enabled, max_organizations, max_members_per_organization, is_public, is_archived, sort_order, created_at, updated_at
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
			&p.CustomModels, &p.PriorityWorkers, &p.SupportLevel, &p.OrganizationsEnabled, &p.MaxOrganizations, &p.MaxMembersPerOrganization,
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
		allowed_memory_types, gardener_enabled, organizations_enabled, max_organizations, max_members_per_organization, sort_order, is_public, is_archived)
	VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17) RETURNING id`,
		in.Name, in.Slug, in.PriceMonthlyUSD, in.PriceYearlyUSD, in.MaxInstances, in.MaxAgents, in.APIRequestsPerDay, in.MonthlyTokens, in.MaxStorageMB,
		in.AllowedMemoryTypes, in.GardenerEnabled, organizationsEnabled, maxOrganizations, maxMembers, in.SortOrder, in.IsPublic, in.IsArchived,
	).Scan(&id)
	return id, err
}

func (s *Service) AdminUpdatePlan(ctx context.Context, id uuid.UUID, in PlanUpsert) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE plans SET
			name = $2, slug = $3, price_monthly_rub = $4, price_yearly_rub = $5,
			max_instances = $6, max_agents = $7, api_requests_per_day = $8, monthly_tokens = $9, max_storage_mb = $10,
			allowed_memory_types = $11, gardener_enabled = $12,
			organizations_enabled = COALESCE($13, organizations_enabled), max_organizations = COALESCE($14, max_organizations),
			max_members_per_organization = COALESCE($15, max_members_per_organization),
			sort_order = $16, is_public = $17, is_archived = $18,
			updated_at = now()
		WHERE id = $1`,
		id, in.Name, in.Slug, in.PriceMonthlyUSD, in.PriceYearlyUSD, in.MaxInstances, in.MaxAgents, in.APIRequestsPerDay, in.MonthlyTokens, in.MaxStorageMB,
		in.AllowedMemoryTypes, in.GardenerEnabled, in.OrganizationsEnabled, in.MaxOrganizations, in.MaxMembersPerOrganization, in.SortOrder, in.IsPublic, in.IsArchived,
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
	PackageID     *uuid.UUID
	PlanID        *uuid.UUID
	AmountKopecks int
	Notes         string
}

func (s *Service) RecordManualPayment(ctx context.Context, in ManualPaymentInput) (uuid.UUID, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer tx.Rollback(ctx)
	payType := "manual"
	if in.PackageID != nil {
		payType = "token_package"
	}
	var payID uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO payments (user_id, type, amount_kopecks, currency, status, plan_id, package_id, notes, completed_at)
		VALUES ($1, $2, $3, 'USD', 'completed', $4, $5, $6, now())
		RETURNING id`,
		in.UserID, payType, in.AmountKopecks, in.PlanID, in.PackageID, nullIfEmpty(in.Notes),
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
			INSERT INTO token_balances (user_id, bucket_type, subscription_id, payment_id, tokens_total, tokens_used, expires_at)
			VALUES ($1, 'purchase', NULL, $2, $3, 0, NULL)`,
			in.UserID, payID, tok)
		if err != nil {
			return uuid.Nil, err
		}
	}
	return payID, tx.Commit(ctx)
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
	var priceUSD int
	var active bool
	err := s.pool.QueryRow(ctx, `SELECT price_rub, is_active FROM token_packages WHERE id = $1`, packageID).Scan(&priceUSD, &active)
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
		UserID:        userID,
		PackageID:     &pid,
		AmountKopecks: priceUSD * 100,
		Notes:         "Token package (dashboard purchase)",
	})
}

// MarshalMetadata helper for payments list - skip for MVP

func (s *Service) ListPaymentsUser(ctx context.Context, userID uuid.UUID, limit int) ([]paymentRow, error) {
	if limit <= 0 || limit > 200 {
		limit = 50
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, type, amount_kopecks, currency, status, created_at, completed_at, notes
		FROM payments WHERE user_id = $1 ORDER BY created_at DESC LIMIT $2`, userID, limit)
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
	UserID        uuid.UUID  `json:"user_id"`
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
		SELECT id, user_id, type, amount_kopecks, currency, status, created_at, completed_at, notes
		FROM payments ORDER BY created_at DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []paymentAdminRow
	for rows.Next() {
		var r paymentAdminRow
		if err := rows.Scan(&r.ID, &r.UserID, &r.Type, &r.AmountKopecks, &r.Currency, &r.Status, &r.CreatedAt, &r.CompletedAt, &r.Notes); err != nil {
			return nil, err
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// AdminGrantTokens adds a purchase bucket funded by a completed manual payment (no package catalog row).
func (s *Service) AdminGrantTokens(ctx context.Context, userID uuid.UUID, tokens int64, notes string) (uuid.UUID, error) {
	if tokens <= 0 {
		return uuid.Nil, fmt.Errorf("tokens must be positive")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer tx.Rollback(ctx)
	var payID uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO payments (user_id, type, amount_kopecks, currency, status, notes, completed_at)
		VALUES ($1, 'manual', 0, 'USD', 'completed', $2, now())
		RETURNING id`,
		userID, nullIfEmpty(notes),
	).Scan(&payID)
	if err != nil {
		return uuid.Nil, err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO token_balances (user_id, bucket_type, subscription_id, payment_id, tokens_total, tokens_used, expires_at)
		VALUES ($1, 'purchase', NULL, $2, $3, 0, NULL)`,
		userID, payID, tokens,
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
