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
	ProxyID            *uuid.UUID
}

type LLMRoute struct {
	ScopeType          string     `json:"scope_type"`
	ScopeID            *uuid.UUID `json:"scope_id,omitempty"`
	Operation          string     `json:"operation"`
	ProviderID         uuid.UUID  `json:"provider_id"`
	ModelID            uuid.UUID  `json:"model_id"`
	FallbackProviderID *uuid.UUID `json:"fallback_provider_id,omitempty"`
	FallbackModelID    *uuid.UUID `json:"fallback_model_id,omitempty"`
	ProxyID            *uuid.UUID `json:"proxy_id,omitempty"`
	Enabled            bool       `json:"enabled"`
}

func (r *LLMProviderRegistryRepo) SaveRoute(ctx context.Context, input LLMRouteInput) error {
	if !llm.Operation(strings.TrimSpace(input.Operation)).Valid() {
		return errors.New("unsupported LLM operation")
	}
	if input.ProviderID == uuid.Nil || input.ModelID == uuid.Nil {
		return errors.New("provider_id and model_id are required")
	}
	_, err := r.pool.Exec(ctx, `INSERT INTO llm_model_routing(scope_type, scope_id, operation, provider_id, model_id, fallback_provider_id, fallback_model_id, proxy_id, updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT(scope_type,scope_id,operation) DO UPDATE SET provider_id=EXCLUDED.provider_id, model_id=EXCLUDED.model_id, fallback_provider_id=EXCLUDED.fallback_provider_id, fallback_model_id=EXCLUDED.fallback_model_id, proxy_id=EXCLUDED.proxy_id, enabled=true, updated_at=now()`, input.ScopeType, input.ScopeID, strings.TrimSpace(input.Operation), input.ProviderID, input.ModelID, input.FallbackProviderID, input.FallbackModelID, input.ProxyID)
	return err
}

func (r *LLMProviderRegistryRepo) GetRouteForTest(ctx context.Context, scopeType string, scopeID *uuid.UUID, operation string) (*ResolvedLLMRoute, error) {
	if !llm.Operation(strings.TrimSpace(operation)).Valid() {
		return nil, errors.New("unsupported LLM operation")
	}
	var route ResolvedLLMRoute
	var routeScopeID *uuid.UUID
	var raw []byte
	err := r.pool.QueryRow(ctx, `
		SELECT r.scope_type, r.scope_id, r.operation,
		       p.id, p.provider_type, p.base_url, p.auth_config_enc, r.proxy_id,
		       m.id, m.model_id, m.capabilities, m.embedding_dimensions,
		       p.enabled, m.enabled
		FROM llm_model_routing r
		JOIN llm_provider_configs p ON p.id=r.provider_id
		JOIN llm_models m ON m.id=r.model_id AND m.provider_id=p.id
		WHERE r.scope_type=$1 AND r.scope_id IS NOT DISTINCT FROM $2
		  AND r.operation=$3 AND r.enabled`, scopeType, scopeID, strings.TrimSpace(operation)).Scan(
		&route.ScopeType, &routeScopeID, &route.Operation,
		&route.ProviderID, &route.ProviderType, &route.BaseURL, &route.AuthConfigEnc, &route.ProxyID,
		&route.ModelID, &route.Model, &raw, &route.EmbeddingDimensions,
		&route.ProviderEnabled, &route.ModelEnabled)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	route.ScopeID = routeScopeID
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &route.Capabilities); err != nil {
			return nil, errors.New("invalid model capabilities")
		}
	}
	return &route, nil
}

func (r *LLMProviderRegistryRepo) ListRoutes(ctx context.Context, scopeType string, scopeID *uuid.UUID) ([]LLMRoute, error) {
	rows, err := r.pool.Query(ctx, `SELECT scope_type, scope_id, operation, provider_id, model_id, fallback_provider_id, fallback_model_id, proxy_id, enabled FROM llm_model_routing WHERE scope_type=$1 AND scope_id IS NOT DISTINCT FROM $2 ORDER BY operation`, scopeType, scopeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]LLMRoute, 0)
	for rows.Next() {
		var item LLMRoute
		if err := rows.Scan(&item.ScopeType, &item.ScopeID, &item.Operation, &item.ProviderID, &item.ModelID, &item.FallbackProviderID, &item.FallbackModelID, &item.ProxyID, &item.Enabled); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *LLMProviderRegistryRepo) DeleteRoute(ctx context.Context, scopeType string, scopeID *uuid.UUID, operation string) error {
	if !llm.Operation(strings.TrimSpace(operation)).Valid() {
		return errors.New("unsupported LLM operation")
	}
	_, err := r.pool.Exec(ctx, `DELETE FROM llm_model_routing WHERE scope_type=$1 AND scope_id IS NOT DISTINCT FROM $2 AND operation=$3`, scopeType, scopeID, strings.TrimSpace(operation))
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
		       p.id, p.provider_type, p.base_url, p.auth_config_enc, r.proxy_id,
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
