package openrouter

import (
	"bytes"
	"context"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"strings"
)

const documentExtractSystemPrompt = `You extract readable text from uploaded documents for search indexing.
Return ONLY the document text in plain UTF-8.
Preserve headings, lists, and table cell values where possible.
Do not add commentary, markdown fences, or summaries.`

// ExtractDocumentText sends a file to a multimodal chat model (Gemini-compatible via OpenRouter).
func (c *ChatClient) ExtractDocumentText(ctx context.Context, model, filename, mimeType string, data []byte) (string, ChatUsage, error) {
	var u ChatUsage
	if c == nil || c.APIKey == "" {
		return "", u, fmt.Errorf("openrouter: missing API key")
	}
	m := strings.TrimSpace(model)
	if m == "" {
		m = c.Model
	}
	if m == "" {
		return "", u, fmt.Errorf("openrouter: missing document model")
	}
	if len(data) == 0 {
		return "", u, fmt.Errorf("openrouter: empty document")
	}
	mt := strings.TrimSpace(mimeType)
	if mt == "" {
		mt = "application/octet-stream"
	}
	fn := strings.TrimSpace(filename)
	if fn == "" {
		fn = "document.bin"
	}
	dataURI := fmt.Sprintf("data:%s;base64,%s", mt, base64.StdEncoding.EncodeToString(data))

	userParts := []map[string]any{
		{"type": "text", "text": "Extract all readable text from this file for indexing."},
		{"type": "file", "file": map[string]string{
			"filename":  fn,
			"file_data": dataURI,
		}},
	}
	userContent, err := json.Marshal(userParts)
	if err != nil {
		return "", u, err
	}

	type msg struct {
		Role    string          `json:"role"`
		Content json.RawMessage `json:"content"`
	}
	sysContent, _ := json.Marshal(documentExtractSystemPrompt)
	body, err := json.Marshal(map[string]any{
		"model":       m,
		"messages":    []msg{{Role: "system", Content: sysContent}, {Role: "user", Content: userContent}},
		"temperature": 0.1,
	})
	if err != nil {
		return "", u, err
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/chat/completions", bytes.NewReader(body))
	if err != nil {
		return "", u, err
	}
	req.Header.Set("Content-Type", "application/json")
	req.Header.Set("Authorization", "Bearer "+c.APIKey)

	res, err := c.HTTP.Do(req)
	if err != nil {
		return "", u, err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", u, fmt.Errorf("document extract http %d: %s", res.StatusCode, strings.TrimSpace(string(raw)))
	}
	var out chatResp
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", u, err
	}
	if out.Error != nil && out.Error.Message != "" {
		return "", u, fmt.Errorf("document extract: %s", out.Error.Message)
	}
	if len(out.Choices) == 0 {
		return "", u, fmt.Errorf("document extract: empty choices")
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
