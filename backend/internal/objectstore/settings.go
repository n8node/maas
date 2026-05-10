package objectstore

import (
	"context"
	"encoding/json"
	"errors"
	"strings"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

const platformSettingsKey = "s3_object_storage"

// PersistedSettings is stored in platform_settings as JSON.
type PersistedSettings struct {
	Enabled        bool   `json:"enabled"`
	Endpoint       string `json:"endpoint"`
	Bucket         string `json:"bucket"`
	Region         string `json:"region"`
	AccessKeyID    string `json:"access_key_id"`
	SecretSealed   string `json:"secret_sealed"`
	UsePathStyle   bool   `json:"use_path_style"`
}

// ResolvedCredentials is a fully materialized config for the S3 client.
type ResolvedCredentials struct {
	Enabled      bool
	Endpoint     string
	Bucket       string
	Region       string
	AccessKey    string
	SecretKey    string
	UsePathStyle bool
}

// AdminDTO is returned to the superadmin UI (no raw secret).
type AdminDTO struct {
	Enabled        bool   `json:"enabled"`
	Endpoint       string `json:"endpoint"`
	Bucket         string `json:"bucket"`
	Region         string `json:"region"`
	AccessKeyID    string `json:"access_key_id"`
	HasSecret      bool   `json:"has_secret"`
	UsePathStyle   bool   `json:"use_path_style"`
}

// AdminPatchDTO is accepted from superadmin when saving.
type AdminPatchDTO struct {
	Enabled             *bool   `json:"enabled"`
	Endpoint            *string `json:"endpoint"`
	Bucket              *string `json:"bucket"`
	Region              *string `json:"region"`
	AccessKeyID         *string `json:"access_key_id"`
	SecretAccessKey     *string `json:"secret_access_key"` // empty or omit = keep existing sealed secret
	UsePathStyle        *bool   `json:"use_path_style"`
}

func loadPersisted(ctx context.Context, pool *pgxpool.Pool) (*PersistedSettings, bool, error) {
	var raw string
	err := pool.QueryRow(ctx, `SELECT value FROM platform_settings WHERE key = $1`, platformSettingsKey).Scan(&raw)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, false, nil
		}
		return nil, false, err
	}
	s := strings.TrimSpace(raw)
	if s == "" || s == "null" {
		return nil, false, nil
	}
	var p PersistedSettings
	if err := json.Unmarshal([]byte(s), &p); err != nil {
		return nil, false, err
	}
	return &p, true, nil
}

func savePersisted(ctx context.Context, pool *pgxpool.Pool, p *PersistedSettings) error {
	b, err := json.Marshal(p)
	if err != nil {
		return err
	}
	_, err = pool.Exec(ctx, `
		INSERT INTO platform_settings (key, value, updated_at)
		VALUES ($1, $2, now())
		ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
		platformSettingsKey, string(b))
	return err
}
