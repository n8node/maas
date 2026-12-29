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

type LLMProxySecret struct {
	Username  []byte
	Password  []byte
	URLs      []byte
	ActiveURL []byte
}

func (r *LLMProviderRegistryRepo) CreateProxy(ctx context.Context, scopeType string, scopeID *uuid.UUID, displayName, protocol, host string, port int, usernameEnc, passwordEnc, urlsEnc, activeEnc []byte, autoFailover bool) (*LLMProxy, error) {
	var item LLMProxy
	err := r.pool.QueryRow(ctx, `INSERT INTO llm_proxies(scope_type, scope_id, display_name, protocol, host, port, username_enc, password_enc, proxy_urls_enc, active_url_enc, auto_failover) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id, scope_type, scope_id, display_name, protocol, host, port, enabled, auto_failover, last_check_ok, last_check_message, last_checked_at`, scopeType, scopeID, displayName, protocol, host, port, usernameEnc, passwordEnc, urlsEnc, activeEnc, autoFailover).Scan(&item.ID, &item.ScopeType, &item.ScopeID, &item.DisplayName, &item.Protocol, &item.Host, &item.Port, &item.Enabled, &item.AutoFailover, &item.LastCheckOK, &item.LastCheckMessage, &item.LastCheckedAt)
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *LLMProviderRegistryRepo) UpdateProxy(ctx context.Context, id uuid.UUID, displayName, protocol, host string, port int, enabled bool, usernameEnc, passwordEnc, urlsEnc, activeEnc []byte, autoFailover bool) (*LLMProxy, error) {
	var item LLMProxy
	err := r.pool.QueryRow(ctx, `UPDATE llm_proxies SET display_name=$2, protocol=$3, host=$4, port=$5, enabled=$6, username_enc=COALESCE($7, username_enc), password_enc=COALESCE($8, password_enc), proxy_urls_enc=COALESCE($9, proxy_urls_enc), active_url_enc=COALESCE($10, active_url_enc), auto_failover=$11, updated_at=now() WHERE id=$1 RETURNING id, scope_type, scope_id, display_name, protocol, host, port, enabled, auto_failover, last_check_ok, last_check_message, last_checked_at`, id, displayName, protocol, host, port, enabled, usernameEnc, passwordEnc, urlsEnc, activeEnc, autoFailover).Scan(&item.ID, &item.ScopeType, &item.ScopeID, &item.DisplayName, &item.Protocol, &item.Host, &item.Port, &item.Enabled, &item.AutoFailover, &item.LastCheckOK, &item.LastCheckMessage, &item.LastCheckedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *LLMProviderRegistryRepo) DeleteProxy(ctx context.Context, id uuid.UUID) error {
	_, err := r.pool.Exec(ctx, `DELETE FROM llm_proxies WHERE id=$1`, id)
	return err
}

func (r *LLMProviderRegistryRepo) SaveProxyCheck(ctx context.Context, id uuid.UUID, ok bool, message string) error {
	_, err := r.pool.Exec(ctx, `UPDATE llm_proxies SET last_check_ok=$2, last_check_message=$3, last_checked_at=now(), updated_at=now() WHERE id=$1`, id, ok, message)
	return err
}

func (r *LLMProviderRegistryRepo) ListProxies(ctx context.Context, scopeType string, scopeID *uuid.UUID) ([]LLMProxy, error) {
	rows, err := r.pool.Query(ctx, `SELECT id, scope_type, scope_id, display_name, protocol, host, port, enabled, auto_failover, last_check_ok, last_check_message, last_checked_at FROM llm_proxies WHERE scope_type=$1 AND scope_id IS NOT DISTINCT FROM $2 ORDER BY display_name, id`, scopeType, scopeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]LLMProxy, 0)
	for rows.Next() {
		var item LLMProxy
		if err := rows.Scan(&item.ID, &item.ScopeType, &item.ScopeID, &item.DisplayName, &item.Protocol, &item.Host, &item.Port, &item.Enabled, &item.AutoFailover, &item.LastCheckOK, &item.LastCheckMessage, &item.LastCheckedAt); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *LLMProviderRegistryRepo) GetProxy(ctx context.Context, id uuid.UUID) (*LLMProxy, LLMProxySecret, error) {
	var item LLMProxy
	var secret LLMProxySecret
	err := r.pool.QueryRow(ctx, `SELECT id, scope_type, scope_id, display_name, protocol, host, port, username_enc, password_enc, proxy_urls_enc, active_url_enc, enabled, auto_failover, last_check_ok, last_check_message, last_checked_at FROM llm_proxies WHERE id=$1`, id).Scan(&item.ID, &item.ScopeType, &item.ScopeID, &item.DisplayName, &item.Protocol, &item.Host, &item.Port, &secret.Username, &secret.Password, &secret.URLs, &secret.ActiveURL, &item.Enabled, &item.AutoFailover, &item.LastCheckOK, &item.LastCheckMessage, &item.LastCheckedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, secret, nil
	}
	return &item, secret, err
}

func (r *LLMProviderRegistryRepo) SaveDiscoveredModels(ctx context.Context, providerID uuid.UUID, modelIDs []string, capabilities []llm.Capability) error {
	models := make([]llm.DiscoveredModel, 0, len(modelIDs))
	for _, modelID := range modelIDs {
		models = append(models, llm.DiscoveredModel{ID: modelID, Capabilities: capabilities})
	}
	return r.SaveDiscoveredModelDetails(ctx, providerID, models)
}

func (r *LLMProviderRegistryRepo) SaveDiscoveredModelDetails(ctx context.Context, providerID uuid.UUID, models []llm.DiscoveredModel) error {
	for _, model := range models {
		modelID := strings.TrimSpace(model.ID)
		if modelID == "" {
			continue
		}
		raw, err := json.Marshal(model.Capabilities)
		if err != nil {
			return err
		}
		if _, err := r.pool.Exec(ctx, `INSERT INTO llm_models(provider_id, model_id, display_name, capabilities, embedding_dimensions, manual, updated_at) VALUES($1,$2,$2,$3,$4,false,now()) ON CONFLICT(provider_id,model_id) DO UPDATE SET capabilities=EXCLUDED.capabilities, embedding_dimensions=COALESCE(EXCLUDED.embedding_dimensions, llm_models.embedding_dimensions), manual=false, updated_at=now()`, providerID, modelID, raw, model.EmbeddingDimensions); err != nil {
			return err
		}
	}
	return nil
}

func (r *LLMProviderRegistryRepo) SaveDiscoveredModelsLegacy(ctx context.Context, providerID uuid.UUID, modelIDs []string, capabilities []llm.Capability) error {
	raw, err := json.Marshal(capabilities)
	if err != nil {
		return err
	}
	for _, modelID := range modelIDs {
		modelID = strings.TrimSpace(modelID)
		if modelID == "" {
			continue
		}
		if _, err := r.pool.Exec(ctx, `INSERT INTO llm_models(provider_id, model_id, display_name, capabilities, manual, updated_at) VALUES($1,$2,$2,$3,false,now()) ON CONFLICT(provider_id,model_id) DO UPDATE SET capabilities=EXCLUDED.capabilities, manual=false, updated_at=now()`, providerID, modelID, raw); err != nil {
			return err
		}
	}
	return nil
}

func (r *LLMProviderRegistryRepo) CanAccessProxy(ctx context.Context, proxyID, userID uuid.UUID, role string) bool {
	var scopeType string
	var scopeID *uuid.UUID
	if err := r.pool.QueryRow(ctx, `SELECT scope_type, scope_id FROM llm_proxies WHERE id=$1`, proxyID).Scan(&scopeType, &scopeID); err != nil {
		return false
	}
	if scopeType == "platform" {
		return role == "superadmin"
	}
	if scopeType == "user" {
		return scopeID != nil && *scopeID == userID
	}
	return scopeID != nil && (role == "superadmin" || r.IsOrganizationAdmin(ctx, *scopeID, userID))
}

func (r *LLMProviderRegistryRepo) DeleteProvider(ctx context.Context, id uuid.UUID) error {
	_, err := r.pool.Exec(ctx, `DELETE FROM llm_provider_configs WHERE id=$1`, id)
	return err
}
