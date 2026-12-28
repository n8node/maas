package repository

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/llm"
)

type ResolvedLLMRoute struct {
	ScopeType           string
	ScopeID             *uuid.UUID
	Operation           string
	ProviderID          uuid.UUID
	ProviderType        string
	BaseURL             string
	AuthConfigEnc       []byte
	ProxyID             *uuid.UUID
	ModelID             uuid.UUID
	Model               string
	Capabilities        []llm.Capability
	EmbeddingDimensions *int
	ProviderEnabled     bool
	ModelEnabled        bool
}

type LLMRouteInput struct {
	ScopeType          string
	ScopeID            *uuid.UUID
	Operation          string
	ProviderID         uuid.UUID
	ModelID            uuid.UUID
	FallbackProviderID *uuid.UUID
	FallbackModelID    *uuid.UUID
}

func (r *LLMProviderRegistryRepo) SaveRoute(ctx context.Context, input LLMRouteInput) error {
	if !llm.Operation(strings.TrimSpace(input.Operation)).Valid() {
		return errors.New("unsupported LLM operation")
	}
	_, err := r.pool.Exec(ctx, `INSERT INTO llm_model_routing(scope_type, scope_id, operation, provider_id, model_id, fallback_provider_id, fallback_model_id, updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,now()) ON CONFLICT(scope_type,scope_id,operation) DO UPDATE SET provider_id=EXCLUDED.provider_id, model_id=EXCLUDED.model_id, fallback_provider_id=EXCLUDED.fallback_provider_id, fallback_model_id=EXCLUDED.fallback_model_id, enabled=true, updated_at=now()`, input.ScopeType, input.ScopeID, strings.TrimSpace(input.Operation), input.ProviderID, input.ModelID, input.FallbackProviderID, input.FallbackModelID)
	return err
}

func (r *LLMProviderRegistryRepo) ResolveRoute(ctx context.Context, userID uuid.UUID, organizationID *uuid.UUID, operation string) (*ResolvedLLMRoute, error) {
	op := strings.TrimSpace(operation)
	if !llm.Operation(op).Valid() {
		return nil, errors.New("unsupported LLM operation")
	}
	var route ResolvedLLMRoute
	var raw []byte
	var scopeID *uuid.UUID
	args := []any{op, userID}
	organizationClause := ""
	if organizationID != nil {
		organizationClause = " OR (r.scope_type='organization' AND r.scope_id=$3)"
		args = append(args, *organizationID)
	}
	err := r.pool.QueryRow(ctx, `
		SELECT r.scope_type, r.scope_id, r.operation,
		       p.id, p.provider_type, p.base_url, p.auth_config_enc, p.proxy_id,
		       m.id, m.model_id, m.capabilities, m.embedding_dimensions,
		       p.enabled, m.enabled
		FROM llm_model_routing r
		JOIN llm_provider_configs p ON p.id=r.provider_id
		JOIN llm_models m ON m.id=r.model_id
		WHERE r.enabled AND r.operation=$1 AND (
		      (r.scope_type='user' AND r.scope_id=$2)`+organizationClause+`
		      OR (r.scope_type='platform' AND r.scope_id IS NULL)
		)
		ORDER BY CASE WHEN r.scope_type='user' THEN 0 WHEN r.scope_type='organization' THEN 1 ELSE 2 END
		LIMIT 1`, args...).Scan(&route.ScopeType, &scopeID, &route.Operation, &route.ProviderID, &route.ProviderType, &route.BaseURL, &route.AuthConfigEnc, &route.ProxyID, &route.ModelID, &route.Model, &raw, &route.EmbeddingDimensions, &route.ProviderEnabled, &route.ModelEnabled)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	route.ScopeID = scopeID
	if len(raw) > 0 {
		_ = json.Unmarshal(raw, &route.Capabilities)
	}
	if !route.ProviderEnabled || !route.ModelEnabled {
		return nil, nil
	}
	return &route, nil
}
