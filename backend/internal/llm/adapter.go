package llm

import (
	"context"
	"fmt"
	"strings"
)

// Credentials are provider-specific JSON-like values. The registry encrypts
// them before persistence; adapters receive them only on the server.
type Credentials map[string]string

type ProviderDescriptor struct {
	Type                   ProviderType
	DisplayName            string
	Capabilities           []Capability
	RequiresBaseURL        bool
	SupportsModelDiscovery bool
}

type DiscoveredModel struct {
	ID                  string
	Capabilities        []Capability
	EmbeddingDimensions *int
}

func Descriptors() []ProviderDescriptor {
	return []ProviderDescriptor{
		{Type: ProviderYandexGPT, DisplayName: "YandexGPT", Capabilities: []Capability{CapabilityChat, CapabilityStructured}, RequiresBaseURL: true, SupportsModelDiscovery: false},
		{Type: ProviderGigaChat, DisplayName: "GigaChat", Capabilities: []Capability{CapabilityChat, CapabilityStructured, CapabilityVision, CapabilityAudio}, RequiresBaseURL: true, SupportsModelDiscovery: true},
		{Type: ProviderKieAI, DisplayName: "Kie.ai", Capabilities: nil, RequiresBaseURL: true, SupportsModelDiscovery: true},
		{Type: ProviderOpenRouter, DisplayName: "OpenRouter", Capabilities: []Capability{CapabilityChat, CapabilityStructured, CapabilityEmbeddings, CapabilityVision, CapabilityAudio}, RequiresBaseURL: true, SupportsModelDiscovery: true},
		{Type: ProviderOpenAI, DisplayName: "OpenAI", Capabilities: []Capability{CapabilityChat, CapabilityStructured, CapabilityEmbeddings, CapabilityVision, CapabilityAudio}, RequiresBaseURL: true, SupportsModelDiscovery: true},
		{Type: ProviderAnthropic, DisplayName: "Anthropic", Capabilities: []Capability{CapabilityChat, CapabilityVision}, RequiresBaseURL: true, SupportsModelDiscovery: false},
		{Type: ProviderGemini, DisplayName: "Google Gemini", Capabilities: []Capability{CapabilityChat, CapabilityStructured, CapabilityEmbeddings, CapabilityVision, CapabilityAudio}, RequiresBaseURL: true, SupportsModelDiscovery: true},
		{Type: ProviderMistral, DisplayName: "Mistral", Capabilities: []Capability{CapabilityChat, CapabilityStructured, CapabilityEmbeddings, CapabilityVision, CapabilityAudio}, RequiresBaseURL: true, SupportsModelDiscovery: true},
		{Type: ProviderAzureOpenAI, DisplayName: "Azure OpenAI", Capabilities: []Capability{CapabilityChat, CapabilityStructured, CapabilityEmbeddings, CapabilityVision, CapabilityAudio}, RequiresBaseURL: true, SupportsModelDiscovery: false},
		{Type: ProviderDeepSeek, DisplayName: "DeepSeek", Capabilities: []Capability{CapabilityChat, CapabilityStructured}, RequiresBaseURL: true, SupportsModelDiscovery: true},
		{Type: ProviderOpenAICompatible, DisplayName: "OpenAI-compatible", Capabilities: []Capability{CapabilityChat, CapabilityStructured, CapabilityEmbeddings, CapabilityVision, CapabilityAudio, CapabilityReranking}, RequiresBaseURL: true, SupportsModelDiscovery: true},
		{Type: ProviderOllama, DisplayName: "Ollama", Capabilities: []Capability{CapabilityChat, CapabilityStructured, CapabilityEmbeddings, CapabilityVision}, RequiresBaseURL: true, SupportsModelDiscovery: true},
	}
}

func Descriptor(providerType ProviderType) (ProviderDescriptor, bool) {
	for _, item := range Descriptors() {
		if item.Type == providerType {
			return item, true
		}
	}
	return ProviderDescriptor{}, false
}

// Adapter is the common lifecycle contract. Concrete request methods are kept
// in provider clients because their wire formats and authentication differ.
type Adapter interface {
	Descriptor() ProviderDescriptor
	TestConnection(context.Context, Credentials) error
	ListModels(context.Context, Credentials) ([]string, error)
}

func ValidateCredentials(providerType ProviderType, credentials Credentials) error {
	if strings.TrimSpace(credentials["api_key"]) == "" && providerType != ProviderOllama {
		return fmt.Errorf("api key is required for %s", providerType)
	}
	switch providerType {
	case ProviderYandexGPT:
		if strings.TrimSpace(credentials["folder_id"]) == "" {
			return fmt.Errorf("folder_id is required for yandexgpt")
		}
	case ProviderGigaChat:
		if strings.TrimSpace(credentials["scope"]) == "" {
			return fmt.Errorf("scope is required for gigachat")
		}
	case ProviderAzureOpenAI:
		if strings.TrimSpace(credentials["deployment"]) == "" {
			return fmt.Errorf("deployment is required for azure openai")
		}
	}
	return nil
}
