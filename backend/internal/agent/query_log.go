package agent

import (
	"context"

	"github.com/google/uuid"
)

func (s *Service) recordAgentQuery(ctx context.Context, userID, agentID uuid.UUID, tokensUsed int64, mergeStrategy string, synthesized bool) {
	if s.pool == nil {
		return
	}
	_, _ = s.pool.Exec(ctx, `
		INSERT INTO agent_query_events (user_id, agent_id, tokens_used, merge_strategy, synthesized)
		VALUES ($1, $2, $3, $4, $5)`,
		userID, agentID, tokensUsed, mergeStrategy, synthesized)
}

// agentQueryCounts returns unified query counts for dashboard (same user as agent owner).
func (s *Service) agentQueryCounts(ctx context.Context, userID, agentID uuid.UUID) (last24h, last7d int64, err error) {
	err = s.pool.QueryRow(ctx, `
		SELECT
			COUNT(*) FILTER (WHERE created_at >= now() - interval '24 hours'),
			COUNT(*) FILTER (WHERE created_at >= now() - interval '7 days')
		FROM agent_query_events
		WHERE agent_id = $1 AND user_id = $2`,
		agentID, userID,
	).Scan(&last24h, &last7d)
	return last24h, last7d, err
}
