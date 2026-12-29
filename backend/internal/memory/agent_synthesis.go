package memory

import (
	"context"
	"fmt"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/openrouter"
)

const agentSynthMaxLayerRunes = 3200

// AgentSynthLayer is one memory layer excerpt passed into unified agent synthesis.
type AgentSynthLayer struct {
	MemoryType string
	Role       string
	Content    string
}

// AgentSynthesizeUnifiedAnswer merges layer excerpts into one answer via chat when configured.
func (s *Service) AgentSynthesizeUnifiedAnswer(ctx context.Context, userID uuid.UUID, question string, layers []AgentSynthLayer, model string) (string, int64, error) {
	chat := s.chatForRole(ctx, userID, "synthesis")
	if chat == nil || len(layers) == 0 {
		return "", 0, nil
	}
	q := strings.TrimSpace(question)
	var b strings.Builder
	for i, L := range layers {
		body := strings.TrimSpace(L.Content)
		if body == "" {
			continue
		}
		if n := utf8.RuneCountInString(body); n > agentSynthMaxLayerRunes {
			r := []rune(body)
			body = string(r[:agentSynthMaxLayerRunes]) + "…"
		}
		mt := strings.ToLower(strings.TrimSpace(L.MemoryType))
		role := strings.TrimSpace(L.Role)
		fmt.Fprintf(&b, "### Layer %d (%s", i+1, mt)
		if role != "" {
			fmt.Fprintf(&b, ", role=%s", role)
		}
		b.WriteString(")\n")
		b.WriteString(body)
		b.WriteString("\n\n")
	}
	passages := strings.TrimSpace(b.String())
	if passages == "" {
		return "", 0, nil
	}

	system := `You are assisting with a unified memory query across multiple memory layers (e.g., RAG, wiki, episodic, graph, reflective).
Answer using ONLY the numbered layer excerpts below. If they do not contain enough information, say so plainly.

Rules:
- Prefer the same language as the user's question when possible.
- When you rely on a layer, cite inline as [L1], [L2], etc. matching the layer numbers in the excerpts.
- Do not invent facts that are not supported by the excerpts.
- If excerpts conflict, state the conflict briefly and avoid guessing.
- Be concise unless the question asks for detail.`

	user := fmt.Sprintf("Question:\n%s\n\nLayer excerpts:\n%s", q, passages)

	m := strings.TrimSpace(model)
	if s.userRegistryMode(ctx, userID) {
		m = chat.Model
	}
	var out string
	var tok int64
	var err error
	if m != "" {
		var u openrouter.ChatUsage
		out, u, err = chat.CompleteWithModel(ctx, m, system, user)
		tok = u.TotalTokens
	} else {
		var u openrouter.ChatUsage
		out, u, err = chat.Complete(ctx, system, user)
		tok = u.TotalTokens
	}
	if err != nil {
		return "", 0, err
	}
	if tok < 1 {
		tok = 1
	}
	if err := s.billPlatformTokens(ctx, userID, tok, &billing.UsageLedger{
		Operation:  "agent_synthesis",
		InstanceID: nil,
		MemoryType: "agent",
	}); err != nil {
		return "", 0, err
	}
	return strings.TrimSpace(out), tok, nil
}
