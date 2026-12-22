package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"net/mail"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/email"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/usersecrets"
)

type AdminEmailProviders struct {
	repo   *repository.EmailProviderRepo
	sender *email.DynamicSender
	cipher *usersecrets.Cipher
}

func NewAdminEmailProviders(pool *pgxpool.Pool, sender *email.DynamicSender, cipher *usersecrets.Cipher) *AdminEmailProviders {
	return &AdminEmailProviders{repo: repository.NewEmailProviderRepo(pool), sender: sender, cipher: cipher}
}

type emailProviderInput struct {
	Name         string `json:"name"`
	Host         string `json:"host"`
	Port         int    `json:"port"`
	Username     string `json:"username"`
	Password     string `json:"password"`
	AuthEnabled  bool   `json:"auth_enabled"`
	Encryption   string `json:"encryption"`
	FromName     string `json:"from_name"`
	FromEmail    string `json:"from_email"`
	ReplyToEmail string `json:"reply_to_email"`
	Enabled      bool   `json:"enabled"`
	IsDefault    bool   `json:"is_default"`
	TestEmail    string `json:"test_email"`
}

func (h *AdminEmailProviders) List(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	providers, err := h.repo.List(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load SMTP providers")
		return
	}
	result := make([]map[string]any, 0, len(providers))
	for _, provider := range providers {
		result = append(result, providerResponse(provider))
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"providers": result}})
}

func (h *AdminEmailProviders) Create(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	var input emailProviderInput
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid JSON body")
		return
	}
	provider := &repository.EmailProvider{}
	if err := h.validateInput(&input, provider, false); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	var err error
	if input.AuthEnabled {
		if h.cipher == nil {
			WriteError(w, http.StatusServiceUnavailable, "ENCRYPTION_UNAVAILABLE", "SMTP credentials cannot be stored securely because encryption is not initialized. Configure USER_LLM_SECRETS_KEY or JWT_SECRET.")
			return
		}
		if input.Username != "" {
			provider.UsernameEnc, err = h.cipher.Encrypt([]byte(input.Username))
			if err != nil {
				WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not encrypt SMTP credentials")
				return
			}
		}
		if input.Password != "" {
			provider.PasswordEnc, err = h.cipher.Encrypt([]byte(input.Password))
			if err != nil {
				WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not encrypt SMTP credentials")
				return
			}
		}
	}
	if err := h.repo.Save(r.Context(), provider); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not save SMTP provider")
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": providerResponse(*provider)})
}

func (h *AdminEmailProviders) Update(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid SMTP provider id")
		return
	}
	provider, err := h.repo.Get(r.Context(), id)
	if errors.Is(err, repository.ErrEmailProviderNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "SMTP provider not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load SMTP provider")
		return
	}
	var input emailProviderInput
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid JSON body")
		return
	}
	if err := h.validateInput(&input, provider, true); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if input.AuthEnabled {
		if h.cipher == nil {
			WriteError(w, http.StatusServiceUnavailable, "ENCRYPTION_UNAVAILABLE", "SMTP credentials cannot be stored securely because encryption is not initialized. Configure USER_LLM_SECRETS_KEY or JWT_SECRET.")
			return
		}
		if input.Username != "" {
			provider.UsernameEnc, err = h.cipher.Encrypt([]byte(input.Username))
			if err != nil {
				WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not encrypt SMTP credentials")
				return
			}
		}
		if input.Password != "" {
			provider.PasswordEnc, err = h.cipher.Encrypt([]byte(input.Password))
			if err != nil {
				WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not encrypt SMTP credentials")
				return
			}
		}
	} else {
		provider.UsernameEnc = nil
		provider.PasswordEnc = nil
	}
	if err := h.repo.Save(r.Context(), provider); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not save SMTP provider")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": providerResponse(*provider)})
}

func (h *AdminEmailProviders) Delete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid SMTP provider id")
		return
	}
	if err := h.repo.Delete(r.Context(), id); errors.Is(err, repository.ErrEmailProviderNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "SMTP provider not found")
		return
	} else if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not delete SMTP provider")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"deleted": true}})
}

func (h *AdminEmailProviders) TestConnection(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	input, provider, id, err := h.testInput(r)
	if err != nil {
		h.writeTestFailure(w, err)
		return
	}
	sender, err := h.sender.SenderForTest(r.Context(), id, input.smtpSettings())
	if err != nil {
		h.writeTestFailure(w, h.safeTestError(err, input, provider))
		return
	}
	if err := sender.TestConnection(r.Context()); err != nil {
		h.writeTestFailure(w, h.safeTestError(err, input, provider))
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true, "message": "Connected to the SMTP server and authentication succeeded."}})
}

func (h *AdminEmailProviders) SendTestEmail(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	input, provider, id, err := h.testInput(r)
	if err != nil {
		h.writeTestFailure(w, err)
		return
	}
	recipient := strings.TrimSpace(input.TestEmail)
	parsed, err := mail.ParseAddress(recipient)
	if err != nil || parsed.Address == "" || !strings.EqualFold(parsed.Address, recipient) {
		h.writeTestFailure(w, errors.New("enter a valid test recipient email address"))
		return
	}
	sender, err := h.sender.SenderForTest(r.Context(), id, input.smtpSettings())
	if err != nil {
		h.writeTestFailure(w, h.safeTestError(err, input, provider))
		return
	}
	err = sender.Send(r.Context(), email.Message{
		To: recipient, Subject: "Mnemoniqa SMTP test email",
		TextBody: "This is a test email from Mnemoniqa. Your SMTP provider accepted this message.",
		HTMLBody: "<!doctype html><html><body><h1>Mnemoniqa</h1><p>This is a test email from Mnemoniqa. Your SMTP provider accepted this message.</p></body></html>",
	})
	if err != nil {
		h.writeTestFailure(w, h.safeTestError(err, input, provider))
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true, "message": "Test email was accepted by the SMTP server."}})
}

func (h *AdminEmailProviders) testInput(r *http.Request) (emailProviderInput, *repository.EmailProvider, uuid.UUID, error) {
	var input emailProviderInput
	if err := json.NewDecoder(r.Body).Decode(&input); err != nil {
		return input, nil, uuid.Nil, errors.New("invalid JSON body")
	}
	var provider *repository.EmailProvider
	var id uuid.UUID
	if rawID := strings.TrimSpace(chi.URLParam(r, "id")); rawID != "" {
		var err error
		id, err = uuid.Parse(rawID)
		if err != nil {
			return input, nil, uuid.Nil, errors.New("invalid SMTP provider id")
		}
		provider, err = h.repo.Get(r.Context(), id)
		if err != nil {
			return input, nil, uuid.Nil, errors.New("SMTP provider not found")
		}
	}
	if err := h.validateInput(&input, provider, provider != nil); err != nil {
		return input, nil, uuid.Nil, err
	}
	return input, provider, id, nil
}

func (h *AdminEmailProviders) validateInput(input *emailProviderInput, provider *repository.EmailProvider, updating bool) error {
	input.Name = strings.TrimSpace(input.Name)
	input.Host = strings.TrimSpace(input.Host)
	input.Username = strings.TrimSpace(input.Username)
	input.Encryption = strings.ToLower(strings.TrimSpace(input.Encryption))
	input.FromName = strings.TrimSpace(input.FromName)
	input.FromEmail = strings.TrimSpace(input.FromEmail)
	input.ReplyToEmail = strings.TrimSpace(input.ReplyToEmail)
	if input.Name == "" || len(input.Name) > 120 {
		return errors.New("provider name must be between 1 and 120 characters")
	}
	if input.Host == "" || len(input.Host) > 255 || strings.ContainsAny(input.Host, " \t\r\n/@") {
		return errors.New("SMTP host must be a valid hostname or IP address")
	}
	if input.Port < 1 || input.Port > 65535 {
		return errors.New("SMTP port must be between 1 and 65535")
	}
	if input.Encryption != "tls" && input.Encryption != "starttls" {
		return errors.New("encryption must be TLS or STARTTLS")
	}
	if input.FromName == "" || len(input.FromName) > 200 || strings.ContainsAny(input.FromName, "\r\n") {
		return errors.New("From name is required and must not contain line breaks")
	}
	if !validEmailAddress(input.FromEmail) {
		return errors.New("From email must be a valid email address")
	}
	if input.ReplyToEmail != "" && !validEmailAddress(input.ReplyToEmail) {
		return errors.New("Reply-to email must be a valid email address")
	}
	if strings.ContainsAny(input.Username, "\r\n") || strings.ContainsAny(input.Password, "\r\n") {
		return errors.New("SMTP credentials must not contain line breaks")
	}
	if !input.AuthEnabled {
		input.Username, input.Password = "", ""
	} else {
		if input.Username == "" && (!updating || provider == nil || !provider.HasUsername()) {
			return errors.New("SMTP username is required when authentication is enabled")
		}
		if input.Password == "" && (!updating || provider == nil || !provider.HasPassword()) {
			return errors.New("SMTP password is required when authentication is enabled")
		}
	}
	if !input.Enabled {
		input.IsDefault = false
	}
	if provider != nil {
		provider.Name, provider.Host, provider.Port = input.Name, input.Host, input.Port
		provider.Encryption = input.Encryption
		provider.FromName, provider.FromEmail, provider.ReplyToEmail = input.FromName, input.FromEmail, input.ReplyToEmail
		provider.Enabled, provider.IsDefault = input.Enabled, input.IsDefault
	} else if updating {
		return errors.New("SMTP provider not found")
	} else {
		provider.Name, provider.Host, provider.Port = input.Name, input.Host, input.Port
		provider.Encryption = input.Encryption
		provider.FromName, provider.FromEmail, provider.ReplyToEmail = input.FromName, input.FromEmail, input.ReplyToEmail
		provider.Enabled, provider.IsDefault = input.Enabled, input.IsDefault
	}
	return nil
}

func (input emailProviderInput) smtpSettings() email.SMTPSettings {
	return email.SMTPSettings{Host: input.Host, Port: input.Port, Username: input.Username, Password: input.Password,
		Encryption: input.Encryption, FromName: input.FromName, FromEmail: input.FromEmail, ReplyToEmail: input.ReplyToEmail, UseSavedCredentials: input.AuthEnabled}
}

func validEmailAddress(raw string) bool {
	parsed, err := mail.ParseAddress(raw)
	return err == nil && parsed.Address != "" && strings.EqualFold(parsed.Address, raw)
}

func providerResponse(provider repository.EmailProvider) map[string]any {
	return map[string]any{"id": provider.ID.String(), "name": provider.Name, "host": provider.Host, "port": provider.Port,
		"has_username": provider.HasUsername(), "has_password": provider.HasPassword(), "encryption": provider.Encryption,
		"from_name": provider.FromName, "from_email": provider.FromEmail, "reply_to_email": provider.ReplyToEmail,
		"enabled": provider.Enabled, "is_default": provider.IsDefault,
		"created_at": provider.CreatedAt, "updated_at": provider.UpdatedAt}
}

func (h *AdminEmailProviders) writeTestFailure(w http.ResponseWriter, err error) {
	message := "SMTP test failed"
	if err != nil {
		message = err.Error()
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": false, "message": message}})
}

func safeProviderError(err error, password, username string) error {
	message := err.Error()
	for _, secret := range []string{password, username} {
		if secret != "" {
			message = strings.ReplaceAll(message, secret, "[redacted]")
		}
	}
	return fmt.Errorf("%s", message)
}

func (h *AdminEmailProviders) safeTestError(err error, input emailProviderInput, provider *repository.EmailProvider) error {
	password := input.Password
	if password == "" && provider != nil && provider.HasPassword() && h.cipher != nil {
		if decrypted, decryptErr := h.cipher.Decrypt(provider.PasswordEnc); decryptErr == nil {
			password = string(decrypted)
		}
	}
	username := input.Username
	if username == "" && input.AuthEnabled && provider != nil && provider.HasUsername() && h.cipher != nil {
		if decrypted, decryptErr := h.cipher.Decrypt(provider.UsernameEnc); decryptErr == nil {
			username = string(decrypted)
		}
	}
	return safeProviderError(err, password, username)
}
