package repository

import (
	"context"
	"encoding/json"
	"errors"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
)

func (r *LLMProviderRegistryRepo) ResolveExplicitFallback(ctx context.Context, userID uuid.UUID, organizationID *uuid.UUID, operation string) (*ResolvedLLMRoute, error) {
	args := []any{operation, userID}
	org := ""
	if organizationID != nil {
		org = " OR (r.scope_type='organization' AND r.scope_id=$3)"
		args = append(args, *organizationID)
	}
	var out ResolvedLLMRoute
	var scopeID *uuid.UUID
	var raw []byte
	err := r.pool.QueryRow(ctx, `SELECT r.scope_type,r.scope_id,r.operation,p.id,p.provider_type,p.base_url,p.auth_config_enc,r.proxy_id,m.id,m.model_id,m.capabilities,m.embedding_dimensions,p.enabled,m.enabled FROM llm_model_routing r JOIN llm_provider_configs p ON p.id=r.fallback_provider_id JOIN llm_models m ON m.id=r.fallback_model_id WHERE r.enabled AND r.operation=$1 AND ((r.scope_type='user' AND r.scope_id=$2)`+org+` OR (r.scope_type='platform' AND r.scope_id IS NULL)) ORDER BY CASE WHEN r.scope_type='user' THEN 0 WHEN r.scope_type='organization' THEN 1 ELSE 2 END LIMIT 1`, args...).Scan(&out.ScopeType, &scopeID, &out.Operation, &out.ProviderID, &out.ProviderType, &out.BaseURL, &out.AuthConfigEnc, &out.ProxyID, &out.ModelID, &out.Model, &raw, &out.EmbeddingDimensions, &out.ProviderEnabled, &out.ModelEnabled)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	out.ScopeID = scopeID
	_ = json.Unmarshal(raw, &out.Capabilities)
	if !out.ProviderEnabled || !out.ModelEnabled {
		return nil, nil
	}
	return &out, nil
}
