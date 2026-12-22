package repository

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var ErrEmailProviderNotFound = errors.New("email SMTP provider not found")

type EmailProvider struct {
	ID           uuid.UUID `json:"id"`
	Name         string    `json:"name"`
	Host         string    `json:"host"`
	Port         int       `json:"port"`
	UsernameEnc  []byte    `json:"-"`
	PasswordEnc  []byte    `json:"-"`
	Encryption   string    `json:"encryption"`
	FromName     string    `json:"from_name"`
	FromEmail    string    `json:"from_email"`
	ReplyToEmail string    `json:"reply_to_email"`
	Enabled      bool      `json:"enabled"`
	IsDefault    bool      `json:"is_default"`
	CreatedAt    time.Time `json:"created_at"`
	UpdatedAt    time.Time `json:"updated_at"`
}

type EmailProviderRepo struct{ pool *pgxpool.Pool }

func NewEmailProviderRepo(pool *pgxpool.Pool) *EmailProviderRepo {
	return &EmailProviderRepo{pool: pool}
}

const emailProviderColumns = `id, name, host, port, username_enc, password_enc, encryption, from_name, from_email, reply_to_email, enabled, is_default, created_at, updated_at`

func (r *EmailProviderRepo) List(ctx context.Context) ([]EmailProvider, error) {
	rows, err := r.pool.Query(ctx, `SELECT `+emailProviderColumns+` FROM email_smtp_providers ORDER BY is_default DESC, name, created_at`)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	providers := make([]EmailProvider, 0)
	for rows.Next() {
		provider, err := scanEmailProvider(rows)
		if err != nil {
			return nil, err
		}
		providers = append(providers, provider)
	}
	return providers, rows.Err()
}

func (r *EmailProviderRepo) Get(ctx context.Context, id uuid.UUID) (*EmailProvider, error) {
	provider, err := scanEmailProvider(r.pool.QueryRow(ctx, `SELECT `+emailProviderColumns+` FROM email_smtp_providers WHERE id=$1`, id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrEmailProviderNotFound
	}
	if err != nil {
		return nil, err
	}
	return &provider, nil
}

// GetDefault returns the enabled database provider selected for all application email.
func (r *EmailProviderRepo) GetDefault(ctx context.Context) (*EmailProvider, error) {
	provider, err := scanEmailProvider(r.pool.QueryRow(ctx, `SELECT `+emailProviderColumns+` FROM email_smtp_providers WHERE enabled AND is_default LIMIT 1`))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	return &provider, nil
}

func (r *EmailProviderRepo) Save(ctx context.Context, provider *EmailProvider) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if provider.IsDefault {
		if _, err := tx.Exec(ctx, `UPDATE email_smtp_providers SET is_default=FALSE, updated_at=now() WHERE is_default AND id<>$1`, provider.ID); err != nil {
			return err
		}
	}
	if provider.ID == uuid.Nil {
		err = tx.QueryRow(ctx, `INSERT INTO email_smtp_providers (name,host,port,username_enc,password_enc,encryption,from_name,from_email,reply_to_email,enabled,is_default)
			VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) RETURNING id,created_at,updated_at`,
			provider.Name, provider.Host, provider.Port, nullableBytes(provider.UsernameEnc), nullableBytes(provider.PasswordEnc), provider.Encryption,
			provider.FromName, provider.FromEmail, provider.ReplyToEmail, provider.Enabled, provider.IsDefault).Scan(&provider.ID, &provider.CreatedAt, &provider.UpdatedAt)
	} else {
		err = tx.QueryRow(ctx, `UPDATE email_smtp_providers SET name=$2,host=$3,port=$4,username_enc=$5,password_enc=$6,encryption=$7,from_name=$8,from_email=$9,reply_to_email=$10,enabled=$11,is_default=$12,updated_at=now()
			WHERE id=$1 RETURNING created_at,updated_at`,
			provider.ID, provider.Name, provider.Host, provider.Port, nullableBytes(provider.UsernameEnc), nullableBytes(provider.PasswordEnc), provider.Encryption,
			provider.FromName, provider.FromEmail, provider.ReplyToEmail, provider.Enabled, provider.IsDefault).Scan(&provider.CreatedAt, &provider.UpdatedAt)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrEmailProviderNotFound
		}
	}
	if err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (r *EmailProviderRepo) Delete(ctx context.Context, id uuid.UUID) error {
	tag, err := r.pool.Exec(ctx, `DELETE FROM email_smtp_providers WHERE id=$1`, id)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrEmailProviderNotFound
	}
	return nil
}

func scanEmailProvider(row pgx.Row) (EmailProvider, error) {
	var provider EmailProvider
	err := row.Scan(&provider.ID, &provider.Name, &provider.Host, &provider.Port, &provider.UsernameEnc, &provider.PasswordEnc,
		&provider.Encryption, &provider.FromName, &provider.FromEmail, &provider.ReplyToEmail, &provider.Enabled, &provider.IsDefault,
		&provider.CreatedAt, &provider.UpdatedAt)
	return provider, err
}

func nullableBytes(value []byte) []byte {
	if len(value) == 0 {
		return nil
	}
	return value
}

func (p EmailProvider) HasPassword() bool { return len(p.PasswordEnc) > 0 }
func (p EmailProvider) HasUsername() bool { return len(p.UsernameEnc) > 0 }
