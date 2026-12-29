package repository

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/llm"
)

type LLMProviderConfig struct {
	ID                 uuid.UUID  `json:"id"`
	ScopeType          string     `json:"scope_type"`
	ScopeID            *uuid.UUID `json:"scope_id,omitempty"`
	DisplayName        string     `json:"display_name"`
	ProviderType       string     `json:"provider_type"`
	BaseURL            string     `json:"base_url"`
	Enabled            bool       `json:"enabled"`
	ProxyID            *uuid.UUID `json:"proxy_id,omitempty"`
	HasCredentials     bool       `json:"has_credentials"`
	LastCheckOK        *bool      `json:"last_check_ok,omitempty"`
	LastCheckMessage   string     `json:"last_check_message,omitempty"`
	LastCheckLatencyMS *int       `json:"last_check_latency_ms,omitempty"`
	LastCheckedAt      *time.Time `json:"last_checked_at,omitempty"`
	CreatedAt          time.Time  `json:"created_at"`
	UpdatedAt          time.Time  `json:"updated_at"`
}

type LLMModel struct {
	ID                  uuid.UUID        `json:"id"`
	ProviderID          uuid.UUID        `json:"provider_id"`
	ModelID             string           `json:"model_id"`
	DisplayName         string           `json:"display_name"`
	Capabilities        []llm.Capability `json:"capabilities"`
	ContextWindow       *int64           `json:"context_window,omitempty"`
	EmbeddingDimensions *int             `json:"embedding_dimensions,omitempty"`
	Enabled             bool             `json:"enabled"`
	Manual              bool             `json:"manual"`
	LastCheckOK         *bool            `json:"last_check_ok,omitempty"`
	LastCheckedAt       *time.Time       `json:"last_checked_at,omitempty"`
}

type LLMProxy struct {
	ID               uuid.UUID  `json:"id"`
	ScopeType        string     `json:"scope_type"`
	ScopeID          *uuid.UUID `json:"scope_id,omitempty"`
	DisplayName      string     `json:"display_name"`
	Protocol         string     `json:"protocol"`
	Host             string     `json:"host"`
	Port             int        `json:"port"`
	Enabled          bool       `json:"enabled"`
	AutoFailover     bool       `json:"auto_failover"`
	ProxyURLs        []string   `json:"proxy_urls,omitempty"`
	ActiveURL        string     `json:"active_url,omitempty"`
	LastCheckOK      *bool      `json:"last_check_ok,omitempty"`
	LastCheckMessage string     `json:"last_check_message,omitempty"`
	LastCheckedAt    *time.Time `json:"last_checked_at,omitempty"`
}

type LLMProviderRegistryRepo struct{ pool *pgxpool.Pool }

func NewLLMProviderRegistryRepo(pool *pgxpool.Pool) *LLMProviderRegistryRepo {
	return &LLMProviderRegistryRepo{pool: pool}
}

func (r *LLMProviderRegistryRepo) ListProviders(ctx context.Context, scopeType string, scopeID *uuid.UUID) ([]LLMProviderConfig, error) {
	rows, err := r.pool.Query(ctx, `SELECT id, scope_type, scope_id, display_name, provider_type, base_url, enabled, proxy_id, (auth_config_enc IS NOT NULL), last_check_ok, last_check_message, last_check_latency_ms, last_checked_at, created_at, updated_at FROM llm_provider_configs WHERE scope_type=$1 AND scope_id IS NOT DISTINCT FROM $2 ORDER BY display_name, id`, scopeType, scopeID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]LLMProviderConfig, 0)
	for rows.Next() {
		var item LLMProviderConfig
		if err := rows.Scan(&item.ID, &item.ScopeType, &item.ScopeID, &item.DisplayName, &item.ProviderType, &item.BaseURL, &item.Enabled, &item.ProxyID, &item.HasCredentials, &item.LastCheckOK, &item.LastCheckMessage, &item.LastCheckLatencyMS, &item.LastCheckedAt, &item.CreatedAt, &item.UpdatedAt); err != nil {
			return nil, err
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *LLMProviderRegistryRepo) IsOrganizationAdmin(ctx context.Context, organizationID, userID uuid.UUID) bool {
	var role string
	err := r.pool.QueryRow(ctx, `SELECT role FROM organization_members WHERE organization_id=$1 AND user_id=$2`, organizationID, userID).Scan(&role)
	return err == nil && (role == "owner" || role == "admin")
}

func (r *LLMProviderRegistryRepo) CanAccessProvider(ctx context.Context, providerID, userID uuid.UUID, role string) bool {
	var scopeType string
	var scopeID *uuid.UUID
	if err := r.pool.QueryRow(ctx, `SELECT scope_type, scope_id FROM llm_provider_configs WHERE id=$1`, providerID).Scan(&scopeType, &scopeID); err != nil {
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

func (r *LLMProviderRegistryRepo) UpdateProvider(ctx context.Context, id uuid.UUID, displayName, providerType, baseURL string, enabled bool, proxyID *uuid.UUID, authEnc []byte) (*LLMProviderConfig, error) {
	var item LLMProviderConfig
	err := r.pool.QueryRow(ctx, `UPDATE llm_provider_configs SET display_name=$2, provider_type=$3, base_url=$4, enabled=$5, proxy_id=$6, auth_config_enc=COALESCE($7, auth_config_enc), updated_at=now() WHERE id=$1 RETURNING id, scope_type, scope_id, display_name, provider_type, base_url, enabled, proxy_id, (auth_config_enc IS NOT NULL), last_check_ok, last_check_message, last_check_latency_ms, last_checked_at, created_at, updated_at`, id, strings.TrimSpace(displayName), string(llm.NormalizeProviderType(providerType)), strings.TrimSpace(baseURL), enabled, proxyID, authEnc).Scan(&item.ID, &item.ScopeType, &item.ScopeID, &item.DisplayName, &item.ProviderType, &item.BaseURL, &item.Enabled, &item.ProxyID, &item.HasCredentials, &item.LastCheckOK, &item.LastCheckMessage, &item.LastCheckLatencyMS, &item.LastCheckedAt, &item.CreatedAt, &item.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *LLMProviderRegistryRepo) SetModelEnabled(ctx context.Context, id uuid.UUID, enabled bool) error {
	_, err := r.pool.Exec(ctx, `UPDATE llm_models SET enabled=$2, updated_at=now() WHERE id=$1`, id, enabled)
	return err
}

func (r *LLMProviderRegistryRepo) SetProviderProxy(ctx context.Context, id uuid.UUID, proxyID *uuid.UUID) error {
	_, err := r.pool.Exec(ctx, `UPDATE llm_provider_configs SET proxy_id=$2, updated_at=now() WHERE id=$1`, id, proxyID)
	return err
}

func (r *LLMProviderRegistryRepo) ProviderIDForModel(ctx context.Context, modelID uuid.UUID) (uuid.UUID, error) {
	var providerID uuid.UUID
	err := r.pool.QueryRow(ctx, `SELECT provider_id FROM llm_models WHERE id=$1`, modelID).Scan(&providerID)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, nil
	}
	return providerID, err
}

func (r *LLMProviderRegistryRepo) ListModels(ctx context.Context, providerID uuid.UUID) ([]LLMModel, error) {
	rows, err := r.pool.Query(ctx, `SELECT id, provider_id, model_id, display_name, capabilities, context_window, embedding_dimensions, enabled, manual, last_check_ok, last_checked_at FROM llm_models WHERE provider_id=$1 ORDER BY model_id`, providerID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	out := make([]LLMModel, 0)
	for rows.Next() {
		var item LLMModel
		var raw []byte
		if err := rows.Scan(&item.ID, &item.ProviderID, &item.ModelID, &item.DisplayName, &raw, &item.ContextWindow, &item.EmbeddingDimensions, &item.Enabled, &item.Manual, &item.LastCheckOK, &item.LastCheckedAt); err != nil {
			return nil, err
		}
		if len(raw) > 0 {
			_ = json.Unmarshal(raw, &item.Capabilities)
		}
		out = append(out, item)
	}
	return out, rows.Err()
}

func (r *LLMProviderRegistryRepo) GetProvider(ctx context.Context, id uuid.UUID) (*LLMProviderConfig, []byte, error) {
	var item LLMProviderConfig
	var auth []byte
	err := r.pool.QueryRow(ctx, `SELECT id, scope_type, scope_id, display_name, provider_type, base_url, enabled, proxy_id, auth_config_enc, (auth_config_enc IS NOT NULL), last_check_ok, last_check_message, last_check_latency_ms, last_checked_at, created_at, updated_at FROM llm_provider_configs WHERE id=$1`, id).Scan(&item.ID, &item.ScopeType, &item.ScopeID, &item.DisplayName, &item.ProviderType, &item.BaseURL, &item.Enabled, &item.ProxyID, &auth, &item.HasCredentials, &item.LastCheckOK, &item.LastCheckMessage, &item.LastCheckLatencyMS, &item.LastCheckedAt, &item.CreatedAt, &item.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil, nil
	}
	if err != nil {
		return nil, nil, err
	}
	return &item, auth, nil
}

func (r *LLMProviderRegistryRepo) CreateProvider(ctx context.Context, scopeType string, scopeID *uuid.UUID, displayName, providerType, baseURL string, authEnc, extraEnc []byte, proxyID *uuid.UUID) (*LLMProviderConfig, error) {
	var item LLMProviderConfig
	err := r.pool.QueryRow(ctx, `INSERT INTO llm_provider_configs(scope_type, scope_id, display_name, provider_type, base_url, auth_config_enc, extra_config_enc, proxy_id) VALUES($1,$2,$3,$4,$5,$6,$7,$8) RETURNING id, scope_type, scope_id, display_name, provider_type, base_url, enabled, proxy_id, (auth_config_enc IS NOT NULL), last_check_ok, last_check_message, last_check_latency_ms, last_checked_at, created_at, updated_at`, scopeType, scopeID, strings.TrimSpace(displayName), string(llm.NormalizeProviderType(providerType)), strings.TrimSpace(baseURL), authEnc, extraEnc, proxyID).Scan(&item.ID, &item.ScopeType, &item.ScopeID, &item.DisplayName, &item.ProviderType, &item.BaseURL, &item.Enabled, &item.ProxyID, &item.HasCredentials, &item.LastCheckOK, &item.LastCheckMessage, &item.LastCheckLatencyMS, &item.LastCheckedAt, &item.CreatedAt, &item.UpdatedAt)
	if err != nil {
		return nil, err
	}
	return &item, nil
}

func (r *LLMProviderRegistryRepo) SaveManualModel(ctx context.Context, providerID uuid.UUID, modelID, displayName string, capabilities []llm.Capability, dimensions *int) (*LLMModel, error) {
	if strings.TrimSpace(modelID) == "" {
		return nil, errors.New("model_id is required")
	}
	raw, err := json.Marshal(capabilities)
	if err != nil {
		return nil, err
	}
	var item LLMModel
	err = r.pool.QueryRow(ctx, `INSERT INTO llm_models(provider_id, model_id, display_name, capabilities, embedding_dimensions, manual, updated_at) VALUES($1,$2,$3,$4,$5,true,now()) ON CONFLICT(provider_id,model_id) DO UPDATE SET display_name=EXCLUDED.display_name, capabilities=EXCLUDED.capabilities, embedding_dimensions=EXCLUDED.embedding_dimensions, updated_at=now() RETURNING id, provider_id, model_id, display_name, capabilities, context_window, embedding_dimensions, enabled, manual, last_check_ok, last_checked_at`, providerID, strings.TrimSpace(modelID), strings.TrimSpace(displayName), raw, dimensions).Scan(&item.ID, &item.ProviderID, &item.ModelID, &item.DisplayName, &raw, &item.ContextWindow, &item.EmbeddingDimensions, &item.Enabled, &item.Manual, &item.LastCheckOK, &item.LastCheckedAt)
	if err != nil {
		return nil, err
	}
	_ = json.Unmarshal(raw, &item.Capabilities)
	return &item, nil
}
