package memory

import (
	"context"
	"encoding/json"
	"log/slog"
	"strings"
	"time"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/llm"
	"github.com/n8node/maas/backend/internal/llmproxy"
	"github.com/n8node/maas/backend/internal/openrouter"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/resource"
)

func (s *Service) userLLMMode(ctx context.Context, userID uuid.UUID) string {
	if s.llmUserRepo == nil {
		return "platform"
	}
	settings, err := s.llmUserRepo.Get(ctx, userID)
	if err != nil || settings == nil || strings.TrimSpace(settings.Mode) == "" {
		return "platform"
	}
	return strings.ToLower(strings.TrimSpace(settings.Mode))
}

func (s *Service) registryRoute(ctx context.Context, userID uuid.UUID, operation llm.Operation) (*repository.ResolvedLLMRoute, bool) {
	route, configured, err := s.resolveRegistryRoute(ctx, userID, operation)
	if err != nil {
		slog.Warn("memory: LLM registry route resolution failed", "operation", operation, "user_id", userID, "reason", "route_resolution_error")
		return nil, false
	}
	return route, configured
}

func (s *Service) resolveRegistryRoute(ctx context.Context, userID uuid.UUID, operation llm.Operation) (*repository.ResolvedLLMRoute, bool, error) {
	if s.llmProviderRepo == nil {
		return nil, false, nil
	}
	var organizationID *uuid.UUID
	mode := s.userLLMMode(ctx, userID)
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		organizationID = &scope.OwnerID
	} else if mode != "registry" && mode != "platform" {
		return nil, false, nil
	}
	route, err := s.llmProviderRepo.ResolveRoute(ctx, userID, organizationID, string(operation), mode)
	return route, route != nil, err
}

func (s *Service) registryRouteConfigured(ctx context.Context, userID uuid.UUID, operation llm.Operation) (bool, error) {
	if s.llmProviderRepo == nil {
		return false, nil
	}
	var organizationID *uuid.UUID
	mode := s.userLLMMode(ctx, userID)
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		organizationID = &scope.OwnerID
	} else if mode != "registry" && mode != "platform" {
		return false, nil
	}
	return s.llmProviderRepo.RouteConfigured(ctx, userID, organizationID, string(operation), mode)
}

func (s *Service) registryFallbackRoute(ctx context.Context, userID uuid.UUID, operation llm.Operation) (*repository.ResolvedLLMRoute, bool) {
	if s.llmProviderRepo == nil {
		return nil, false
	}
	var organizationID *uuid.UUID
	mode := s.userLLMMode(ctx, userID)
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		organizationID = &scope.OwnerID
	} else if mode != "registry" && mode != "platform" {
		return nil, false
	}
	route, err := s.llmProviderRepo.ResolveExplicitFallback(ctx, userID, organizationID, string(operation))
	if err != nil || route == nil {
		return nil, false
	}
	if mode == "registry" && route.ScopeType != "user" {
		return nil, false
	}
	return route, true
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
	return out, saved != nil
}

func sameUUID(a, b *uuid.UUID) bool {
	if a == nil || b == nil {
		return a == nil && b == nil
	}
	return *a == *b
}

func (s *Service) registryChatForUser(ctx context.Context, userID uuid.UUID, operation llm.Operation) (*openrouter.ChatClient, string, bool) {
	route, configured := s.registryRoute(ctx, userID, operation)
	if !configured || s.llmCipher == nil {
		return nil, "", false
	}
	if route.ProviderType != string(llm.ProviderOpenRouter) && route.ProviderType != string(llm.ProviderOpenAI) && route.ProviderType != string(llm.ProviderOpenAICompatible) && route.ProviderType != string(llm.ProviderOllama) && route.ProviderType != string(llm.ProviderDeepSeek) {
		return nil, "", false
	}
	if err := llm.ValidateRouting(string(operation), route.Capabilities); err != nil {
		return nil, "", false
	}
	credentials, ok := registryCredentials(route.AuthConfigEnc, s.llmCipher)
	if !ok || llm.ValidateCredentials(llm.NormalizeProviderType(route.ProviderType), credentials) != nil {
		return nil, "", false
	}
	var proxy *llmproxy.Config
	var proxyURLs []string
	var activeURL string
	if route.ProxyID != nil {
		item, secret, err := s.llmProviderRepo.GetProxy(ctx, *route.ProxyID)
		if err != nil || item == nil || !item.Enabled || item.ScopeType != route.ScopeType || !sameUUID(item.ScopeID, route.ScopeID) {
			return nil, "", false
		}
		username, err := s.llmCipher.Decrypt(secret.Username)
		if err != nil && len(secret.Username) > 0 {
			return nil, "", false
		}
		password, err := s.llmCipher.Decrypt(secret.Password)
		if err != nil && len(secret.Password) > 0 {
			return nil, "", false
		}
		proxy = &llmproxy.Config{Protocol: item.Protocol, Host: item.Host, Port: item.Port, Username: string(username), Password: string(password), AutoFailover: item.AutoFailover}
		if len(secret.URLs) > 0 {
			raw, decryptErr := s.llmCipher.Decrypt(secret.URLs)
			if decryptErr != nil || json.Unmarshal(raw, &proxyURLs) != nil {
				return nil, "", false
			}
		}
		if len(secret.ActiveURL) > 0 {
			raw, decryptErr := s.llmCipher.Decrypt(secret.ActiveURL)
			if decryptErr != nil {
				return nil, "", false
			}
			activeURL = strings.TrimSpace(string(raw))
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

func (s *Service) registryRouteMode(ctx context.Context, userID uuid.UUID, operation llm.Operation) (*repository.ResolvedLLMRoute, bool, bool) {
	scope, scoped := resource.ScopeFromContext(ctx)
	mode := s.userLLMMode(ctx, userID)
	if scoped && scope.OwnerType == resource.OwnerOrganization {
		route, ok := s.registryRoute(ctx, userID, operation)
		return route, ok, false
	}
	if mode == "registry" {
		route, ok := s.registryRoute(ctx, userID, operation)
		return route, ok, true
	}
	if mode == "platform" {
		route, ok := s.registryRoute(ctx, userID, operation)
		return route, ok, false
	}
	return nil, false, false
}

func (s *Service) registryModelForRole(ctx context.Context, userID uuid.UUID, operation llm.Operation) (string, bool) {
	route, configured, strict := s.registryRouteMode(ctx, userID, operation)
	if !configured {
		return "", strict
	}
	return route.Model, true
}

func operationForRole(role string) llm.Operation {
	switch strings.ToLower(strings.TrimSpace(role)) {
	case "extraction":
		return llm.OperationExtraction
	case "gardener":
		return llm.OperationGardener
	case "audio":
		return llm.OperationAudio
	case "vision":
		return llm.OperationVision
	default:
		return llm.OperationSynthesis
	}
}

func selectChatForRole(routeExists, strict bool, routedClient *openrouter.ChatClient, fallback func() *openrouter.ChatClient) *openrouter.ChatClient {
	if routeExists {
		return routedClient
	}
	if strict {
		return nil
	}
	return fallback()
}

func (s *Service) chatForRole(ctx context.Context, userID uuid.UUID, role string) *openrouter.ChatClient {
	op := operationForRole(role)
	_, routeExists, strict := s.registryRouteMode(ctx, userID, op)
	var routedClient *openrouter.ChatClient
	if routeExists {
		routedClient, _, _ = s.registryChatForUser(ctx, userID, op)
	}
	return selectChatForRole(routeExists, strict, routedClient, func() *openrouter.ChatClient {
		return s.chatForUser(ctx, userID)
	})
}

func registryEmbeddingOutputDimension(modelDimensions *int) int {
	if modelDimensions != nil && *modelDimensions == openrouter.DefaultEmbedDim() {
		return *modelDimensions
	}
	return openrouter.DefaultEmbedDim()
}

func (s *Service) registryEmbedForUser(ctx context.Context, userID uuid.UUID) (*openrouter.EmbeddingClient, bool) {
	route, configured, routeErr := s.resolveRegistryRoute(ctx, userID, llm.OperationEmbeddings)
	if routeErr != nil {
		slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "reason", "route_resolution_error")
		return nil, configured
	}
	if !configured {
		return nil, false
	}
	if route == nil {
		slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "reason", "route_not_resolved")
		return nil, true
	}
	if s.llmCipher == nil {
		slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "reason", "credential_cipher_unavailable")
		return nil, true
	}
	if route.ProviderType != string(llm.ProviderOpenRouter) && route.ProviderType != string(llm.ProviderOpenAI) && route.ProviderType != string(llm.ProviderOpenAICompatible) && route.ProviderType != string(llm.ProviderOllama) && route.ProviderType != string(llm.ProviderDeepSeek) {
		slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "reason", "unsupported_provider")
		return nil, true
	}
	if err := llm.ValidateRouting(string(llm.OperationEmbeddings), route.Capabilities); err != nil {
		slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "reason", "invalid_model_capability")
		return nil, true
	}
	credentials, ok := registryCredentials(route.AuthConfigEnc, s.llmCipher)
	if !ok || llm.ValidateCredentials(llm.NormalizeProviderType(route.ProviderType), credentials) != nil {
		slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "reason", "provider_credentials_unavailable")
		return nil, true
	}
	dim := registryEmbeddingOutputDimension(route.EmbeddingDimensions)
	var proxy *llmproxy.Config
	var proxyURLs []string
	var activeURL string
	if route.ProxyID != nil {
		item, secret, err := s.llmProviderRepo.GetProxy(ctx, *route.ProxyID)
		if err != nil || item == nil || !item.Enabled || item.ScopeType != route.ScopeType || !sameUUID(item.ScopeID, route.ScopeID) {
			slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "proxy_id", *route.ProxyID, "reason", "proxy_unavailable")
			return nil, true
		}
		username, err := s.llmCipher.Decrypt(secret.Username)
		if err != nil && len(secret.Username) > 0 {
			slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "proxy_id", *route.ProxyID, "reason", "proxy_credentials_decryption_failed")
			return nil, true
		}
		password, err := s.llmCipher.Decrypt(secret.Password)
		if err != nil && len(secret.Password) > 0 {
			slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "proxy_id", *route.ProxyID, "reason", "proxy_credentials_decryption_failed")
			return nil, true
		}
		proxy = &llmproxy.Config{Protocol: item.Protocol, Host: item.Host, Port: item.Port, Username: string(username), Password: string(password), AutoFailover: item.AutoFailover}
		if len(secret.URLs) > 0 {
			raw, decryptErr := s.llmCipher.Decrypt(secret.URLs)
			if decryptErr != nil || json.Unmarshal(raw, &proxyURLs) != nil {
				slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "proxy_id", *route.ProxyID, "reason", "proxy_pool_decryption_failed")
				return nil, true
			}
		}
		if len(secret.ActiveURL) > 0 {
			raw, decryptErr := s.llmCipher.Decrypt(secret.ActiveURL)
			if decryptErr != nil {
				slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "proxy_id", *route.ProxyID, "reason", "active_proxy_decryption_failed")
				return nil, true
			}
			activeURL = strings.TrimSpace(string(raw))
		}
	}
	configs, err := llmproxy.ProxyConfigs(proxyURLs, activeURL, proxy)
	if err != nil {
		slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "proxy_id", route.ProxyID, "reason", "invalid_proxy_configuration")
		return nil, true
	}
	httpClient, err := llmproxy.NewRotatingHTTPClient(ctx, configs, 120*time.Second)
	if err != nil {
		slog.Warn("memory: registry embeddings route unavailable", "operation", llm.OperationEmbeddings, "user_id", userID, "proxy_id", route.ProxyID, "reason", "proxy_transport_creation_failed")
		return nil, true
	}
	client := openrouter.NewEmbeddingClientRaw(route.BaseURL, credentials["api_key"], route.Model, dim)
	client.HTTP = httpClient
	return client, true
}
