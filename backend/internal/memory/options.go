package memory

import (
	"strings"

	"github.com/n8node/maas/backend/internal/objectstore"
	"github.com/n8node/maas/backend/internal/openrouter"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/usersecrets"
)

type ServiceOption func(*Service)

func WithEmbedder(c *openrouter.EmbeddingClient) ServiceOption {
	return func(s *Service) {
		s.embed = c
	}
}

func WithChat(c *openrouter.ChatClient) ServiceOption {
	return func(s *Service) {
		s.chat = c
	}
}

// WithGardenerModels sets OpenRouter model IDs for Phase 0 triage and Phase 1 merge description. Empty values are ignored and resolved at runtime (see wiki_gardener.go).
func WithGardenerModels(triageModel, refactorModel string) ServiceOption {
	return func(s *Service) {
		s.gardenerTriageModel = triageModel
		s.gardenerRefactorModel = refactorModel
	}
}

// WithObjectStore enables optional S3-compatible storage for user-uploaded memory files.
func WithObjectStore(c *objectstore.Client) ServiceOption {
	return func(s *Service) {
		s.obj = c
	}
}

// WithUserLLMSettings enables per-user BYOK credential storage (encrypted). Cipher may be nil if no encryption key could be built (dedicated USER_LLM_SECRETS_KEY or JWT-derived key).
func WithUserLLMSettings(repo *repository.UserLLMSettingsRepo, cipher *usersecrets.Cipher) ServiceOption {
	return func(s *Service) {
		s.llmUserRepo = repo
		s.llmCipher = cipher
	}
}

// WithPlatformLLMSuperadmin stores superadmin-managed platform LLM credentials in the database (optional).
func WithPlatformLLMSuperadmin(repo *repository.PlatformLLMSettingsRepo) ServiceOption {
	return func(s *Service) {
		s.platformLLMRepo = repo
	}
}

// WithIngestModels sets OpenRouter models for document extraction and audio transcription.
func WithIngestModels(documentModel, transcribeModel string) ServiceOption {
	return func(s *Service) {
		s.documentModel = strings.TrimSpace(documentModel)
		s.transcribeModel = strings.TrimSpace(transcribeModel)
	}
}

// WithEventPublisher wires webhook/event dispatch for memory lifecycle notifications.
func WithEventPublisher(pub EventPublisher) ServiceOption {
	return func(s *Service) {
		s.events = pub
	}
}
