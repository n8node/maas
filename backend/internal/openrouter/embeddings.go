package openrouter

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"time"

	"github.com/n8node/maas/backend/internal/config"
)

const embedDim = 1536 // openai/text-embedding-3-small & ada-002 (must match rag_chunks.vector dimension)

// DefaultEmbedDim is the vector width stored in Postgres for RAG chunks.
func DefaultEmbedDim() int { return embedDim }

// EmbeddingClient calls OpenAI-compatible /embeddings.
type EmbeddingClient struct {
	BaseURL string
	APIKey  string
	Model   string
	// OutputDim is enforced when reading vectors (default embedDim). BYOK must use 1536-dim models for current DB schema.
	OutputDim int
	HTTP      *http.Client
}

func NewEmbeddingClient(cfg *config.Config) *EmbeddingClient {
	m := strings.TrimSpace(cfg.OpenRouterEmbeddingModel)
	if m == "" {
		m = "openai/text-embedding-3-small"
	}
	return &EmbeddingClient{
		BaseURL:   strings.TrimSuffix(cfg.OpenRouterBaseURL, "/"),
		APIKey:    strings.TrimSpace(cfg.OpenRouterAPIKey),
		Model:     m,
		OutputDim: embedDim,
		HTTP: &http.Client{
			Timeout: 120 * time.Second,
		},
	}
}

// NewEmbeddingClientRaw is used for BYOK; outputDim must match pgvector column width (1536 in this project).
func NewEmbeddingClientRaw(baseURL, apiKey, model string, outputDim int) *EmbeddingClient {
	if outputDim <= 0 {
		outputDim = embedDim
	}
	m := strings.TrimSpace(model)
	if m == "" {
		m = "text-embedding-3-small"
	}
	return &EmbeddingClient{
		BaseURL:   strings.TrimSuffix(strings.TrimSpace(baseURL), "/"),
		APIKey:    strings.TrimSpace(apiKey),
		Model:     m,
		OutputDim: outputDim,
		HTTP: &http.Client{
			Timeout: 120 * time.Second,
		},
	}
}

func (c *EmbeddingClient) effectiveDim() int {
	if c != nil && c.OutputDim > 0 {
		return c.OutputDim
	}
	return embedDim
}

func (c *EmbeddingClient) Dim() int { return c.effectiveDim() }

func embeddingEndpoint(base string) (string, error) {
	base = strings.TrimRight(strings.TrimSpace(base), "/")
	if base == "" {
		return "", fmt.Errorf("embeddings: missing base URL")
	}
	u, err := url.Parse(base)
	if err != nil || u.Scheme != "http" && u.Scheme != "https" || u.Host == "" {
		return "", fmt.Errorf("embeddings: invalid base URL")
	}
	path := strings.TrimRight(u.Path, "/")
	lowerPath := strings.ToLower(path)
	if strings.HasSuffix(lowerPath, "/chat/completions") {
		return "", fmt.Errorf("embeddings: base URL points to chat completions, not an API root")
	}
	if strings.HasSuffix(lowerPath, "/embeddings") {
		u.Path = path
		return u.String(), nil
	}
	if strings.EqualFold(u.Host, "openrouter.ai") && (path == "" || path == "/") {
		path = "/api/v1"
	}
	u.Path = strings.TrimRight(path, "/") + "/embeddings"
	return u.String(), nil
}

type embedRequest struct {
	Model string `json:"model"`
	Input any    `json:"input"`
}

type embedResponse struct {
	Data []struct {
		Embedding []float64 `json:"embedding"`
		Index     int       `json:"index"`
	} `json:"data"`
	Error *struct {
		Message string `json:"message"`
	} `json:"error"`
}

// Embed batches texts (OpenRouter allows multiple strings in one request).
func (c *EmbeddingClient) Embed(ctx context.Context, texts []string) ([][]float32, error) {
	if c.APIKey == "" {
		return nil, fmt.Errorf("openrouter: missing API key")
	}
	if c.Model == "" {
		return nil, fmt.Errorf("openrouter: missing embedding model")
	}
	if len(texts) == 0 {
		return nil, nil
	}
	body, err := json.Marshal(embedRequest{Model: c.Model, Input: texts})
	if err != nil {
		return nil, err
	}
	endpoint, err := embeddingEndpoint(c.BaseURL)
	if err != nil {
		return nil, err
	}
	req, err := http.NewRequestWithContext(ctx, http.MethodPost, endpoint, bytes.NewReader(body))
	if err != nil {
		return nil, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.APIKey)
	if strings.Contains(strings.ToLower(c.BaseURL), "openrouter.ai") {
		req.Header.Set("HTTP-Referer", "https://mnemoniqa.com")
		req.Header.Set("X-Title", "Mnemoniqa")
	}

	res, err := c.HTTP.Do(req)
	if err != nil {
		return nil, err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return nil, fmt.Errorf("embeddings http %d at %s using model %s: %s", res.StatusCode, endpoint, c.Model, strings.TrimSpace(string(raw)))
	}
	var out embedResponse
	if err := json.Unmarshal(raw, &out); err != nil {
		return nil, err
	}
	if out.Error != nil && out.Error.Message != "" {
		return nil, fmt.Errorf("embeddings: %s", out.Error.Message)
	}
	if len(out.Data) != len(texts) {
		return nil, fmt.Errorf("embeddings: expected %d vectors, got %d", len(texts), len(out.Data))
	}
	vecs := make([][]float32, len(texts))
	dim := c.effectiveDim()
	for i := range texts {
		e := out.Data[i].Embedding
		if len(e) != dim {
			return nil, fmt.Errorf("embeddings: dim %d != %d", len(e), dim)
		}
		v := make([]float32, dim)
		for j, x := range e {
			v[j] = float32(x)
		}
		vecs[i] = v
	}
	return vecs, nil
}

// EmbedOne embeds a single string (query).
func (c *EmbeddingClient) EmbedOne(ctx context.Context, text string) ([]float32, error) {
	v, err := c.Embed(ctx, []string{text})
	if err != nil {
		return nil, err
	}
	if len(v) != 1 {
		return nil, fmt.Errorf("embeddings: expected 1 vector")
	}
	return v[0], nil
}
