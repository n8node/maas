package handler

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"net/http"
	"net/mail"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/config"
	"github.com/n8node/maas/backend/internal/email"
	"github.com/n8node/maas/backend/internal/repository"
)

type Auth struct {
	cfg          *config.Config
	users        *repository.UserRepo
	billing      *billing.Service
	platform     *repository.PlatformSettingsRepo
	jwtTTL       time.Duration
	jwtSecret    []byte
	verification *email.VerificationService
}

func NewAuth(cfg *config.Config, users *repository.UserRepo, billing *billing.Service, platform *repository.PlatformSettingsRepo) *Auth {
	return &Auth{
		cfg:       cfg,
		users:     users,
		billing:   billing,
		platform:  platform,
		jwtTTL:    7 * 24 * time.Hour,
		jwtSecret: []byte(cfg.JWTSecret),
	}
}

func (h *Auth) SetEmailVerification(service *email.VerificationService) { h.verification = service }

type registerReq struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type loginReq struct {
	Email    string `json:"email"`
	Password string `json:"password"`
}

type tokenResponse struct {
	Data struct {
		AccessToken        string `json:"access_token"`
		TokenType          string `json:"token_type"`
		ExpiresIn          int64  `json:"expires_in"`
		VerificationNotice string `json:"verification_notice,omitempty"`
	} `json:"data"`
}

// Register godoc
// @Summary Register account
// @Tags auth
// @Accept json
// @Produce json
// @Param request body registerReq true "Registration payload"
// @Success 201 {object} tokenResponse
// @Failure 400 {object} ErrorResponse
// @Failure 403 {object} ErrorResponse
// @Failure 409 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /auth/register [post]
func (h *Auth) Register(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	var req registerReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	if err := validateEmail(req.Email); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if blocked, err := registrationBlocked(r.Context(), h.platform, req.Email); err == nil && blocked {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "registration not allowed for this email or domain")
		return
	}
	if len(req.Password) < 8 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "password must be at least 8 characters")
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not hash password")
		return
	}
	u, err := h.users.Create(r.Context(), req.Email, hash, "user")
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			WriteError(w, http.StatusConflict, "CONFLICT", "email already registered")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "registration failed")
		return
	}
	if h.billing != nil {
		_ = h.billing.EnsureWelcomeSubscription(r.Context(), u.ID)
	}
	token, err := auth.SignJWT(h.jwtSecret, u.ID, u.Email, u.Role, h.jwtTTL)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not issue token")
		return
	}
	var res tokenResponse
	res.Data.AccessToken = token
	res.Data.TokenType = "Bearer"
	res.Data.ExpiresIn = int64(h.jwtTTL.Seconds())
	if h.verification == nil {
		res.Data.VerificationNotice = "Email delivery is not configured yet. You can request verification after an SMTP provider is configured."
	} else {
		res.Data.VerificationNotice = "Your account was created. We’re attempting to send a verification email; if it does not arrive, you can request another from Email settings."
		go func(userID uuid.UUID) {
			ctx, cancel := context.WithTimeout(context.Background(), time.Minute)
			defer cancel()
			if err := h.verification.Request(ctx, userID); err != nil {
				slog.Error("email verification request failed", "source", "registration", "user_id", userID, "err", err)
			}
		}(u.ID)
	}
	WriteJSON(w, http.StatusCreated, res)
}

// Login godoc
// @Summary Login user
// @Tags auth
// @Accept json
// @Produce json
// @Param request body loginReq true "Login payload"
// @Success 200 {object} tokenResponse
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 403 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /auth/login [post]
func (h *Auth) Login(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	var req loginReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	req.Email = strings.TrimSpace(strings.ToLower(req.Email))
	u, err := h.users.GetByEmail(r.Context(), req.Email)
	if err != nil {
		if err == repository.ErrNotFound {
			WriteError(w, http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid email or password")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "login failed")
		return
	}
	if !auth.CheckPassword(u.PasswordHash, req.Password) {
		WriteError(w, http.StatusUnauthorized, "INVALID_CREDENTIALS", "invalid email or password")
		return
	}
	if u.Status == "blocked" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "account is blocked")
		return
	}
	token, err := auth.SignJWT(h.jwtSecret, u.ID, u.Email, u.Role, h.jwtTTL)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not issue token")
		return
	}
	var res tokenResponse
	res.Data.AccessToken = token
	res.Data.TokenType = "Bearer"
	res.Data.ExpiresIn = int64(h.jwtTTL.Seconds())
	WriteJSON(w, http.StatusOK, res)
}

func (h *Auth) RequestEmailVerification(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	if h.verification == nil || !h.verification.Configured() {
		WriteError(w, http.StatusServiceUnavailable, "EMAIL_NOT_CONFIGURED", "Email delivery is not configured yet. Ask a superadmin to add an SMTP provider in Email settings.")
		return
	}
	if p.EmailVerified {
		WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"verified": true}})
		return
	}
	if err := h.verification.Request(r.Context(), p.UserID); errors.Is(err, email.ErrVerificationRate) {
		WriteError(w, http.StatusTooManyRequests, "RATE_LIMITED", err.Error())
		return
	} else if err != nil {
		slog.Error("email verification request failed", "user_id", p.UserID, "err", err)
		WriteError(w, http.StatusServiceUnavailable, "EMAIL_DELIVERY_FAILED", "could not send verification email")
		return
	}
	WriteJSON(w, http.StatusAccepted, map[string]any{"data": map[string]any{"verification_email_sent": true}})
}

func (h *Auth) ConfirmEmailVerification(w http.ResponseWriter, r *http.Request) {
	if h.verification == nil {
		WriteError(w, http.StatusServiceUnavailable, "EMAIL_NOT_CONFIGURED", "email verification is not available")
		return
	}
	var body struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if err := h.verification.Confirm(r.Context(), strings.TrimSpace(body.Token)); errors.Is(err, email.ErrVerificationToken) {
		WriteError(w, http.StatusBadRequest, "INVALID_TOKEN", err.Error())
		return
	} else if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not verify email")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"verified": true}})
}

// Me godoc
// @Summary Current user
// @Tags auth
// @Security BearerAuth
// @Produce json
// @Success 200 {object} MeResponse
// @Failure 401 {object} ErrorResponse
// @Router /auth/me [get]
func (h *Auth) Me(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"user": map[string]any{
				"id":             p.UserID.String(),
				"email":          p.Email,
				"role":           p.Role,
				"email_verified": p.EmailVerified,
			},
		},
	})
}

func validateEmail(s string) error {
	if s == "" {
		return validationErr("email is required")
	}
	a, err := mail.ParseAddress(s)
	if err != nil || a.Address != s {
		return validationErr("invalid email")
	}
	return nil
}

type validationErr string

func (e validationErr) Error() string { return string(e) }

func registrationBlocked(ctx context.Context, pl *repository.PlatformSettingsRepo, email string) (bool, error) {
	if pl == nil {
		return false, nil
	}
	raw, ok, err := pl.Get(ctx, "registration_blocklist")
	if err != nil || !ok || strings.TrimSpace(raw) == "" {
		return false, err
	}
	var list []string
	if err := json.Unmarshal([]byte(raw), &list); err != nil {
		return false, err
	}
	email = strings.ToLower(strings.TrimSpace(email))
	at := strings.LastIndex(email, "@")
	domain := ""
	if at > 0 {
		domain = email[at+1:]
	}
	for _, entry := range list {
		e := strings.ToLower(strings.TrimSpace(entry))
		if e == "" {
			continue
		}
		if e == email {
			return true, nil
		}
		if strings.HasPrefix(e, "@") && domain == strings.TrimPrefix(e, "@") {
			return true, nil
		}
		if strings.HasPrefix(e, "*.") && domain != "" && (domain == strings.TrimPrefix(e, "*.") || strings.HasSuffix(domain, "."+strings.TrimPrefix(e, "*."))) {
			return true, nil
		}
		if domain == e {
			return true, nil
		}
	}
	return false, nil
}
