package llm

import (
	"fmt"
	"strings"
)

type Operation string

const (
	OperationExtraction     Operation = "extraction_sgr"
	OperationGardener       Operation = "gardener"
	OperationSynthesis      Operation = "synthesis_agent"
	OperationAudio          Operation = "audio_transcription"
	OperationVision         Operation = "vision_ocr"
	OperationEmbeddings     Operation = "embeddings"
	OperationSearchIndexing Operation = "search_indexing"
	OperationReranking      Operation = "reranking"
)

func (o Operation) Valid() bool {
	switch o {
	case OperationExtraction, OperationGardener, OperationSynthesis, OperationAudio, OperationVision, OperationEmbeddings, OperationSearchIndexing, OperationReranking:
		return true
	default:
		return false
	}
}

type Capability string

const (
	CapabilityChat       Capability = "chat"
	CapabilityStructured Capability = "structured_output"
	CapabilityEmbeddings Capability = "embeddings"
	CapabilityAudio      Capability = "audio_transcription"
	CapabilityVision     Capability = "vision"
	CapabilityReranking  Capability = "reranking"
)

func (c Capability) Valid() bool {
	switch c {
	case CapabilityChat, CapabilityStructured, CapabilityEmbeddings, CapabilityAudio, CapabilityVision, CapabilityReranking:
		return true
	default:
		return false
	}
}

func CapabilityForOperation(op Operation) Capability {
	switch op {
	case OperationEmbeddings, OperationSearchIndexing:
		return CapabilityEmbeddings
	case OperationAudio:
		return CapabilityAudio
	case OperationVision:
		return CapabilityVision
	case OperationReranking:
		return CapabilityReranking
	default:
		return CapabilityChat
	}
}

type ProviderType string

const (
	ProviderYandexGPT        ProviderType = "yandexgpt"
	ProviderGigaChat         ProviderType = "gigachat"
	ProviderKieAI            ProviderType = "kie_ai"
	ProviderOpenRouter       ProviderType = "openrouter"
	ProviderOpenAI           ProviderType = "openai"
	ProviderAnthropic        ProviderType = "anthropic"
	ProviderGemini           ProviderType = "google_gemini"
	ProviderMistral          ProviderType = "mistral"
	ProviderAzureOpenAI      ProviderType = "azure_openai"
	ProviderDeepSeek         ProviderType = "deepseek"
	ProviderOpenAICompatible ProviderType = "openai_compatible"
	ProviderOllama           ProviderType = "ollama"
)

func NormalizeProviderType(raw string) ProviderType {
	value := strings.ToLower(strings.TrimSpace(raw))
	value = strings.ReplaceAll(value, "-", "_")
	switch value {
	case "yandex", "yandex_gpt":
		return ProviderYandexGPT
	case "giga_chat", "sber", "sber_gigachat":
		return ProviderGigaChat
	case "kie", "kie.ai", "kie_ai":
		return ProviderKieAI
	case "google", "gemini":
		return ProviderGemini
	case "azure":
		return ProviderAzureOpenAI
	case "openai-compatible", "openai_compatible":
		return ProviderOpenAICompatible
	case "ollama":
		return ProviderOllama
	case "":
		return ProviderOpenAICompatible
	default:
		return ProviderType(value)
	}
}

func Supports(capabilities []Capability, required Capability) bool {
	for _, capability := range capabilities {
		if capability == required {
			return true
		}
	}
	return false
}

func ValidateRouting(operation string, capabilities []Capability) error {
	op := Operation(strings.TrimSpace(operation))
	if !op.Valid() {
		return fmt.Errorf("unsupported LLM operation %q", operation)
	}
	if len(capabilities) == 0 {
		return fmt.Errorf("model capability metadata is missing; refresh provider models or set capabilities manually")
	}
	for _, capability := range capabilities {
		if !capability.Valid() {
			return fmt.Errorf("model capability metadata contains unsupported capability %q; refresh provider models", capability)
		}
	}
	required := CapabilityForOperation(op)
	if !Supports(capabilities, required) {
		return fmt.Errorf("model does not support capability %q required for operation %q", required, op)
	}
	return nil
}
