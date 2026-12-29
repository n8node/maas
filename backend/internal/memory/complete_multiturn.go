package memory

import (
	"context"
	"fmt"
	"strings"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/openrouter"
)

// CompleteMultiTurn runs a chat completion with full message history and bills the user.
func (s *Service) CompleteMultiTurn(ctx context.Context, userID uuid.UUID, model string, messages []openrouter.ChatMessage, operation string) (string, int64, error) {
	chat := s.chatForUser(ctx, userID)
	if chat == nil {
		return "", 0, fmt.Errorf("language model is not configured for this account")
	}
	if len(messages) == 0 {
		return "", 0, fmt.Errorf("no messages")
	}
	m := strings.TrimSpace(model)
	if s.userRegistryMode(ctx, userID) {
		m = chat.Model
	}
	out, u, err := chat.CompleteMessages(ctx, m, messages, 0.25)
	if err != nil {
		return "", 0, err
	}
	tok := u.TotalTokens
	if tok < 1 {
		tok = 1
	}
	op := strings.TrimSpace(operation)
	if op == "" {
		op = "agent_synthesis"
	}
	if err := s.billPlatformTokens(ctx, userID, tok, &billing.UsageLedger{
		Operation:  op,
		InstanceID: nil,
		MemoryType: "agent",
	}); err != nil {
		return "", 0, err
	}
	return strings.TrimSpace(out), tok, nil
}
