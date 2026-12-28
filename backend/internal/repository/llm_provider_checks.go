package repository

import (
	"context"
	"github.com/google/uuid"
)

func (r *LLMProviderRegistryRepo) SaveProviderCheck(ctx context.Context, id uuid.UUID, ok bool, message string, latency int) error {
	_, err := r.pool.Exec(ctx, `UPDATE llm_provider_configs SET last_check_ok=$2, last_check_message=$3, last_check_latency_ms=$4, last_checked_at=now(), updated_at=now() WHERE id=$1`, id, ok, message, latency)
	return err
}
