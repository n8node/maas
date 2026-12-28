package repository

import (
	"context"

	"github.com/google/uuid"
)

func (r *LLMProviderRegistryRepo) UserPersonalProxyAllowed(ctx context.Context, userID uuid.UUID) (bool, error) {
	var allowed bool
	err := r.pool.QueryRow(ctx, `SELECT COALESCE(p.personal_proxy_enabled, false) FROM subscriptions s JOIN plans p ON p.id=s.plan_id WHERE s.owner_type='user' AND s.owner_id=$1 AND s.status='active' AND p.is_archived=false ORDER BY s.created_at DESC LIMIT 1`, userID).Scan(&allowed)
	return allowed, err
}
