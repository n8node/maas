package handler

import (
	"encoding/json"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/n8node/maas/backend/internal/repository"
)

func validEmailProviderInput() emailProviderInput {
	return emailProviderInput{
		Name: "Primary", Host: "smtp.example.test", Port: 587, Encryption: "starttls",
		FromName: "Mnemoniqa", FromEmail: "mail@example.test", Enabled: true,
	}
}

func TestValidateEmailProviderAllowsUnauthenticatedSMTP(t *testing.T) {
	h := &AdminEmailProviders{}
	input := validEmailProviderInput()
	provider := &repository.EmailProvider{}
	if err := h.validateInput(&input, provider, false); err != nil {
		t.Fatalf("unauthenticated SMTP provider rejected: %v", err)
	}
}

func TestValidateEmailProviderKeepsPasswordWhenBlankOnEdit(t *testing.T) {
	h := &AdminEmailProviders{}
	input := validEmailProviderInput()
	input.AuthEnabled = true
	provider := &repository.EmailProvider{ID: uuid.New(), UsernameEnc: []byte("encrypted user"), PasswordEnc: []byte("encrypted password")}
	if err := h.validateInput(&input, provider, true); err != nil {
		t.Fatalf("existing password should be retained: %v", err)
	}
	if string(provider.UsernameEnc) != "encrypted user" {
		t.Fatal("provider username ciphertext was changed")
	}
	if string(provider.PasswordEnc) != "encrypted password" {
		t.Fatal("provider password ciphertext was changed")
	}
}

func TestValidateEmailProviderAllowsDisablingAuthentication(t *testing.T) {
	h := &AdminEmailProviders{}
	input := validEmailProviderInput()
	input.AuthEnabled = false
	provider := &repository.EmailProvider{ID: uuid.New(), UsernameEnc: []byte("encrypted user"), PasswordEnc: []byte("encrypted password")}
	if err := h.validateInput(&input, provider, true); err != nil {
		t.Fatalf("disabling SMTP authentication rejected: %v", err)
	}
}

func TestEmailProviderResponseNeverIncludesPassword(t *testing.T) {
	response, err := json.Marshal(providerResponse(repository.EmailProvider{
		ID: uuid.New(), Name: "Primary", UsernameEnc: []byte("sensitive-username"), PasswordEnc: []byte("sensitive-password"),
	}))
	if err != nil {
		t.Fatal(err)
	}
	if strings.Contains(string(response), "sensitive-password") || strings.Contains(string(response), "sensitive-username") || strings.Contains(string(response), "password_enc") || strings.Contains(string(response), "username_enc") {
		t.Fatalf("password leaked in API response: %s", response)
	}
	if !strings.Contains(string(response), `"has_password":true`) {
		t.Fatalf("response does not include password-presence indicator: %s", response)
	}
}
