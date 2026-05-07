package repository

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
)

type AdminAuditRepo struct {
	pool *pgxpool.Pool
}

func NewAdminAuditRepo(pool *pgxpool.Pool) *AdminAuditRepo {
	return &AdminAuditRepo{pool: pool}
}

func (r *AdminAuditRepo) Log(ctx context.Context, adminID *uuid.UUID, action string, targetUser *uuid.UUID, details map[string]any) error {
	var b []byte
	if len(details) > 0 {
		var err error
		b, err = json.Marshal(details)
		if err != nil {
			return err
		}
	} else {
		b = []byte("{}")
	}
	_, err := r.pool.Exec(ctx, `
		INSERT INTO admin_audit_log (admin_user_id, action, target_user_id, details)
		VALUES ($1, $2, $3, $4)`,
		adminID, action, targetUser, b,
	)
	return err
}

type AuditRow struct {
	ID           int64      `json:"id"`
	AdminUserID  *uuid.UUID `json:"admin_user_id,omitempty"`
	Action       string     `json:"action"`
	TargetUserID *uuid.UUID `json:"target_user_id,omitempty"`
	Details      []byte     `json:"-"`
	CreatedAt    string     `json:"created_at"`
}

func (r *AdminAuditRepo) List(ctx context.Context, limit int) ([]AuditRow, error) {
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	rows, err := r.pool.Query(ctx, `
		SELECT id, admin_user_id, action, target_user_id, details, created_at::text
		FROM admin_audit_log ORDER BY id DESC LIMIT $1`, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AuditRow
	for rows.Next() {
		var a AuditRow
		if err := rows.Scan(&a.ID, &a.AdminUserID, &a.Action, &a.TargetUserID, &a.Details, &a.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, a)
	}
	return out, rows.Err()
}
