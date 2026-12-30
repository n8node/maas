package memory

import (
	"context"
	"fmt"
	"log/slog"
	"strings"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/llm"
	"github.com/n8node/maas/backend/internal/openrouter"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/resource"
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
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		return false
	}
	mode := s.userLLMMode(ctx, userID)
	if mode == "registry" {
		return true
	}
	if mode != "byok" {
		return false
	}
	row, key, err := s.resolveBYOK(ctx, userID)
	return err == nil && row != nil && key != "" &&
		strings.TrimSpace(row.BaseURL) != "" &&
		strings.TrimSpace(row.ChatModel) != "" &&
		strings.TrimSpace(row.EmbeddingModel) != ""
}

func (s *Service) userRegistryMode(ctx context.Context, userID uuid.UUID) bool {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		return false
	}
	return s.userLLMMode(ctx, userID) == "registry"
}

// chatForUser returns the chat client for this user (BYOK when configured and valid, else platform DB or env).
func (s *Service) chatForUser(ctx context.Context, userID uuid.UUID) *openrouter.ChatClient {
	if s.userRegistryMode(ctx, userID) {
		client, _, configured := s.registryChatForUser(ctx, userID, llm.OperationSynthesis)
		if !configured {
			return nil
		}
		return client
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		if client, _, configured := s.registryChatForUser(ctx, userID, llm.OperationSynthesis); configured {
			return client
		}
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		if p := s.resolvePlatformLLM(ctx); p.useDB {
			chatModel := strings.TrimSpace(p.chatModel)
			if chatModel == "" {
				chatModel = "openai/gpt-4o-mini"
			}
			return openrouter.NewChatClientRaw(p.baseURL, p.apiKey, chatModel)
		}
		return s.chat
	}
	row, key, err := s.resolveBYOK(ctx, userID)
	if err == nil && row != nil && key != "" && strings.TrimSpace(row.BaseURL) != "" && strings.TrimSpace(row.ChatModel) != "" {
		return openrouter.NewChatClientRaw(row.BaseURL, key, row.ChatModel)
	}
	if p := s.resolvePlatformLLM(ctx); p.useDB {
		chatModel := strings.TrimSpace(p.chatModel)
		if chatModel == "" {
			chatModel = "openai/gpt-4o-mini"
		}
		return openrouter.NewChatClientRaw(p.baseURL, p.apiKey, chatModel)
	}
	return s.chat
}

func platformEmbeddingsUseRegistry(mode string, configured bool, lookupErr error) bool {
	return mode == "platform" && (configured || lookupErr != nil)
}

// embedForUser returns the embedding client for this user.
func (s *Service) embedForUser(ctx context.Context, userID uuid.UUID) *openrouter.EmbeddingClient {
	if scope, ok := resource.ScopeFromContext(ctx); !ok || scope.OwnerType != resource.OwnerOrganization {
		mode := s.userLLMMode(ctx, userID)
		if mode == "platform" {
			configured, err := s.registryRouteConfigured(ctx, userID, llm.OperationEmbeddings)
			if platformEmbeddingsUseRegistry(mode, configured, err) {
				if err != nil {
					slog.Warn("memory: platform embeddings route lookup failed", "operation", llm.OperationEmbeddings, "user_id", userID, "reason", "route_configuration_lookup_error", "error", err)
					return nil
				}
				client, routeSelected := s.registryEmbedForUser(ctx, userID)
				if !routeSelected {
					slog.Warn("memory: platform embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "reason", "configured_route_not_resolved")
				}
				return client
			}
		}
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization && s.configuredRegistryRoute(ctx, userID, llm.OperationEmbeddings) {
		client, routeSelected := s.registryEmbedForUser(ctx, userID)
		if routeSelected {
			return client
		}
		return nil
	}
	if s.userRegistryMode(ctx, userID) {
		client, ok := s.registryEmbedForUser(ctx, userID)
		if !ok {
			return nil
		}
		return client
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		if p := s.resolvePlatformLLM(ctx); p.useDB {
			emb := strings.TrimSpace(p.embeddingModel)
			if emb == "" {
				emb = "openai/text-embedding-3-small"
			}
			return openrouter.NewEmbeddingClientRaw(p.baseURL, p.apiKey, emb, openrouter.DefaultEmbedDim())
		}
		return s.embed
	}
	row, key, err := s.resolveBYOK(ctx, userID)
	if err == nil && row != nil && key != "" && strings.TrimSpace(row.BaseURL) != "" && strings.TrimSpace(row.EmbeddingModel) != "" {
		return openrouter.NewEmbeddingClientRaw(row.BaseURL, key, row.EmbeddingModel, openrouter.DefaultEmbedDim())
	}
	if p := s.resolvePlatformLLM(ctx); p.useDB {
		emb := strings.TrimSpace(p.embeddingModel)
		if emb == "" {
			emb = "openai/text-embedding-3-small"
		}
		return openrouter.NewEmbeddingClientRaw(p.baseURL, p.apiKey, emb, openrouter.DefaultEmbedDim())
	}
	return s.embed
}

// billPlatformTokens debits the active workspace's shared token buckets unless
// the user uses BYOK (then records usage with zero debit).
func (s *Service) billPlatformTokens(ctx context.Context, userID uuid.UUID, amount int64, ledger *billing.UsageLedger) error {
	if ledger != nil {
		if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
			actorID := scope.ActorID
			ledger.ActorID = &actorID
		}
	}
	scope, scoped := resource.ScopeFromContext(ctx)
	organizationOwner := scoped && scope.OwnerType == resource.OwnerOrganization
	if !organizationOwner && s.userUsesBYOK(ctx, userID) {
		return s.bill.ConsumeTokensWithUsage(ctx, userID, 0, ledger)
	}
	return s.bill.ConsumeTokensWithUsage(ctx, userID, amount, ledger)
}

// billPlatformTokensSplit debits sum(lines) once and records separate usage_events per line (platform mode).
// Under BYOK, records a single zero-debit usage row (first line only) for compatibility.
func (s *Service) billPlatformTokensSplit(ctx context.Context, userID uuid.UUID, instanceID *uuid.UUID, memoryType string, lines []billing.UsageSplitLine) error {
	var actorID *uuid.UUID
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		id := scope.ActorID
		actorID = &id
	}
	var filtered []billing.UsageSplitLine
	for _, l := range lines {
		op := strings.TrimSpace(l.Operation)
		if op == "" || l.Tokens <= 0 {
			continue
		}
		filtered = append(filtered, billing.UsageSplitLine{Operation: op, Tokens: l.Tokens})
	}
	if len(filtered) == 0 {
		return fmt.Errorf("billPlatformTokensSplit: no lines")
	}
	scope, scoped := resource.ScopeFromContext(ctx)
	organizationOwner := scoped && scope.OwnerType == resource.OwnerOrganization
	if !organizationOwner && s.userUsesBYOK(ctx, userID) {
		return s.bill.ConsumeTokensWithUsage(ctx, userID, 0, &billing.UsageLedger{
			Operation:  filtered[0].Operation,
			InstanceID: instanceID,
			MemoryType: memoryType,
			ActorID:    actorID,
		})
	}
	if len(filtered) == 1 {
		return s.billPlatformTokens(ctx, userID, filtered[0].Tokens, &billing.UsageLedger{
			Operation:  filtered[0].Operation,
			InstanceID: instanceID,
			MemoryType: memoryType,
			ActorID:    actorID,
		})
	}
	if actorID != nil {
		return s.bill.ConsumeTokensWithSplitUsage(ctx, userID, instanceID, memoryType, filtered)
	}
	return s.bill.ConsumeTokensWithSplitUsage(ctx, userID, instanceID, memoryType, filtered)
}

// chatOverrideForLLMRole returns an explicit model id for CompleteWithModel when configured (BYOK or platform DB).
func (s *Service) chatOverrideForLLMRole(ctx context.Context, userID uuid.UUID, role string) string {
	role = strings.ToLower(strings.TrimSpace(role))
	registryOperation := llm.OperationSynthesis
	switch role {
	case "extraction":
		registryOperation = llm.OperationExtraction
	case "compilation", "rag_synthesis", "reflective":
		registryOperation = llm.OperationSynthesis
	}
	if model, registryMode := s.registryModelForRole(ctx, userID, registryOperation); registryMode {
		if model != "" || s.userRegistryMode(ctx, userID) {
			return model
		}
		if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
			return model
		}
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		p := s.resolvePlatformLLM(ctx)
		if !p.useDB {
			return ""
		}
		switch role {
		case "extraction":
			return strings.TrimSpace(p.extractionModel)
		case "compilation", "rag_synthesis":
			return strings.TrimSpace(p.compilationModel)
		case "reflective":
			return strings.TrimSpace(p.reflectiveModel)
		}
		return ""
	}
	row, key, err := s.resolveBYOK(ctx, userID)
	if err == nil && row != nil && key != "" {
		switch role {
		case "extraction":
			if v := strings.TrimSpace(row.ExtractionModel); v != "" {
				return v
			}
		case "compilation", "rag_synthesis":
			if v := strings.TrimSpace(row.CompilationModel); v != "" {
				return v
			}
		case "reflective":
			if v := strings.TrimSpace(row.ReflectiveModel); v != "" {
				return v
			}
		}
		return ""
	}
	p := s.resolvePlatformLLM(ctx)
	if !p.useDB {
		return ""
	}
	switch role {
	case "extraction":
		if v := strings.TrimSpace(p.extractionModel); v != "" {
			return v
		}
	case "compilation", "rag_synthesis":
		if v := strings.TrimSpace(p.compilationModel); v != "" {
			return v
		}
	case "reflective":
		if v := strings.TrimSpace(p.reflectiveModel); v != "" {
			return v
		}
	}
	return ""
}

// gardenerTriageModelForCall picks the Phase 0 model for this caller context.
func (s *Service) gardenerTriageModelForCall(ctx context.Context, userID uuid.UUID) string {
	if model, registryMode := s.registryModelForRole(ctx, userID, llm.OperationGardener); registryMode {
		return model
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		p := s.resolvePlatformLLM(ctx)
		if p.useDB {
			if model := strings.TrimSpace(p.gardenerTriage); model != "" {
				return model
			}
			return strings.TrimSpace(p.chatModel)
		}
		return s.gardenerTriageModelResolved()
	}
	row, key, err := s.resolveBYOK(ctx, userID)
	if err == nil && row != nil && key != "" && strings.TrimSpace(row.BaseURL) != "" {
		if g := strings.TrimSpace(row.GardenerTriageModel); g != "" {
			return g
		}
		if c := strings.TrimSpace(row.ChatModel); c != "" {
			return c
		}
		if g := strings.TrimSpace(row.GardenerModel); g != "" {
			return g
		}
	}
	if p := s.resolvePlatformLLM(ctx); p.useDB {
		if g := strings.TrimSpace(p.gardenerTriage); g != "" {
			return g
		}
		if c := strings.TrimSpace(p.chatModel); c != "" {
			return c
		}
	}
	return s.gardenerTriageModelResolved()
}

// gardenerRefactorModelForCall picks the Phase 1 / refactor model for this caller context.
func (s *Service) gardenerRefactorModelForCall(ctx context.Context, userID uuid.UUID) string {
	if model, registryMode := s.registryModelForRole(ctx, userID, llm.OperationGardener); registryMode {
		return model
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		p := s.resolvePlatformLLM(ctx)
		if p.useDB {
			if model := strings.TrimSpace(p.gardenerRefactor); model != "" {
				return model
			}
			if model := strings.TrimSpace(p.gardenerTriage); model != "" {
				return model
			}
			return strings.TrimSpace(p.chatModel)
		}
		return s.gardenerRefactorModelResolved()
	}
	row, key, err := s.resolveBYOK(ctx, userID)
	if err == nil && row != nil && key != "" && strings.TrimSpace(row.BaseURL) != "" {
		if g := strings.TrimSpace(row.GardenerRefactorModel); g != "" {
			return g
		}
		if g := strings.TrimSpace(row.GardenerModel); g != "" {
			return g
		}
		if c := strings.TrimSpace(row.ChatModel); c != "" {
			return c
		}
	}
	if p := s.resolvePlatformLLM(ctx); p.useDB {
		if g := strings.TrimSpace(p.gardenerRefactor); g != "" {
			return g
		}
		if g := strings.TrimSpace(p.gardenerTriage); g != "" {
			return g
		}
		if c := strings.TrimSpace(p.chatModel); c != "" {
			return c
		}
	}
	return s.gardenerRefactorModelResolved()
}

// chatAvailableForUser reports whether a chat/transcription client can be built (BYOK or platform admin LLM).
func (s *Service) chatAvailableForUser(ctx context.Context, userID uuid.UUID) bool {
	chat := s.chatForUser(ctx, userID)
	return chat != nil && strings.TrimSpace(chat.APIKey) != ""
}

func selectDocumentExtractionClient(visionRouteExists bool, visionClient *openrouter.ChatClient, visionModel string, extractionRouteExists bool, extractionClient *openrouter.ChatClient, extractionModel string, fallback func() (*openrouter.ChatClient, string)) (*openrouter.ChatClient, string) {
	if visionRouteExists {
		return visionClient, visionModel
	}
	if extractionRouteExists {
		return extractionClient, extractionModel
	}
	return fallback()
}

func (s *Service) documentExtractionClientForUser(ctx context.Context, userID uuid.UUID) (*openrouter.ChatClient, string) {
	visionRouteExists := s.configuredRegistryRoute(ctx, userID, llm.OperationVision)
	var visionClient *openrouter.ChatClient
	var visionModel string
	if visionRouteExists {
		visionClient, visionModel, _ = s.registryChatForUser(ctx, userID, llm.OperationVision)
	}

	extractionRouteExists := s.configuredRegistryRoute(ctx, userID, llm.OperationExtraction)
	var extractionClient *openrouter.ChatClient
	var extractionModel string
	if extractionRouteExists {
		extractionClient, extractionModel, _ = s.registryChatForUser(ctx, userID, llm.OperationExtraction)
	}

	return selectDocumentExtractionClient(visionRouteExists, visionClient, visionModel, extractionRouteExists, extractionClient, extractionModel, func() (*openrouter.ChatClient, string) {
		if s.userRegistryMode(ctx, userID) {
			return nil, ""
		}
		return s.chatForRole(ctx, userID, "vision"), s.visionModelForCall(ctx, userID)
	})
}

// visionModelForCall picks the multimodal document model (platform admin or BYOK).
func (s *Service) visionModelForCall(ctx context.Context, userID uuid.UUID) string {
	if model, registryMode := s.registryModelForRole(ctx, userID, llm.OperationVision); registryMode {
		return model
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		p := s.resolvePlatformLLM(ctx)
		if !p.useDB {
			return ""
		}
		if model := strings.TrimSpace(p.visionModel); model != "" {
			return model
		}
		if model := strings.TrimSpace(p.extractionModel); model != "" {
			return model
		}
		return strings.TrimSpace(p.chatModel)
	}
	row, key, err := s.resolveBYOK(ctx, userID)
	if err == nil && row != nil && key != "" {
		if v := strings.TrimSpace(row.VisionModel); v != "" {
			return v
		}
		if v := strings.TrimSpace(row.ExtractionModel); v != "" {
			return v
		}
		if v := strings.TrimSpace(row.ChatModel); v != "" {
			return v
		}
		return ""
	}
	if p := s.resolvePlatformLLM(ctx); p.useDB {
		if v := strings.TrimSpace(p.visionModel); v != "" {
			return v
		}
		if v := strings.TrimSpace(p.extractionModel); v != "" {
			return v
		}
		if v := strings.TrimSpace(p.chatModel); v != "" {
			return v
		}
	}
	return ""
}

// audioModelForCall picks the transcription model (platform admin or BYOK).
func (s *Service) audioModelForCall(ctx context.Context, userID uuid.UUID) string {
	if model, registryMode := s.registryModelForRole(ctx, userID, llm.OperationAudio); registryMode {
		return model
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		if p := s.resolvePlatformLLM(ctx); p.useDB {
			return strings.TrimSpace(p.audioModel)
		}
		return ""
	}
	row, key, err := s.resolveBYOK(ctx, userID)
	if err == nil && row != nil && key != "" {
		if v := strings.TrimSpace(row.AudioModel); v != "" {
			return v
		}
		return ""
	}
	if p := s.resolvePlatformLLM(ctx); p.useDB {
		if v := strings.TrimSpace(p.audioModel); v != "" {
			return v
		}
	}
	return ""
}
