package memory

import (
	"context"
	"encoding/json"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/llm"
	"github.com/n8node/maas/backend/internal/llmproxy"
	"github.com/n8node/maas/backend/internal/openrouter"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/resource"
)

func (s *Service) registryRoute(ctx context.Context, userID uuid.UUID, operation llm.Operation) (*repository.ResolvedLLMRoute, bool) {
	if s.llmProviderRepo == nil {
		return nil, false
	}
	var organizationID *uuid.UUID
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		organizationID = &scope.OwnerID
	}
	route, err := s.llmProviderRepo.ResolveRoute(ctx, userID, organizationID, string(operation))
	return route, err == nil && route != nil
}

func (s *Service) registryFallbackRoute(ctx context.Context, userID uuid.UUID, operation llm.Operation) (*repository.ResolvedLLMRoute, bool) {
	if s.llmProviderRepo == nil {
		return nil, false
	}
	var organizationID *uuid.UUID
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		organizationID = &scope.OwnerID
	}
	route, err := s.llmProviderRepo.ResolveExplicitFallback(ctx, userID, organizationID, string(operation))
	return route, err == nil && route != nil
}

func registryCredentials(ciphertext []byte, cipher interface{ Decrypt([]byte) ([]byte, error) }) (map[string]string, bool) {
	if cipher == nil || len(ciphertext) == 0 {
		return nil, false
	}
	raw, err := cipher.Decrypt(ciphertext)
	if err != nil {
		return nil, false
	}
	var saved map[string]any
	if json.Unmarshal(raw, &saved) != nil {
		return nil, false
	}
	out := map[string]string{}
	for key, value := range saved {
		if key == "auth_config" {
			if nested, ok := value.(map[string]any); ok {
				for nestedKey, nestedValue := range nested {
					if text, ok := nestedValue.(string); ok {
						out[nestedKey] = text
					}
				}
			}
			continue
		}
		if text, ok := value.(string); ok {
			out[key] = text
		}
	}
	return out, strings.TrimSpace(out["api_key"]) != ""
}

func (s *Service) registryChatForUser(ctx context.Context, userID uuid.UUID, operation llm.Operation) (*openrouter.ChatClient, string, bool) {
	route, configured := s.registryRoute(ctx, userID, operation)
	if !configured || s.llmCipher == nil {
		return nil, "", configured
	}
	if route.ProviderType != string(llm.ProviderOpenRouter) && route.ProviderType != string(llm.ProviderOpenAI) && route.ProviderType != string(llm.ProviderOpenAICompatible) && route.ProviderType != string(llm.ProviderOllama) && route.ProviderType != string(llm.ProviderDeepSeek) {
		return nil, "", true
	}
	credentials, ok := registryCredentials(route.AuthConfigEnc, s.llmCipher)
	if !ok {
		return nil, "", true
	}
	var proxy *llmproxy.Config
	var proxyURLs []string
	var activeURL string
	if route.ProxyID != nil {
		if item, secret, err := s.llmProviderRepo.GetProxy(ctx, *route.ProxyID); err == nil && item != nil && item.Enabled {
			username, _ := s.llmCipher.Decrypt(secret.Username)
			password, _ := s.llmCipher.Decrypt(secret.Password)
			proxy = &llmproxy.Config{Protocol: item.Protocol, Host: item.Host, Port: item.Port, Username: string(username), Password: string(password), AutoFailover: item.AutoFailover}
			if raw, decryptErr := s.llmCipher.Decrypt(secret.URLs); decryptErr == nil {
				_ = json.Unmarshal(raw, &proxyURLs)
			}
			if raw, decryptErr := s.llmCipher.Decrypt(secret.ActiveURL); decryptErr == nil {
				activeURL = strings.TrimSpace(string(raw))
			}
		}
	}
	configs, err := llmproxy.ProxyConfigs(proxyURLs, activeURL, proxy)
	if err != nil {
		return nil, "", false
	}
	httpClient, err := llmproxy.NewRotatingHTTPClient(ctx, configs, 120*time.Second)
	if err != nil {
		return nil, "", false
	}
	client := openrouter.NewChatClientRaw(route.BaseURL, credentials["api_key"], route.Model)
	client.HTTP = httpClient
	return client, route.Model, true
}

func (s *Service) configuredRegistryRoute(ctx context.Context, userID uuid.UUID, operation llm.Operation) bool {
	_, configured := s.registryRoute(ctx, userID, operation)
	return configured
}

func (s *Service) chatForRole(ctx context.Context, userID uuid.UUID, role string) *openrouter.ChatClient {
	op := llm.OperationSynthesis
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "extraction":
		op = llm.OperationExtraction
	case "gardener":
		op = llm.OperationGardener
	case "audio":
		op = llm.OperationAudio
	case "vision":
		op = llm.OperationVision
	}
	if client, _, ok := s.registryChatForUser(ctx, userID, op); ok {
		return client
	}
	return s.chatForUser(ctx, userID)
}

func (s *Service) registryEmbedForUser(ctx context.Context, userID uuid.UUID) (*openrouter.EmbeddingClient, bool) {
	route, ok := s.registryRoute(ctx, userID, llm.OperationEmbeddings)
	if !ok || s.llmCipher == nil {
		return nil, false
	}
	if route.ProviderType != string(llm.ProviderOpenRouter) && route.ProviderType != string(llm.ProviderOpenAI) && route.ProviderType != string(llm.ProviderOpenAICompatible) && route.ProviderType != string(llm.ProviderOllama) && route.ProviderType != string(llm.ProviderDeepSeek) {
		return nil, false
	}
	credentials, ok := registryCredentials(route.AuthConfigEnc, s.llmCipher)
	if !ok {
		return nil, false
	}
	dim := openrouter.DefaultEmbedDim()
	if route.EmbeddingDimensions != nil {
		dim = *route.EmbeddingDimensions
	}
	if dim != openrouter.DefaultEmbedDim() {
		return nil, false
	}
	var proxy *llmproxy.Config
	var proxyURLs []string
	var activeURL string
	if route.ProxyID != nil {
		if item, secret, err := s.llmProviderRepo.GetProxy(ctx, *route.ProxyID); err == nil && item != nil && item.Enabled {
			username, _ := s.llmCipher.Decrypt(secret.Username)
			password, _ := s.llmCipher.Decrypt(secret.Password)
			proxy = &llmproxy.Config{Protocol: item.Protocol, Host: item.Host, Port: item.Port, Username: string(username), Password: string(password), AutoFailover: item.AutoFailover}
			if raw, decryptErr := s.llmCipher.Decrypt(secret.URLs); decryptErr == nil {
				_ = json.Unmarshal(raw, &proxyURLs)
			}
			if raw, decryptErr := s.llmCipher.Decrypt(secret.ActiveURL); decryptErr == nil {
				activeURL = strings.TrimSpace(string(raw))
			}
		}
	}
	configs, err := llmproxy.ProxyConfigs(proxyURLs, activeURL, proxy)
	if err != nil {
		return nil, false
	}
	httpClient, err := llmproxy.NewRotatingHTTPClient(ctx, configs, 120*time.Second)
	if err != nil {
		return nil, false
	}
	client := openrouter.NewEmbeddingClientRaw(route.BaseURL, credentials["api_key"], route.Model, dim)
	client.HTTP = httpClient
	return client, true
}
