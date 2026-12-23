package agent

import (
	"context"

	"github.com/google/uuid"
)

func (s *Service) recordAgentQuery(ctx context.Context, userID, agentID uuid.UUID, tokensUsed int64, mergeStrategy string, synthesized bool) {
	if s.pool == nil {
		return
	}
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	_, _ = s.pool.Exec(ctx, `
		INSERT INTO agent_query_events (user_id, agent_id, tokens_used, merge_strategy, synthesized, owner_type, owner_id, actor_user_id)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
		userID, agentID, tokensUsed, mergeStrategy, synthesized, ownerType, ownerID, organizationActor(ctx))
}

// agentQueryCounts returns unified query counts for dashboard (same user as agent owner).
func (s *Service) agentQueryCounts(ctx context.Context, userID, agentID uuid.UUID) (last24h, last7d int64, err error) {
	ownerType, ownerID := workspaceAgentOwner(ctx, userID)
	err = s.pool.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE created_at >= now() - interval '24 hours'),
			COUNT(*) FILTER (WHERE created_at >= now() - interval '7 days')
		FROM agent_query_events
		WHERE agent_id = $1 AND owner_type = $2 AND owner_id = $3`,
		agentID, ownerType, ownerID,
	).Scan(&last24h, &last7d)
	return last24h, last7d, err
}
