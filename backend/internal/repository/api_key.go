package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/models"
)

type APIKeyRepo struct {
	pool *pgxpool.Pool
}

func NewAPIKeyRepo(pool *pgxpool.Pool) *APIKeyRepo {
	return &APIKeyRepo{pool: pool}
}

func (r *APIKeyRepo) Create(ctx context.Context, userID uuid.UUID, name, keyHash, keyPrefix string, permissions []string) (*models.APIKey, error) {
	return r.CreateOwned(ctx, &userID, nil, userID, name, keyHash, keyPrefix, permissions)
}

func (r *APIKeyRepo) CreateOwned(ctx context.Context, userID, organizationID *uuid.UUID, createdBy uuid.UUID, name, keyHash, keyPrefix string, permissions []string) (*models.APIKey, error) {
	id := uuid.New()
	q := `INSERT INTO api_keys (id, user_id, organization_id, created_by, name, key_hash, key_prefix, permissions)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
		RETURNING id, user_id, organization_id, created_by, name, key_hash, key_prefix, created_at, last_used_at, permissions`
	row := r.pool.QueryRow(ctx, q, id, userID, organizationID, createdBy, name, keyHash, keyPrefix, permissions)
	var k models.APIKey
	if err := row.Scan(&k.ID, &k.UserID, &k.OrganizationID, &k.CreatedBy, &k.Name, &k.KeyHash, &k.KeyPrefix, &k.CreatedAt, &k.LastUsedAt, &k.Permissions); err != nil {
		return nil, fmt.Errorf("insert api_key: %w", err)
	}
	return &k, nil
}

func (r *APIKeyRepo) ListByUser(ctx context.Context, userID uuid.UUID) ([]models.APIKey, error) {
	return r.list(ctx, `user_id = $1`, userID)
}

func (r *APIKeyRepo) ListByOrganization(ctx context.Context, organizationID uuid.UUID) ([]models.APIKey, error) {
	return r.list(ctx, `organization_id = $1`, organizationID)
}

func (r *APIKeyRepo) RenameByUser(ctx context.Context, userID, keyID uuid.UUID, name string) (bool, error) {
	return r.rename(ctx, `user_id=$1`, userID, keyID, name)
}

func (r *APIKeyRepo) RenameByOrganization(ctx context.Context, organizationID, keyID uuid.UUID, name string) (bool, error) {
	return r.rename(ctx, `organization_id=$1`, organizationID, keyID, name)
}

func (r *APIKeyRepo) KeyBelongsToUser(ctx context.Context, userID, keyID uuid.UUID) (bool, error) {
	var exists bool
	err := r.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM api_keys WHERE id=$1 AND user_id=$2)`, keyID, userID).Scan(&exists)
	return exists, err
}

func (r *APIKeyRepo) KeyBelongsToOrganization(ctx context.Context, organizationID, keyID uuid.UUID) (bool, error) {
	var exists bool
	err := r.pool.QueryRow(ctx, `SELECT EXISTS(SELECT 1 FROM api_keys WHERE id=$1 AND organization_id=$2)`, keyID, organizationID).Scan(&exists)
	return exists, err
}

func (r *APIKeyRepo) SetPermissions(ctx context.Context, organizationID, keyID uuid.UUID, permissions []string) (bool, error) {
	tag, err := r.pool.Exec(ctx, `UPDATE api_keys SET permissions=$3 WHERE id=$1 AND organization_id=$2`, keyID, organizationID, permissions)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (r *APIKeyRepo) rename(ctx context.Context, ownerClause string, ownerID, keyID uuid.UUID, name string) (bool, error) {
	tag, err := r.pool.Exec(ctx, `UPDATE api_keys SET name=$3 WHERE id=$2 AND `+ownerClause, ownerID, keyID, name)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (r *APIKeyRepo) list(ctx context.Context, where string, ownerID uuid.UUID) ([]models.APIKey, error) {
	q := `SELECT id, user_id, organization_id, created_by, name, key_hash, key_prefix, created_at, last_used_at, permissions
		FROM api_keys WHERE ` + where + ` ORDER BY created_at DESC`
	rows, err := r.pool.Query(ctx, q, ownerID)
	if err != nil {
		return nil, fmt.Errorf("list api_keys: %w", err)
	}
	defer rows.Close()
	var out []models.APIKey
	for rows.Next() {
		var k models.APIKey
		if err := rows.Scan(&k.ID, &k.UserID, &k.OrganizationID, &k.CreatedBy, &k.Name, &k.KeyHash, &k.KeyPrefix, &k.CreatedAt, &k.LastUsedAt, &k.Permissions); err != nil {
			return nil, err
		}
		out = append(out, k)
	}
	return out, rows.Err()
}

func (r *APIKeyRepo) Delete(ctx context.Context, userID, keyID uuid.UUID) (bool, error) {
	tag, err := r.pool.Exec(ctx, `DELETE FROM api_keys WHERE id = $1 AND user_id = $2`, keyID, userID)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (r *APIKeyRepo) DeleteByOrganization(ctx context.Context, organizationID, keyID uuid.UUID) (bool, error) {
	tag, err := r.pool.Exec(ctx, `DELETE FROM api_keys WHERE id = $1 AND organization_id = $2`, keyID, organizationID)
	if err != nil {
		return false, err
	}
	return tag.RowsAffected() > 0, nil
}

func (r *APIKeyRepo) FindByKeyPrefix(ctx context.Context, prefix string) (*models.APIKey, error) {
	q := `SELECT id, user_id, organization_id, created_by, name, key_hash, key_prefix, created_at, last_used_at, permissions FROM api_keys WHERE key_prefix = $1`
	row := r.pool.QueryRow(ctx, q, prefix)
	var k models.APIKey
	if err := row.Scan(&k.ID, &k.UserID, &k.OrganizationID, &k.CreatedBy, &k.Name, &k.KeyHash, &k.KeyPrefix, &k.CreatedAt, &k.LastUsedAt, &k.Permissions); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &k, nil
}

func (r *APIKeyRepo) OrganizationKeyAccess(ctx context.Context, organizationID, keyID uuid.UUID) (uuid.UUID, error) {
	var managerID uuid.UUID
	err := r.pool.QueryRow(ctx, `
		SELECT om.user_id
		FROM api_keys k
		JOIN organizations o ON o.id = k.organization_id AND o.status = 'active'
		JOIN organization_members om ON om.organization_id = o.id AND om.role IN ('owner','admin')
		JOIN users u ON u.id=om.user_id AND u.status <> 'blocked'
		WHERE k.id = $1 AND k.organization_id = $2 AND k.created_by IS NOT NULL
		ORDER BY CASE om.role WHEN 'owner' THEN 0 ELSE 1 END, om.created_at
		LIMIT 1`, keyID, organizationID).Scan(&managerID)
	return managerID, err
}

func (r *APIKeyRepo) OrganizationServiceOwner(ctx context.Context, organizationID uuid.UUID, serviceOwnerID *uuid.UUID) error {
	return r.pool.QueryRow(ctx, `
		SELECT COALESCE(owner.service_owner_id, o.created_by, member.user_id)
		FROM organizations o
		LEFT JOIN LATERAL (
			SELECT om.user_id FROM organization_members om
			JOIN users u ON u.id=om.user_id AND u.status <> 'blocked'
			WHERE om.organization_id=o.id AND om.role IN ('owner','admin')
			ORDER BY CASE om.role WHEN 'owner' THEN 0 ELSE 1 END, om.created_at LIMIT 1
		) member ON true
		LEFT JOIN LATERAL (
			SELECT ro.service_owner_id FROM resource_ownership ro
			WHERE ro.owner_type='organization' AND ro.owner_organization_id=o.id
			ORDER BY ro.created_at, ro.resource_id LIMIT 1
		) owner ON true
		WHERE o.id=$1 AND o.status='active'`, organizationID).Scan(serviceOwnerID)
}

func (r *APIKeyRepo) CanManageOrganization(ctx context.Context, organizationID, userID uuid.UUID) (bool, error) {
	var allowed bool
	err := r.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM organization_members om JOIN organizations o ON o.id=om.organization_id
			WHERE om.organization_id=$1 AND om.user_id=$2 AND om.role IN ('owner','admin') AND o.status='active'
		)`, organizationID, userID).Scan(&allowed)
	return allowed, err
}

func (r *APIKeyRepo) Touch(ctx context.Context, keyID uuid.UUID) error {
	_, err := r.pool.Exec(ctx, `UPDATE api_keys SET last_used_at = $2 WHERE id = $1`, keyID, time.Now().UTC())
	return err
}
