package memory

import (
	"context"
	"strings"
	"time"
)

const platformLLMCacheTTL = 5 * time.Second

// platformLLMResolved is the effective platform-wide LLM gateway config (non-BYOK path).
type platformLLMResolved struct {
	useDB bool

	baseURL string
	apiKey  string

	chatModel         string
	embeddingModel    string
	extractionModel   string
	gardenerTriage    string
	gardenerRefactor  string
	compilationModel  string
	reflectiveModel   string
	audioModel        string
	visionModel       string

	loadedAt time.Time
}

func (s *Service) InvalidatePlatformLLMCache() {
	if s == nil {
		return
	}
	s.platformMu.Lock()
	s.platformCached = nil
	s.platformMu.Unlock()
}

func (s *Service) resolvePlatformLLM(ctx context.Context) platformLLMResolved {
	if s.platformLLMRepo == nil {
		return platformLLMResolved{loadedAt: time.Now()}
	}
	s.platformMu.Lock()
	if c := s.platformCached; c != nil && time.Since(c.loadedAt) < platformLLMCacheTTL {
		out := *c
		s.platformMu.Unlock()
		return out
	}
	s.platformMu.Unlock()

	out := s.loadPlatformLLMFromDB(ctx)

	s.platformMu.Lock()
	s.platformCached = &out
	s.platformMu.Unlock()
	return out
}

func (s *Service) loadPlatformLLMFromDB(ctx context.Context) platformLLMResolved {
	now := time.Now()
	row, err := s.platformLLMRepo.Get(ctx)
	if err != nil || row == nil || !row.Enabled {
		return platformLLMResolved{loadedAt: now}
	}
	if s.llmCipher == nil || len(row.APIKeyEnc) == 0 {
		return platformLLMResolved{loadedAt: now}
	}
	raw, err := s.llmCipher.Decrypt(row.APIKeyEnc)
	if err != nil {
		return platformLLMResolved{loadedAt: now}
	}
	key := strings.TrimSpace(string(raw))
	if key == "" {
		return platformLLMResolved{loadedAt: now}
	}
	baseURL := strings.TrimSpace(row.BaseURL)
	if baseURL == "" && s.chat != nil {
		baseURL = strings.TrimSpace(s.chat.BaseURL)
	}
	if baseURL == "" && s.embed != nil {
		baseURL = strings.TrimSpace(s.embed.BaseURL)
	}
	if baseURL == "" {
		return platformLLMResolved{loadedAt: now}
	}

	chatModel := strings.TrimSpace(row.ChatModel)
	if chatModel == "" && s.chat != nil {
		chatModel = strings.TrimSpace(s.chat.Model)
	}

	embeddingModel := strings.TrimSpace(row.EmbeddingModel)
	if embeddingModel == "" && s.embed != nil {
		embeddingModel = strings.TrimSpace(s.embed.Model)
	}

	return platformLLMResolved{
		useDB:            true,
		baseURL:          baseURL,
		apiKey:           key,
		chatModel:        chatModel,
		embeddingModel:   embeddingModel,
		extractionModel:  strings.TrimSpace(row.ExtractionModel),
		gardenerTriage:   strings.TrimSpace(row.GardenerTriageModel),
		gardenerRefactor: strings.TrimSpace(row.GardenerRefactorModel),
		compilationModel: strings.TrimSpace(row.CompilationModel),
		reflectiveModel:  strings.TrimSpace(row.ReflectiveModel),
		audioModel:       strings.TrimSpace(row.AudioModel),
		visionModel:      strings.TrimSpace(row.VisionModel),
		loadedAt:         now,
	}
}
