package llm

import (
	"context"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
)

// TestOperation executes a minimal provider request for a configured route.
// The request is deliberately small and only validates the provider response;
// it never returns upstream response bodies to callers.
func (a *HTTPAdapter) TestOperation(ctx context.Context, operation Operation, model string, embeddingDimensions *int) error {
	if _, ok := Descriptor(a.Provider); !ok {
		return fmt.Errorf("unsupported provider %q", a.Provider)
	}
	if !operation.Valid() {
		return fmt.Errorf("unsupported LLM operation %q", operation)
	}
	if err := ValidateCredentials(a.Provider, a.Credentials); err != nil {
		return err
	}
	model = strings.TrimSpace(model)
	if model == "" {
		return fmt.Errorf("model is required")
	}
	switch operation {
	case OperationEmbeddings, OperationSearchIndexing:
		return a.testEmbeddings(ctx, model, embeddingDimensions)
	default:
		return a.testChat(ctx, model)
	}
}

func (a *HTTPAdapter) testEmbeddings(ctx context.Context, model string, dimensions *int) error {
	if a.Provider == ProviderGemini {
		return fmt.Errorf("embeddings test is not implemented for %s", a.Provider)
	}
	endpoint, err := openAIEndpoint(a.BaseURL, "/embeddings")
	if err != nil {
		return err
	}
	body, err := json.Marshal(map[string]any{"model": model, "input": []string{"route test"}})
	if err != nil {
		return err
	}
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	a.setBearer(request, a.Credentials["api_key"])
	response, err := a.Client.Do(request)
	if err != nil {
		return fmt.Errorf("embeddings request failed: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("embeddings provider returned HTTP %d", response.StatusCode)
	}
	var payload struct {
		Data []struct {
			Embedding []float64 `json:"embedding"`
		} `json:"data"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil {
		return fmt.Errorf("embeddings response is invalid")
	}
	if payload.Error != nil && payload.Error.Message != "" {
		return fmt.Errorf("embeddings request was rejected")
	}
	if len(payload.Data) == 0 || len(payload.Data[0].Embedding) == 0 {
		return fmt.Errorf("embeddings response contained no vector")
	}
	if dimensions != nil && *dimensions > 0 && len(payload.Data[0].Embedding) != *dimensions {
		return fmt.Errorf("embeddings dimension %d does not match configured dimension %d", len(payload.Data[0].Embedding), *dimensions)
	}
	return nil
}

func (a *HTTPAdapter) testChat(ctx context.Context, model string) error {
	switch a.Provider {
	case ProviderAnthropic:
		return a.testAnthropicChat(ctx, model)
	case ProviderGemini:
		return a.testGeminiChat(ctx, model)
	case ProviderYandexGPT:
		return a.testYandexChat(ctx, model)
	case ProviderGigaChat:
		return a.testGigaChatRequest(ctx, model)
	default:
		return a.testOpenAIChat(ctx, model)
	}
}

func (a *HTTPAdapter) testOpenAIChat(ctx context.Context, model string) error {
	endpoint, err := openAIEndpoint(a.BaseURL, "/chat/completions")
	if err != nil {
		return err
	}
	body, _ := json.Marshal(map[string]any{"model": model, "messages": []map[string]string{{"role": "user", "content": "route test"}}, "max_tokens": 1})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	a.setBearer(request, a.Credentials["api_key"])
	response, err := a.Client.Do(request)
	return validateChatResponse(response, err, "chat")
}

func (a *HTTPAdapter) testAnthropicChat(ctx context.Context, model string) error {
	endpoint, err := openAIEndpoint(a.BaseURL, "/messages")
	if err != nil {
		return err
	}
	body, _ := json.Marshal(map[string]any{"model": model, "max_tokens": 1, "messages": []map[string]string{{"role": "user", "content": "route test"}}})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("x-api-key", strings.TrimSpace(a.Credentials["api_key"]))
	version := strings.TrimSpace(a.Credentials["anthropic_version"])
	if version == "" {
		version = "2023-06-01"
	}
	request.Header.Set("anthropic-version", version)
	response, err := a.Client.Do(request)
	return validateAnthropicResponse(response, err)
}

func (a *HTTPAdapter) testGeminiChat(ctx context.Context, model string) error {
	base := strings.TrimRight(strings.TrimSpace(a.BaseURL), "/")
	if base == "" {
		return fmt.Errorf("base URL is required")
	}
	path := "/v1beta/models/" + url.PathEscape(model) + ":generateContent"
	if strings.HasSuffix(strings.ToLower(base), "/v1beta") {
		path = "/models/" + url.PathEscape(model) + ":generateContent"
	}
	endpoint := base + path + "?key=" + url.QueryEscape(strings.TrimSpace(a.Credentials["api_key"]))
	body, _ := json.Marshal(map[string]any{"contents": []map[string]any{{"parts": []map[string]string{{"text": "route test"}}}}})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	response, err := a.Client.Do(request)
	if err != nil {
		return fmt.Errorf("chat request failed: %w", err)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("chat provider returned HTTP %d", response.StatusCode)
	}
	var payload struct {
		Candidates []struct {
			Content struct {
				Parts []struct {
					Text string `json:"text"`
				} `json:"parts"`
			} `json:"content"`
		} `json:"candidates"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil || len(payload.Candidates) == 0 {
		return fmt.Errorf("chat response is invalid")
	}
	return nil
}

func (a *HTTPAdapter) testYandexChat(ctx context.Context, model string) error {
	if strings.TrimSpace(a.Credentials["folder_id"]) == "" {
		return fmt.Errorf("folder_id is required for yandexgpt")
	}
	endpoint, err := openAIEndpoint(a.BaseURL, "/foundationModels/v1/completion")
	if err != nil {
		return err
	}
	body, _ := json.Marshal(map[string]any{"modelUri": "gpt://" + strings.TrimSpace(a.Credentials["folder_id"]) + "/" + model, "completionOptions": map[string]any{"stream": false, "maxTokens": "1"}, "messages": []map[string]string{{"role": "user", "text": "route test"}}})
	request, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, strings.NewReader(string(body)))
	if err != nil {
		return err
	}
	request.Header.Set("Content-Type", "application/json")
	a.setBearer(request, a.Credentials["api_key"])
	return checkHTTPStatus(a.Client.Do(request))
}

func (a *HTTPAdapter) testGigaChatRequest(ctx context.Context, model string) error {
	if strings.TrimSpace(a.Credentials["scope"]) == "" {
		return fmt.Errorf("scope is required for gigachat")
	}
	// GigaChat uses the existing OAuth check to obtain a short-lived token.
	if err := a.testGigaChat(ctx); err != nil {
		return err
	}
	return fmt.Errorf("chat test is not implemented for %s", a.Provider)
}

func openAIEndpoint(base, suffix string) (string, error) {
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	if base == "" {
		return "", fmt.Errorf("base URL is required")
	}
	lower := strings.ToLower(base)
	if strings.HasSuffix(lower, suffix) {
		return base, nil
	}
	return base + suffix, nil
}

func validateAnthropicResponse(response *http.Response, requestErr error) error {
	if requestErr != nil {
		return fmt.Errorf("chat request failed: %w", requestErr)
	}
	if response == nil {
		return fmt.Errorf("chat request failed")
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("chat provider returned HTTP %d", response.StatusCode)
	}
	var payload struct {
		Content []struct {
			Text string `json:"text"`
		} `json:"content"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil || len(payload.Content) == 0 {
		return fmt.Errorf("chat response is invalid")
	}
	return nil
}

func validateChatResponse(response *http.Response, requestErr error, operation string) error {
	if requestErr != nil {
		return fmt.Errorf("%s request failed: %w", operation, requestErr)
	}
	if response == nil {
		return fmt.Errorf("%s request failed", operation)
	}
	defer response.Body.Close()
	if response.StatusCode < 200 || response.StatusCode >= 300 {
		return fmt.Errorf("%s provider returned HTTP %d", operation, response.StatusCode)
	}
	var payload struct {
		Choices []struct {
			Message struct {
				Content string `json:"content"`
			} `json:"message"`
		} `json:"choices"`
	}
	if err := json.NewDecoder(response.Body).Decode(&payload); err != nil || len(payload.Choices) == 0 {
		return fmt.Errorf("%s response is invalid", operation)
	}
	return nil
}
