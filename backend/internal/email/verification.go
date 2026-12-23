package email

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"html/template"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrVerificationToken = errors.New("email verification link is invalid or expired")
	ErrVerificationRate  = errors.New("please wait before requesting another verification email")
)

type VerificationService struct {
	pool   *pgxpool.Pool
	sender Sender
	appURL string
}

func NewVerificationService(pool *pgxpool.Pool, sender Sender, appURL string) *VerificationService {
	return &VerificationService{pool: pool, sender: sender, appURL: strings.TrimRight(strings.TrimSpace(appURL), "/")}
}

func (s *VerificationService) Configured() bool {
	if s == nil || s.sender == nil {
		return false
	}
	if configured, ok := s.sender.(interface{ Configured() bool }); ok {
		return configured.Configured()
	}
	return true
}

func (s *VerificationService) Request(ctx context.Context, userID uuid.UUID) error {
	if !s.Configured() {
		return errors.New("email delivery is not configured")
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin email verification request: %w", err)
	}
	defer tx.Rollback(ctx)
	var address, status string
	var verifiedAt *time.Time
	err = tx.QueryRow(ctx, `SELECT email, COALESCE(status, 'active'), email_verified_at FROM users WHERE id = $1 FOR UPDATE`, userID).Scan(&address, &status, &verifiedAt)
	if errors.Is(err, pgx.ErrNoRows) || status == "blocked" {
		return ErrVerificationToken
	}
	if err != nil {
		return fmt.Errorf("load account for email verification: %w", err)
	}
	if verifiedAt != nil {
		return tx.Commit(ctx)
	}
	var recentlyRequested bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM user_email_verification_tokens WHERE user_id = $1 AND created_at > now() - interval '60 seconds')`, userID).Scan(&recentlyRequested); err != nil {
		return fmt.Errorf("check email verification rate limit: %w", err)
	}
	if recentlyRequested {
		return ErrVerificationRate
	}
	token, err := randomToken()
	if err != nil {
		return fmt.Errorf("generate email verification token: %w", err)
	}
	if _, err := tx.Exec(ctx, `UPDATE user_email_verification_tokens SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, userID); err != nil {
		return fmt.Errorf("invalidate previous email verification tokens: %w", err)
	}
	if _, err := tx.Exec(ctx, `INSERT INTO user_email_verification_tokens (user_id, token_hash, expires_at) VALUES ($1, $2, now() + interval '24 hours')`, userID, tokenHash(token)); err != nil {
		return fmt.Errorf("store email verification token: %w", err)
	}
	link := verificationLink(s.appURL, token)
	text := "Mnemoniqa\n\nConfirm your email address to secure your account and accept organization invitations.\n\nVerify email: " + link + "\n\nThis one-time link expires in 24 hours. If you did not request this, you can ignore this email."
	htmlBody := verificationHTML(address, link)
	if err := s.sender.Send(ctx, Message{To: address, Subject: "Verify your Mnemoniqa email address", TextBody: text, HTMLBody: htmlBody}); err != nil {
		return fmt.Errorf("send verification email: %w", err)
	}
	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit email verification request: %w", err)
	}
	return nil
}

func (s *VerificationService) Confirm(ctx context.Context, token string) error {
	if len(token) != 64 {
		return ErrVerificationToken
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var userID uuid.UUID
	var status string
	err = tx.QueryRow(ctx, `
		SELECT v.user_id, COALESCE(u.status, 'active')
		FROM user_email_verification_tokens v JOIN users u ON u.id = v.user_id
		WHERE v.token_hash = $1 AND v.consumed_at IS NULL AND v.expires_at > now()
		FOR UPDATE OF v, u`, tokenHash(token)).Scan(&userID, &status)
	if errors.Is(err, pgx.ErrNoRows) || status == "blocked" {
		return ErrVerificationToken
	}
	if err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE users SET email_verified_at = COALESCE(email_verified_at, now()), updated_at = now() WHERE id = $1`, userID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE user_email_verification_tokens SET consumed_at = now() WHERE user_id = $1 AND consumed_at IS NULL`, userID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func randomToken() (string, error) {
	bytes := make([]byte, 32)
	if _, err := rand.Read(bytes); err != nil {
		return "", err
	}
	return hex.EncodeToString(bytes), nil
}

func tokenHash(token string) string {
	digest := sha256.Sum256([]byte(token))
	return hex.EncodeToString(digest[:])
}

func verificationLink(appURL, token string) string {
	baseURL := strings.TrimRight(strings.TrimSpace(appURL), "/")
	if !strings.HasSuffix(baseURL, "/dashboard") {
		baseURL += "/dashboard"
	}
	return baseURL + "/verify-email#token=" + url.QueryEscape(token)
}

func verificationHTML(address, link string) string {
	const body = `<!doctype html><html><body style="font-family:Arial,sans-serif;color:#20231f"><h1>Mnemoniqa</h1><p>Hello {{.Email}},</p><p>Confirm your email address to secure your account and accept organization invitations.</p><p><a href="{{.URL}}" style="display:inline-block;background:#20211f;color:#fff;padding:12px 18px;border-radius:7px;text-decoration:none">Verify email</a></p><p>This one-time link expires in 24 hours. If you did not request this, you can ignore this email.</p></body></html>`
	tmpl := template.Must(template.New("verification").Parse(body))
	var out strings.Builder
	_ = tmpl.Execute(&out, struct{ Email, URL string }{Email: address, URL: link})
	return out.String()
}
