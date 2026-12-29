package llm

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"
)

// HTTPAdapter performs real provider requests for connection/model checks. It
// never fabricates a successful response when credentials or the upstream are unavailable.
type HTTPAdapter struct {
	Provider    ProviderType
	BaseURL     string
	Credentials Credentials
	Client      *http.Client
}

func NewHTTPAdapter(provider ProviderType, baseURL string, credentials Credentials, client *http.Client) *HTTPAdapter {
	if client == nil {
		client = &http.Client{Timeout: 20 * time.Second}
	}
	return &HTTPAdapter{Provider: provider, BaseURL: strings.TrimRight(strings.TrimSpace(baseURL), "/"), Credentials: credentials, Client: client}
}

func (a *HTTPAdapter) TestModel(ctx context.Context, model string) error {
	if err := ValidateCredentials(a.Provider, a.Credentials); err != nil {
		return err
	}
	model = strings.TrimSpace(model)
	if model == "" {
		return fmt.Errorf("model is required")
	}
	if a.Provider == ProviderKieAI || a.Provider == ProviderYandexGPT || a.Provider == ProviderGigaChat {
		return fmt.Errorf("selected-model check is not implemented for %s", a.Provider)
	}
	body, _ := json.Marshal(map[string]any{"model": model, "messages": []map[string]string{{"role": "user", "content": "ping"}}, "max_tokens": 1})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(a.BaseURL, "/")+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	a.setBearer(req, a.Credentials["api_key"])
	resp, err := a.Client.Do(req)
	if err != nil {
		return fmt.Errorf("selected model request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("selected model returned HTTP %d", resp.StatusCode)
	}
	return nil
}

func (a *HTTPAdapter) TestConnection(ctx context.Context) error {
	if err := ValidateCredentials(a.Provider, a.Credentials); err != nil {
		return err
	}
	switch a.Provider {
	case ProviderYandexGPT:
		return a.testYandex(ctx)
	case ProviderGigaChat:
		return a.testGigaChat(ctx)
	case ProviderKieAI:
		return a.testKie(ctx)
	default:
		_, err := a.ListModels(ctx)
		return err
	}
}

func (a *HTTPAdapter) ListModels(ctx context.Context) ([]string, error) {
	models, err := a.ListDiscoveredModels(ctx)
	if err != nil {
		return nil, err
	}
	ids := make([]string, 0, len(models))
	for _, model := range models {
		ids = append(ids, model.ID)
	}
	return ids, nil
}

func (a *HTTPAdapter) ListDiscoveredModels(ctx context.Context) ([]DiscoveredModel, error) {
	if err := ValidateCredentials(a.Provider, a.Credentials); err != nil {
		return nil, err
	}
	if a.Provider == ProviderKieAI {
		models, err := a.listKieModels(ctx)
		if err != nil {
			return nil, err
		}
		return discoveredModels(models, nil), nil
	}
	if a.Provider == ProviderYandexGPT {
		return nil, fmt.Errorf("yandexgpt model catalog is configured manually")
	}
	base := a.BaseURL
	if base == "" {
		return nil, fmt.Errorf("base URL is required")
	}
	endpoints := []string{base + "/models"}
	if a.Provider == ProviderOpenRouter {
		endpoints = append(endpoints, base+"/embeddings/models", base+"/rerank/models", base+"/audio/transcriptions/models", base+"/models?output_modalities=all&limit=1000")
	}
	all := make([]DiscoveredModel, 0)
	var firstErr error
	for _, endpoint := range endpoints {
		models, err := a.listDiscoveredModelsFromEndpoint(ctx, endpoint)
		if err != nil {
			if firstErr == nil {
				firstErr = err
			}
			continue
		}
		all = append(all, models...)
	}
	if len(all) == 0 && firstErr != nil {
		return nil, firstErr
	}
	return mergeDiscoveredModels(all), nil
}

func (a *HTTPAdapter) listDiscoveredModelsFromEndpoint(ctx context.Context, endpoint string) ([]DiscoveredModel, error) {
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, endpoint, nil)
	if err != nil {
		return nil, err
	}
	a.setBearer(req, a.Credentials["api_key"])
	resp, err := a.Client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("provider models request failed: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 16<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("provider returned HTTP %d", resp.StatusCode)
	}
	var payload struct {
		Data []struct {
			ID           string `json:"id"`
			Architecture struct {
				InputModalities  []string `json:"input_modalities"`
				OutputModalities []string `json:"output_modalities"`
			} `json:"architecture"`
			Endpoints []string `json:"endpoints"`
		} `json:"data"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("invalid models response")
	}
	models := make([]DiscoveredModel, 0, len(payload.Data))
	for _, item := range payload.Data {
		id := strings.TrimSpace(item.ID)
		if id == "" {
			continue
		}
		models = append(models, DiscoveredModel{ID: id, Capabilities: capabilitiesFromCatalog(item.Architecture.InputModalities, item.Architecture.OutputModalities, item.Endpoints), EmbeddingDimensions: knownEmbeddingDimensions(id)})
	}
	return models, nil
}

func knownEmbeddingDimensions(modelID string) *int {
	switch strings.ToLower(strings.TrimSpace(modelID)) {
	case "openai/text-embedding-3-small", "text-embedding-3-small", "openai/text-embedding-ada-002", "text-embedding-ada-002":
		dimensions := 1536
		return &dimensions
	default:
		return nil
	}
}

func discoveredModels(ids []string, capabilities []Capability) []DiscoveredModel {
	models := make([]DiscoveredModel, 0, len(ids))
	for _, id := range ids {
		if strings.TrimSpace(id) != "" {
			models = append(models, DiscoveredModel{ID: strings.TrimSpace(id), Capabilities: capabilities})
		}
	}
	return models
}

func mergeDiscoveredModels(models []DiscoveredModel) []DiscoveredModel {
	byID := make(map[string]DiscoveredModel, len(models))
	order := make([]string, 0, len(models))
	for _, model := range models {
		model.ID = strings.TrimSpace(model.ID)
		if model.ID == "" {
			continue
		}
		current, exists := byID[model.ID]
		if !exists {
			order = append(order, model.ID)
			byID[model.ID] = model
			continue
		}
		current.Capabilities = mergeCapabilities(current.Capabilities, model.Capabilities)
		if model.EmbeddingDimensions != nil {
			current.EmbeddingDimensions = model.EmbeddingDimensions
		}
		byID[model.ID] = current
	}
	out := make([]DiscoveredModel, 0, len(order))
	for _, id := range order {
		out = append(out, byID[id])
	}
	return out
}

func mergeCapabilities(left, right []Capability) []Capability {
	seen := make(map[Capability]struct{}, len(left)+len(right))
	out := make([]Capability, 0, len(left)+len(right))
	for _, capability := range append(append([]Capability{}, left...), right...) {
		if _, exists := seen[capability]; exists {
			continue
		}
		seen[capability] = struct{}{}
		out = append(out, capability)
	}
	return out
}

func capabilitiesFromCatalog(inputModalities, outputModalities, endpoints []string) []Capability {
	capabilities := make([]Capability, 0, 3)
	contains := func(values []string, target string) bool {
		for _, value := range values {
			if strings.EqualFold(value, target) {
				return true
			}
		}
		return false
	}
	containsPath := func(values []string, target string) bool {
		for _, value := range values {
			if strings.Contains(strings.ToLower(value), target) {
				return true
			}
		}
		return false
	}
	if contains(outputModalities, "embeddings") || containsPath(endpoints, "/embeddings") {
		capabilities = append(capabilities, CapabilityEmbeddings)
	}
	if contains(outputModalities, "rerank") || containsPath(endpoints, "/rerank") {
		capabilities = append(capabilities, CapabilityReranking)
	}
	if contains(outputModalities, "transcription") || containsPath(endpoints, "/audio/transcriptions") {
		capabilities = append(capabilities, CapabilityAudio)
	}
	if contains(outputModalities, "text") || containsPath(endpoints, "/chat/completions") {
		capabilities = append(capabilities, CapabilityChat)
		if contains(inputModalities, "image") || contains(inputModalities, "file") || contains(inputModalities, "audio") || contains(inputModalities, "video") {
			capabilities = append(capabilities, CapabilityVision)
		}
	}
	return capabilities
}

func (a *HTTPAdapter) testYandex(ctx context.Context) error {
	if a.BaseURL == "" {
		return fmt.Errorf("base URL is required")
	}
	folder := strings.TrimSpace(a.Credentials["folder_id"])
	modelURI := "gpt://" + folder + "/yandexgpt/latest"
	body, _ := json.Marshal(map[string]any{"modelUri": modelURI, "completionOptions": map[string]any{"stream": false, "temperature": 0.1, "maxTokens": "1"}, "messages": []map[string]string{{"role": "user", "text": "ping"}}})
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(a.BaseURL, "/")+"/foundationModels/v1/completion", bytes.NewReader(body))
	if err != nil {
		return err
	}
	req.Header.Set("Content-Type", "application/json")
	a.setBearer(req, a.Credentials["api_key"])
	return checkHTTPStatus(a.Client.Do(req))
}

func (a *HTTPAdapter) testGigaChat(ctx context.Context) error {
	if a.BaseURL == "" {
		return fmt.Errorf("base URL is required")
	}
	key := strings.TrimSpace(a.Credentials["api_key"])
	tokenReq, err := http.NewRequestWithContext(ctx, http.MethodPost, strings.TrimRight(a.BaseURL, "/")+"/api/v2/oauth", strings.NewReader("scope="+strings.TrimSpace(a.Credentials["scope"])))
	if err != nil {
		return err
	}
	tokenReq.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	tokenReq.Header.Set("RqUID", strings.TrimSpace(a.Credentials["rquid"]))
	tokenReq.Header.Set("Authorization", "Basic "+base64.StdEncoding.EncodeToString([]byte(key)))
	resp, err := a.Client.Do(tokenReq)
	if err != nil {
		return fmt.Errorf("gigachat token request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("gigachat authentication returned HTTP %d", resp.StatusCode)
	}
	var token struct {
		AccessToken string `json:"access_token"`
	}
	if err := json.NewDecoder(io.LimitReader(resp.Body, 1<<20)).Decode(&token); err != nil || strings.TrimSpace(token.AccessToken) == "" {
		return fmt.Errorf("gigachat authentication returned no access token")
	}
	return nil
}

func (a *HTTPAdapter) listKieModels(ctx context.Context) ([]string, error) {
	if a.BaseURL == "" {
		return nil, fmt.Errorf("base URL is required")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(a.BaseURL, "/")+"/api/v1/chat/credit", nil)
	if err != nil {
		return nil, err
	}
	a.setBearer(req, a.Credentials["api_key"])
	resp, err := a.Client.Do(req)
	if err != nil {
		return nil, fmt.Errorf("kie.ai model catalog request failed: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return nil, fmt.Errorf("kie.ai returned HTTP %d", resp.StatusCode)
	}
	var payload struct {
		Code int    `json:"code"`
		Msg  string `json:"msg"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return nil, fmt.Errorf("invalid kie.ai response")
	}
	if payload.Code != 200 {
		return nil, fmt.Errorf("kie.ai returned API code %d: %s", payload.Code, strings.TrimSpace(payload.Msg))
	}
	return kieCanonicalModels(), nil
}

func kieCanonicalModels() []string {
	return []string{"grok-imagine/text-to-image", "grok-imagine/image-to-image", "flux-2/flex-text-to-image", "flux-2/flex-image-to-image", "flux-2/pro-text-to-image", "flux-2/pro-image-to-image", "bytedance/seedream-v4-text-to-image", "bytedance/seedream-v4-edit", "seedream/4.5-text-to-image", "seedream/4.5-edit", "seedream/5-lite-text-to-image", "seedream/5-lite-image-to-image", "google/nano-banana", "google/nano-banana-edit", "nano-banana-2", "google/imagen4-fast", "google/imagen4", "google/imagen4-ultra", "nano-banana-pro", "gpt-image/1.5-text-to-image", "gpt-image/1.5-image-to-image", "gpt-image-2-text-to-image", "gpt-image-2-image-to-image", "qwen/text-to-image", "qwen/image-to-image", "z-image/z-image", "ideogram/v3-text-to-image", "ideogram/v3-remix", "recraft/remove-background", "recraft/crisp-upscale", "topaz/image-upscale", "4o-image/generation", "flux-kontext/generation"}
}

func (a *HTTPAdapter) testKie(ctx context.Context) error {
	if a.BaseURL == "" {
		return fmt.Errorf("base URL is required")
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodGet, strings.TrimRight(a.BaseURL, "/")+"/api/v1/jobs/recordInfo?taskId=connection-check", nil)
	if err != nil {
		return err
	}
	a.setBearer(req, a.Credentials["api_key"])
	resp, err := a.Client.Do(req)
	if err != nil {
		return fmt.Errorf("kie.ai request failed: %w", err)
	}
	defer resp.Body.Close()
	body, _ := io.ReadAll(io.LimitReader(resp.Body, 1<<20))
	if resp.StatusCode == http.StatusUnauthorized {
		return fmt.Errorf("kie.ai authentication failed")
	}
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("kie.ai returned HTTP %d", resp.StatusCode)
	}
	var payload struct {
		Code int `json:"code"`
	}
	if err := json.Unmarshal(body, &payload); err != nil {
		return fmt.Errorf("invalid kie.ai response")
	}
	if payload.Code == 401 {
		return fmt.Errorf("kie.ai authentication failed")
	}
	// KIE returns 422 for a missing taskId; that proves the authenticated API
	// endpoint was reached, but it must not be presented as a model result.
	if payload.Code != 200 && payload.Code != 422 {
		return fmt.Errorf("kie.ai returned API code %d", payload.Code)
	}
	return nil
}

func (a *HTTPAdapter) setBearer(req *http.Request, key string) {
	req.Header.Set("Authorization", "Bearer "+strings.TrimSpace(key))
	req.Header.Set("Accept", "application/json")
}

func checkHTTPStatus(resp *http.Response, err error) error {
	if err != nil {
		return fmt.Errorf("provider request failed: %w", err)
	}
	defer resp.Body.Close()
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("provider returned HTTP %d", resp.StatusCode)
	}
	return nil
}
