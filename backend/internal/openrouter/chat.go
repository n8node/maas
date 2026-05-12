package openrouter

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
	"time"

	"github.com/n8node/maas/backend/internal/config"
)

// ChatClient calls OpenRouter/OpenAI-compatible /chat/completions.
type ChatClient struct {
	BaseURL string
	APIKey  string
	Model   string
	HTTP    *http.Client
}

// NewChatClientRaw builds a client for BYOK (OpenAI-compatible base URL).
func NewChatClientRaw(baseURL, apiKey, model string) *ChatClient {
	m := strings.TrimSpace(model)
	if m == "" {
		m = "gpt-4o-mini"
	}
	return &ChatClient{
		BaseURL: strings.TrimSuffix(strings.TrimSpace(baseURL), "/"),
		APIKey:  strings.TrimSpace(apiKey),
		Model:   m,
		HTTP: &http.Client{
			Timeout: 120 * time.Second,
		},
	}
}

func NewChatClient(cfg *config.Config) *ChatClient {
	m := strings.TrimSpace(cfg.OpenRouterChatModel)
	if m == "" {
		m = "openai/gpt-4o-mini"
	}
	return &ChatClient{
		BaseURL: strings.TrimSuffix(cfg.OpenRouterBaseURL, "/"),
		APIKey:  strings.TrimSpace(cfg.OpenRouterAPIKey),
		Model:   m,
		HTTP: &http.Client{
			Timeout: 120 * time.Second,
		},
	}
}

type ChatUsage struct {
	PromptTokens     int64
	CompletionTokens int64
	TotalTokens      int64
}

// ChatMessage is one role/content pair for multi-turn chat completions.
type ChatMessage struct {
	Role    string `json:"role"`
	Content string `json:"content"`
}

type chatReq struct {
	Model       string              `json:"model"`
	Messages    []map[string]string `json:"messages"`
	Temperature float64             `json:"temperature,omitempty"`
}

type chatResp struct {
	Choices []struct {
		Message struct {
			Content string `json:"content"`
		} `json:"message"`
	} `json:"choices"`
	Usage struct {
		PromptTokens     int `json:"prompt_tokens"`
		CompletionTokens int `json:"completion_tokens"`
		TotalTokens      int `json:"total_tokens"`
	} `json:"usage"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

// Complete runs a single-turn chat (system + user) and returns assistant text + usage.
func (c *ChatClient) Complete(ctx context.Context, system, user string) (string, ChatUsage, error) {
	return c.CompleteWithModel(ctx, "", system, user)
}

// CompleteWithModel uses model when non-empty; otherwise c.Model.
func (c *ChatClient) CompleteWithModel(ctx context.Context, model, system, user string) (string, ChatUsage, error) {
	var u ChatUsage
	if c.APIKey == "" {
		return "", u, fmt.Errorf("openrouter: missing API key")
	}
	m := strings.TrimSpace(model)
	if m == "" {
		m = c.Model
	}
	if m == "" {
		return "", u, fmt.Errorf("openrouter: missing chat model")
	}
	body, err := json.Marshal(chatReq{
		Model: m,
		Messages: []map[string]string{
			{"role": "system", "content": system},
			{"role": "user", "content": user},
		},
		Temperature: 0.2,
	})
	if err != nil {
		return "", u, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return "", u, err
	}
	req.Header.Set("Content-Type", "application/json")
	c.setAuthHeaders(req)
	res, err := c.HTTP.Do(req)
	if err != nil {
		return "", u, err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", u, fmt.Errorf("chat http %d: %s", res.StatusCode, strings.TrimSpace(string(raw)))
	}
	var out chatResp
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", u, err
	}
	if out.Error != nil && out.Error.Message != "" {
		return "", u, fmt.Errorf("chat: %s", out.Error.Message)
	}
	if len(out.Choices) == 0 {
		return "", u, fmt.Errorf("chat: empty choices")
	}
	text := strings.TrimSpace(out.Choices[0].Message.Content)
	u.PromptTokens = int64(out.Usage.PromptTokens)
	u.CompletionTokens = int64(out.Usage.CompletionTokens)
	u.TotalTokens = int64(out.Usage.TotalTokens)
	if u.TotalTokens == 0 {
		u.TotalTokens = u.PromptTokens + u.CompletionTokens
	}
	return text, u, nil
}

// CompleteMessages runs a multi-turn chat (OpenAI-compatible message list).
func (c *ChatClient) CompleteMessages(ctx context.Context, model string, messages []ChatMessage, temperature float64) (string, ChatUsage, error) {
	var u ChatUsage
	if c.APIKey == "" {
		return "", u, fmt.Errorf("openrouter: missing API key")
	}
	if len(messages) == 0 {
		return "", u, fmt.Errorf("openrouter: no messages")
	}
	m := strings.TrimSpace(model)
	if m == "" {
		m = c.Model
	}
	if m == "" {
		return "", u, fmt.Errorf("openrouter: missing chat model")
	}
	payload := make([]map[string]string, 0, len(messages))
	for _, msg := range messages {
		r := strings.TrimSpace(msg.Role)
		if r != "system" && r != "user" && r != "assistant" {
			return "", u, fmt.Errorf("openrouter: invalid message role %q", msg.Role)
		}
		payload = append(payload, map[string]string{"role": r, "content": msg.Content})
	}
	temp := temperature
	if temp <= 0 {
		temp = 0.3
	}
	body, err := json.Marshal(chatReq{
		Model:       m,
		Messages:    payload,
		Temperature: temp,
	})
	if err != nil {
		return "", u, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return "", u, err
	}
	req.Header.Set("Content-Type", "application/json")
	c.setAuthHeaders(req)
	res, err := c.HTTP.Do(req)
	if err != nil {
		return "", u, err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", u, fmt.Errorf("chat http %d: %s", res.StatusCode, strings.TrimSpace(string(raw)))
	}
	var out chatResp
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", u, err
	}
	if out.Error != nil && out.Error.Message != "" {
		return "", u, fmt.Errorf("chat: %s", out.Error.Message)
	}
	if len(out.Choices) == 0 {
		return "", u, fmt.Errorf("chat: empty choices")
	}
	text := strings.TrimSpace(out.Choices[0].Message.Content)
	u.PromptTokens = int64(out.Usage.PromptTokens)
	u.CompletionTokens = int64(out.Usage.CompletionTokens)
	u.TotalTokens = int64(out.Usage.TotalTokens)
	if u.TotalTokens == 0 {
		u.TotalTokens = u.PromptTokens + u.CompletionTokens
	}
	return text, u, nil
}

func (c *ChatClient) setAuthHeaders(req *http.Request) {
	req.Header.Set("Authorization", "Bearer "+c.APIKey)
	if strings.Contains(strings.ToLower(c.BaseURL), "openrouter.ai") {
		req.Header.Set("HTTP-Referer", "https://mnemoniqa.com")
		req.Header.Set("X-Title", "Mnemoniqa")
	}
}
