package memory

import (
	"context"
	"strings"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/openrouter"
	"github.com/n8node/maas/backend/internal/repository"
)

// resolveBYOK decrypts stored credentials when mode=byok.
func (s *Service) resolveBYOK(ctx context.Context, userID uuid.UUID) (*repository.UserLLMSettingsRow, string, error) {
	if s.llmUserRepo == nil || s.llmCipher == nil {
		return nil, "", nil
	}
	row, err := s.llmUserRepo.Get(ctx, userID)
	if err != nil || row == nil {
		return nil, "", err
	}
	if strings.ToLower(strings.TrimSpace(row.Mode)) != "byok" || len(row.APIKeyEnc) == 0 {
		return nil, "", nil
	}
	raw, err := s.llmCipher.Decrypt(row.APIKeyEnc)
	if err != nil {
		return nil, "", err
	}
	key := strings.TrimSpace(string(raw))
	if key == "" {
		return row, "", nil
	}
	return row, key, nil
}

func (s *Service) userUsesBYOK(ctx context.Context, userID uuid.UUID) bool {
	row, key, err := s.resolveBYOK(ctx, userID)
	return err == nil && row != nil && key != "" &&
		strings.TrimSpace(row.BaseURL) != "" &&
		strings.TrimSpace(row.ChatModel) != "" &&
		strings.TrimSpace(row.EmbeddingModel) != ""
}

// chatForUser returns the chat client for this user (BYOK when configured and valid, else platform).
func (s *Service) chatForUser(ctx context.Context, userID uuid.UUID) *openrouter.ChatClient {
	row, key, err := s.resolveBYOK(ctx, userID)
	if err == nil && row != nil && key != "" && strings.TrimSpace(row.BaseURL) != "" && strings.TrimSpace(row.ChatModel) != "" {
		return openrouter.NewChatClientRaw(row.BaseURL, key, row.ChatModel)
	}
	return s.chat
}

// embedForUser returns the embedding client for this user.
func (s *Service) embedForUser(ctx context.Context, userID uuid.UUID) *openrouter.EmbeddingClient {
	row, key, err := s.resolveBYOK(ctx, userID)
	if err == nil && row != nil && key != "" && strings.TrimSpace(row.BaseURL) != "" && strings.TrimSpace(row.EmbeddingModel) != "" {
		return openrouter.NewEmbeddingClientRaw(row.BaseURL, key, row.EmbeddingModel, openrouter.DefaultEmbedDim())
	}
	return s.embed
}

// billPlatformTokens debits plan tokens unless the user uses BYOK (then records usage with zero debit).
func (s *Service) billPlatformTokens(ctx context.Context, userID uuid.UUID, amount int64, ledger *billing.UsageLedger) error {
	if s.userUsesBYOK(ctx, userID) {
		return s.bill.ConsumeTokensWithUsage(ctx, userID, 0, ledger)
	}
	return s.bill.ConsumeTokensWithUsage(ctx, userID, amount, ledger)
}

// gardenerChatModelForUser returns BYOK chat model id when active (for CompleteWithModel override).
func (s *Service) gardenerChatModelForUser(ctx context.Context, userID uuid.UUID) string {
	row, key, err := s.resolveBYOK(ctx, userID)
	if err == nil && row != nil && key != "" && strings.TrimSpace(row.ChatModel) != "" {
		return strings.TrimSpace(row.ChatModel)
	}
	return ""
}

// gardenerTriageModelForCall uses the tenant chat model when BYOK is active; otherwise platform gardener/chat defaults.
func (s *Service) gardenerTriageModelForCall(ctx context.Context, userID uuid.UUID) string {
	if m := s.gardenerChatModelForUser(ctx, userID); m != "" {
		return m
	}
	return s.gardenerTriageModelResolved()
}

// gardenerRefactorModelForCall same as gardenerTriageModelForCall but for refactor step.
func (s *Service) gardenerRefactorModelForCall(ctx context.Context, userID uuid.UUID) string {
	if m := s.gardenerChatModelForUser(ctx, userID); m != "" {
		return m
	}
	return s.gardenerRefactorModelResolved()
}
