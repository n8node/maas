package repository

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

type Promocode struct {
	ID            uuid.UUID  `json:"id"`
	Code          string     `json:"code"`
	DiscountType  string     `json:"discount_type"`
	DiscountValue int        `json:"discount_value"`
	MaxUses       *int       `json:"max_uses,omitempty"`
	CurrentUses   int        `json:"current_uses"`
	ValidFrom     time.Time  `json:"valid_from"`
	ValidUntil    *time.Time `json:"valid_until,omitempty"`
	AppliesTo     string     `json:"applies_to"`
	IsActive      bool       `json:"is_active"`
	CreatedAt     time.Time  `json:"created_at"`
}

type PromocodeRepo struct {
	pool *pgxpool.Pool
}

func NewPromocodeRepo(pool *pgxpool.Pool) *PromocodeRepo {
	return &PromocodeRepo{pool: pool}
}

func (r *PromocodeRepo) List(ctx context.Context) ([]Promocode, error) {
	rows, err := r.pool.Query(ctx, `
		SELECT id, code, discount_type, discount_value, max_uses, current_uses,
		       valid_from, valid_until, applies_to, is_active, created_at
		FROM promocodes ORDER BY created_at DESC`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []Promocode
	for rows.Next() {
		var p Promocode
		if err := rows.Scan(&p.ID, &p.Code, &p.DiscountType, &p.DiscountValue, &p.MaxUses, &p.CurrentUses,
			&p.ValidFrom, &p.ValidUntil, &p.AppliesTo, &p.IsActive, &p.CreatedAt); err != nil {
			return nil, err
		}
		out = append(out, p)
	}
	return out, rows.Err()
}

func (r *PromocodeRepo) Insert(ctx context.Context, code, discountType string, discountValue int, maxUses *int, validUntil *time.Time, appliesTo string) (uuid.UUID, error) {
	var id uuid.UUID
	err := r.pool.QueryRow(ctx, `
		INSERT INTO promocodes (code, discount_type, discount_value, max_uses, valid_until, applies_to, is_active)
		VALUES (LOWER(TRIM($1)), $2, $3, $4, $5, $6, true) RETURNING id`,
		code, discountType, discountValue, maxUses, validUntil, appliesTo,
	).Scan(&id)
	return id, err
}

func (r *PromocodeRepo) SetActive(ctx context.Context, id uuid.UUID, active bool) error {
	tag, err := r.pool.Exec(ctx, `UPDATE promocodes SET is_active = $2, updated_at = now() WHERE id = $1`, id, active)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (r *PromocodeRepo) GetByID(ctx context.Context, id uuid.UUID) (*Promocode, error) {
	var p Promocode
	err := r.pool.QueryRow(ctx, `
		SELECT id, code, discount_type, discount_value, max_uses, current_uses,
		       valid_from, valid_until, applies_to, is_active, created_at
		FROM promocodes WHERE id = $1`, id,
	).Scan(&p.ID, &p.Code, &p.DiscountType, &p.DiscountValue, &p.MaxUses, &p.CurrentUses,
		&p.ValidFrom, &p.ValidUntil, &p.AppliesTo, &p.IsActive, &p.CreatedAt)
	if err != nil {
		if err == pgx.ErrNoRows {
			return nil, ErrNotFound
		}
		return nil, err
	}
	return &p, nil
}
