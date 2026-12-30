package repository

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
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
	operation := strings.TrimSpace(input.Operation)
	if !llm.Operation(operation).Valid() {
		return errors.New("unsupported LLM operation")
	}
	if input.ProviderID == uuid.Nil || input.ModelID == uuid.Nil {
		return errors.New("provider_id and model_id are required")
	}
	if input.ScopeType != "user" && input.ScopeType != "organization" && input.ScopeType != "platform" {
		return errors.New("unsupported routing scope")
	}
	if input.ScopeType == "platform" && input.ScopeID != nil || input.ScopeType != "platform" && input.ScopeID == nil {
		return errors.New("invalid routing scope id")
	}
	validatePair := func(providerID, modelID uuid.UUID) error {
		var providerEnabled bool
		var modelEnabled bool
		var raw []byte
		var dimensions *int
		err := r.pool.QueryRow(ctx, `SELECT p.enabled, m.enabled, m.capabilities, m.embedding_dimensions FROM llm_provider_configs p JOIN llm_models m ON m.id=$2 AND m.provider_id=p.id WHERE p.id=$1 AND p.scope_type=$3 AND p.scope_id IS NOT DISTINCT FROM $4`, providerID, modelID, input.ScopeType, input.ScopeID).Scan(&providerEnabled, &modelEnabled, &raw, &dimensions)
		if errors.Is(err, pgx.ErrNoRows) {
			return errors.New("model does not belong to provider")
		}
		if err != nil {
			return err
		}
		var capabilities []llm.Capability
		if len(raw) > 0 {
			if err := json.Unmarshal(raw, &capabilities); err != nil {
				return errors.New("invalid model capability metadata")
			}
		}
		if err := llm.ValidateRouting(operation, capabilities); err != nil {
			return err
		}
		if !providerEnabled || !modelEnabled {
			return errors.New("provider and model must be enabled")
		}
		return nil
	}
	if err := validatePair(input.ProviderID, input.ModelID); err != nil {
		return err
	}
	if (input.FallbackProviderID == nil) != (input.FallbackModelID == nil) {
		return errors.New("fallback_provider_id and fallback_model_id must be provided together")
	}
	if input.FallbackProviderID != nil && input.FallbackModelID != nil {
		if err := validatePair(*input.FallbackProviderID, *input.FallbackModelID); err != nil {
			return fmt.Errorf("invalid fallback route: %w", err)
		}
	}
	if input.ProxyID != nil {
		var proxyEnabled bool
		err := r.pool.QueryRow(ctx, `SELECT enabled FROM llm_proxies WHERE id=$1 AND scope_type=$2 AND scope_id IS NOT DISTINCT FROM $3`, *input.ProxyID, input.ScopeType, input.ScopeID).Scan(&proxyEnabled)
		if errors.Is(err, pgx.ErrNoRows) {
			return errors.New("proxy does not belong to selected scope")
		}
		if err != nil {
			return err
		}
		if !proxyEnabled {
			return errors.New("proxy must be enabled")
		}
	}
	_, err := r.pool.Exec(ctx, `INSERT INTO llm_model_routing(scope_type, scope_id, operation, provider_id, model_id, fallback_provider_id, fallback_model_id, proxy_id, updated_at) VALUES($1,$2,$3,$4,$5,$6,$7,$8,now()) ON CONFLICT(scope_type, (COALESCE(scope_id, '00000000-0000-0000-0000-000000000000'::uuid)), operation) DO UPDATE SET provider_id=EXCLUDED.provider_id, model_id=EXCLUDED.model_id, fallback_provider_id=EXCLUDED.fallback_provider_id, fallback_model_id=EXCLUDED.fallback_model_id, proxy_id=EXCLUDED.proxy_id, enabled=true, updated_at=now()`, input.ScopeType, input.ScopeID, operation, input.ProviderID, input.ModelID, input.FallbackProviderID, input.FallbackModelID, input.ProxyID)
	return err
}

func (r *LLMProviderRegistryRepo) GetRouteCandidateForTest(ctx context.Context, scopeType string, scopeID *uuid.UUID, operation string, providerID, modelID uuid.UUID) (*ResolvedLLMRoute, error) {
	return r.GetRouteCandidateForTestWithProxy(ctx, scopeType, scopeID, operation, providerID, modelID, nil)
}

func (r *LLMProviderRegistryRepo) GetRouteCandidateForTestWithProxy(ctx context.Context, scopeType string, scopeID *uuid.UUID, operation string, providerID, modelID uuid.UUID, proxyID *uuid.UUID) (*ResolvedLLMRoute, error) {
	operation = strings.TrimSpace(operation)
	if !llm.Operation(operation).Valid() {
		return nil, errors.New("unsupported LLM operation")
	}
	if providerID == uuid.Nil || modelID == uuid.Nil {
		return nil, errors.New("provider_id and model_id are required")
	}
	var route ResolvedLLMRoute
	var raw []byte
	err := r.pool.QueryRow(ctx, `
		SELECT p.scope_type, p.scope_id, $5,
		       p.id, p.provider_type, p.base_url, p.auth_config_enc, $6,
		       m.id, m.model_id, m.capabilities, m.embedding_dimensions,
		       p.enabled, m.enabled
		FROM llm_provider_configs p
		JOIN llm_models m ON m.provider_id=p.id AND m.id=$4
		WHERE p.scope_type=$1 AND p.scope_id IS NOT DISTINCT FROM $2 AND p.id=$3`,
		scopeType, scopeID, providerID, modelID, operation, proxyID).Scan(
		&route.ScopeType, &route.ScopeID, &route.Operation,
		&route.ProviderID, &route.ProviderType, &route.BaseURL, &route.AuthConfigEnc, &route.ProxyID,
		&route.ModelID, &route.Model, &raw, &route.EmbeddingDimensions,
		&route.ProviderEnabled, &route.ModelEnabled)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	if len(raw) > 0 {
		if err := json.Unmarshal(raw, &route.Capabilities); err != nil {
			return nil, errors.New("invalid model capabilities")
		}
	}
	return &route, nil
}

func (r *LLMProviderRegistryRepo) GetRouteForTest(ctx context.Context, scopeType string, scopeID *uuid.UUID, operation string) (*ResolvedLLMRoute, error) {
	if !llm.Operation(strings.TrimSpace(operation)).Valid() {
		return nil, errors.New("unsupported LLM operation")
	}
	return r.getRouteForTest(ctx, `TRUE`, []any{scopeType, scopeID, strings.TrimSpace(operation)})
}

func (r *LLMProviderRegistryRepo) getRouteForTest(ctx context.Context, candidateWhere string, args []any) (*ResolvedLLMRoute, error) {
	var route ResolvedLLMRoute
	var routeScopeID *uuid.UUID
	var raw []byte
	query := `
		SELECT r.scope_type, r.scope_id, r.operation,
		       p.id, p.provider_type, p.base_url, p.auth_config_enc, r.proxy_id,
		       m.id, m.model_id, m.capabilities, m.embedding_dimensions,
		       p.enabled, m.enabled
		FROM llm_model_routing r
		JOIN llm_provider_configs p ON p.id=r.provider_id
		JOIN llm_models m ON m.id=r.model_id AND m.provider_id=p.id
		WHERE r.scope_type=$1 AND r.scope_id IS NOT DISTINCT FROM $2
		  AND r.operation=$3 AND r.enabled AND ` + candidateWhere
	err := r.pool.QueryRow(ctx, query, args...).Scan(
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

func (r *LLMProviderRegistryRepo) RouteConfigured(ctx context.Context, userID uuid.UUID, organizationID *uuid.UUID, operation, mode string) (bool, error) {
	op := strings.TrimSpace(operation)
	if !llm.Operation(op).Valid() {
		return false, errors.New("unsupported LLM operation")
	}
	args := []any{op}
	scopeClause := "r.scope_type='platform' AND r.scope_id IS NULL"
	if organizationID != nil {
		scopeClause = "(r.scope_type='organization' AND r.scope_id=$2) OR (r.scope_type='platform' AND r.scope_id IS NULL)"
		args = append(args, *organizationID)
	} else if mode == "registry" {
		scopeClause = "r.scope_type='user' AND r.scope_id=$2"
		args = append(args, userID)
	}
	var configured bool
	err := r.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM llm_model_routing r WHERE r.operation=$1 AND (`+scopeClause+`))`, args...).Scan(&configured)
	return configured, err
}

func (r *LLMProviderRegistryRepo) ResolveRoute(ctx context.Context, userID uuid.UUID, organizationID *uuid.UUID, operation, mode string) (*ResolvedLLMRoute, error) {
	op := strings.TrimSpace(operation)
	if !llm.Operation(op).Valid() {
		return nil, errors.New("unsupported LLM operation")
	}
	var route ResolvedLLMRoute
	var raw []byte
	var scopeID *uuid.UUID
	args := []any{op}
	scopeClause := "r.scope_type='platform' AND r.scope_id IS NULL"
	order := "r.scope_type"
	if organizationID != nil {
		scopeClause = "(r.scope_type='organization' AND r.scope_id=$2) OR (" + scopeClause + ")"
		args = append(args, *organizationID)
		order = "CASE WHEN r.scope_type='organization' THEN 0 ELSE 1 END"
	} else if mode == "registry" {
		scopeClause = "r.scope_type='user' AND r.scope_id=$2"
		args = append(args, userID)
	}
	err := r.pool.QueryRow(ctx, `
		SELECT r.scope_type, r.scope_id, r.operation,
		       p.id, p.provider_type, p.base_url, p.auth_config_enc, r.proxy_id,
		       m.id, m.model_id, m.capabilities, m.embedding_dimensions,
		       p.enabled, m.enabled
		FROM llm_model_routing r
		JOIN llm_provider_configs p ON p.id=r.provider_id
		JOIN llm_models m ON m.id=r.model_id
		WHERE r.enabled AND r.operation=$1 AND (`+scopeClause+`)
		ORDER BY `+order+`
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
	if err := llm.ValidateRouting(op, route.Capabilities); err != nil {
		return nil, err
	}
	return &route, nil
}
