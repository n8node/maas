package email

import (
	"context"
	"errors"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/n8node/maas/backend/internal/config"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/usersecrets"
)

var ErrProviderNotConfigured = errors.New("email delivery is not configured; add and enable an SMTP provider in Superadmin → Email settings")

// DynamicSender resolves the active database provider for every delivery, so settings take effect immediately.
// Existing SMTP environment configuration remains the fallback when no database provider is selected.
type DynamicSender struct {
	providers *repository.EmailProviderRepo
	cipher    *usersecrets.Cipher
	envConfig *config.Config
}

func NewDynamicSender(providers *repository.EmailProviderRepo, cipher *usersecrets.Cipher, envConfig *config.Config) *DynamicSender {
	return &DynamicSender{providers: providers, cipher: cipher, envConfig: envConfig}
}

func (s *DynamicSender) Configured() bool {
	if s == nil {
		return false
	}
	if s.providers == nil {
		return s.envConfig != nil && strings.TrimSpace(s.envConfig.SMTPHost) != ""
	}
	ctx, cancel := context.WithTimeout(context.Background(), 3*time.Second)
	defer cancel()
	provider, err := s.providers.GetDefault(ctx)
	if err == nil && provider != nil {
		return true
	}
	return s.envConfig != nil && strings.TrimSpace(s.envConfig.SMTPHost) != ""
}

func (s *DynamicSender) Send(ctx context.Context, message Message) error {
	sender, err := s.activeSender(ctx)
	if err != nil {
		return err
	}
	return sender.Send(ctx, message)
}

func (s *DynamicSender) activeSender(ctx context.Context) (*SMTPSender, error) {
	if s == nil {
		return nil, ErrProviderNotConfigured
	}
	if s.providers != nil {
		provider, err := s.providers.GetDefault(ctx)
		if err != nil {
			return nil, errors.New("could not load active SMTP provider")
		}
		if provider != nil {
			return s.senderForProvider(provider)
		}
	}
	if s.envConfig != nil && strings.TrimSpace(s.envConfig.SMTPHost) != "" {
		sender, err := NewSMTPSender(s.envConfig)
		if err != nil {
			return nil, errors.New("legacy SMTP environment configuration is invalid")
		}
		return sender, nil
	}
	return nil, ErrProviderNotConfigured
}

func (s *DynamicSender) senderForProvider(provider *repository.EmailProvider) (*SMTPSender, error) {
	if provider == nil {
		return nil, ErrProviderNotConfigured
	}
	username, password := "", ""
	if provider.HasUsername() || provider.HasPassword() {
		if s.cipher == nil {
			return nil, errors.New("SMTP credential encryption is not available; configure USER_LLM_SECRETS_KEY or JWT_SECRET")
		}
		if provider.HasUsername() {
			decrypted, err := s.cipher.Decrypt(provider.UsernameEnc)
			if err != nil {
				return nil, errors.New("could not decrypt SMTP credentials")
			}
			username = string(decrypted)
		}
		if provider.HasPassword() {
			decrypted, err := s.cipher.Decrypt(provider.PasswordEnc)
			if err != nil {
				return nil, errors.New("could not decrypt SMTP credentials")
			}
			password = string(decrypted)
		}
	}
	return NewSMTPSenderFromSettings(SMTPSettings{
		Host: provider.Host, Port: provider.Port, Username: username, Password: password,
		Encryption: provider.Encryption, FromName: provider.FromName, FromEmail: provider.FromEmail,
		ReplyToEmail: provider.ReplyToEmail,
	})
}

func (s *DynamicSender) SenderForTest(ctx context.Context, id uuid.UUID, settings SMTPSettings) (*SMTPSender, error) {
	if id == uuid.Nil {
		return NewSMTPSenderFromSettings(settings)
	}
	if s == nil || s.providers == nil {
		return nil, repository.ErrEmailProviderNotFound
	}
	provider, err := s.providers.Get(ctx, id)
	if err != nil {
		return nil, err
	}
	settings.Username = strings.TrimSpace(settings.Username)
	settings.Password = strings.TrimSpace(settings.Password)
	if settings.UseSavedCredentials && settings.Username == "" && provider.HasUsername() && s.cipher != nil {
		if username, decryptErr := s.cipher.Decrypt(provider.UsernameEnc); decryptErr == nil {
			settings.Username = string(username)
		}
	}
	if settings.Username == "" {
		settings.Password = ""
	} else if settings.UseSavedCredentials && settings.Password == "" && provider.HasPassword() {
		if s.cipher == nil {
			return nil, errors.New("SMTP credential encryption is not available; configure USER_LLM_SECRETS_KEY or JWT_SECRET")
		}
		password, err := s.cipher.Decrypt(provider.PasswordEnc)
		if err != nil {
			return nil, errors.New("could not decrypt SMTP credentials")
		}
		settings.Password = string(password)
	}
	return NewSMTPSenderFromSettings(settings)
}
