package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/models"
)

var ErrNotFound = errors.New("not found")

type UserRepo struct {
	pool *pgxpool.Pool
}

func NewUserRepo(pool *pgxpool.Pool) *UserRepo {
	return &UserRepo{pool: pool}
}

func (r *UserRepo) Create(ctx context.Context, email, passwordHash, role string) (*models.User, error) {
	id := uuid.New()
	q := `INSERT INTO users (id, email, password_hash, role, status)
		VALUES ($1, $2, $3, $4, 'active')
		RETURNING id, email, password_hash, role, status, created_at, updated_at, (email_verified_at IS NOT NULL)`
	row := r.pool.QueryRow(ctx, q, id, email, passwordHash, role)
	var u models.User
	if err := row.Scan(&u.ID, &u.Email, &u.PasswordHash, &u.Role, &u.Status, &u.CreatedAt, &u.UpdatedAt, &u.EmailVerified); err != nil {
		return nil, fmt.Errorf("insert user: %w", err)
	}
	return &u, nil
}

func (r *UserRepo) GetByEmail(ctx context.Context, email string) (*models.User, error) {
	q := `SELECT id, email, password_hash, role, COALESCE(status, 'active'), created_at, updated_at, (email_verified_at IS NOT NULL) FROM users WHERE email = $1`
	row := r.pool.QueryRow(ctx, q, email)
	var u models.User
	if err := row.Scan(&u.ID, &u.Email, &u.PasswordHash, &u.Role, &u.Status, &u.CreatedAt, &u.UpdatedAt, &u.EmailVerified); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("get user by email: %w", err)
	}
	return &u, nil
}

func (r *UserRepo) GetByID(ctx context.Context, id uuid.UUID) (*models.User, error) {
	q := `SELECT id, email, password_hash, role, COALESCE(status, 'active'), created_at, updated_at, (email_verified_at IS NOT NULL) FROM users WHERE id = $1`
	row := r.pool.QueryRow(ctx, q, id)
	var u models.User
	if err := row.Scan(&u.ID, &u.Email, &u.PasswordHash, &u.Role, &u.Status, &u.CreatedAt, &u.UpdatedAt, &u.EmailVerified); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("get user by id: %w", err)
	}
	return &u, nil
}

type AdminUserRow struct {
	ID           uuid.UUID
	Email        string
	Role         string
	Status       string
	CreatedAt    string
	PlanSlug     *string
	PlanName     *string
	InstanceCnt  int64
	AgentCnt     int64
}

type AdminUserListParams struct {
	Search    string
	PlanSlug  string
	Status    string
	Limit     int
	Offset    int
}

// AdminListUsers returns users with active plan and resource counts.
func (r *UserRepo) AdminListUsers(ctx context.Context, p AdminUserListParams) ([]AdminUserRow, error) {
	if p.Limit <= 0 || p.Limit > 100 {
		p.Limit = 50
	}
	if p.Offset < 0 {
		p.Offset = 0
	}
	q := `
		SELECT u.id, u.email, u.role, COALESCE(u.status, 'active'), u.created_at::text,
		       p.slug, p.name,
		       (SELECT COUNT(*) FROM memory_instances mi WHERE mi.user_id = u.id AND mi.status <> 'archived'),
		       (SELECT COUNT(*) FROM agents a WHERE a.user_id = u.id)
		FROM users u
		LEFT JOIN subscriptions s ON s.user_id = u.id AND s.status = 'active'
		LEFT JOIN plans p ON p.id = s.plan_id
		WHERE ($1 = '' OR u.email ILIKE '%' || $1 || '%')
		  AND ($2 = '' OR COALESCE(p.slug, '') = $2)
		  AND ($3 = '' OR COALESCE(u.status, 'active') = $3)
		ORDER BY u.created_at DESC
		LIMIT $4 OFFSET $5`
	rows, err := r.pool.Query(ctx, q, p.Search, p.PlanSlug, p.Status, p.Limit, p.Offset)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []AdminUserRow
	for rows.Next() {
		var row AdminUserRow
		if err := rows.Scan(&row.ID, &row.Email, &row.Role, &row.Status, &row.CreatedAt, &row.PlanSlug, &row.PlanName, &row.InstanceCnt, &row.AgentCnt); err != nil {
			return nil, err
		}
		out = append(out, row)
	}
	return out, rows.Err()
}

func (r *UserRepo) AdminCountUsers(ctx context.Context) (int64, error) {
	var n int64
	err := r.pool.QueryRow(ctx, `SELECT COUNT(*) FROM users`).Scan(&n)
	return n, err
}

func (r *UserRepo) UpdateStatus(ctx context.Context, id uuid.UUID, status string) error {
	tag, err := r.pool.Exec(ctx, `UPDATE users SET status = $2, updated_at = now() WHERE id = $1`, id, status)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *UserRepo) UpdatePasswordHash(ctx context.Context, id uuid.UUID, hash string) error {
	tag, err := r.pool.Exec(ctx, `UPDATE users SET password_hash = $2, updated_at = now() WHERE id = $1`, id, hash)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

// DeleteHard removes the user row (cascades to owned data).
func (r *UserRepo) DeleteHard(ctx context.Context, id uuid.UUID) error {
	var role string
	err := r.pool.QueryRow(ctx, `SELECT role FROM users WHERE id = $1`, id).Scan(&role)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return err
	}
	if role == "superadmin" {
		return fmt.Errorf("cannot delete superadmin")
	}
	tag, err := r.pool.Exec(ctx, `DELETE FROM users WHERE id = $1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}
