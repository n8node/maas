package openrouter

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
	"io"
	"mime/multipart"
	"net/http"
	"strings"
	"time"
)

// TranscribeAudio calls OpenAI-compatible /audio/transcriptions (Whisper via OpenRouter).
func (c *ChatClient) TranscribeAudio(ctx context.Context, model, filename string, data []byte) (string, error) {
	if c == nil || c.APIKey == "" {
		return "", fmt.Errorf("openrouter: missing API key")
	}
	m := strings.TrimSpace(model)
	if m == "" {
		m = "openai/whisper-large-v3"
	}
	if len(data) == 0 {
		return "", fmt.Errorf("openrouter: empty audio")
	}
	fn := strings.TrimSpace(filename)
	if fn == "" {
		fn = "audio.mp3"
	}

	var buf bytes.Buffer
	w := multipart.NewWriter(&buf)
	if err := w.WriteField("model", m); err != nil {
		return "", err
	}
	if err := w.WriteField("response_format", "json"); err != nil {
		return "", err
	}
	part, err := w.CreateFormFile("file", fn)
	if err != nil {
		return "", err
	}
	if _, err := part.Write(data); err != nil {
		return "", err
	}
	if err := w.Close(); err != nil {
		return "", err
	}

	httpClient := c.HTTP
	if httpClient == nil {
		httpClient = &http.Client{Timeout: 300 * time.Second}
	}

	req, err := http.NewRequestWithContext(ctx, http.MethodPost, c.BaseURL+"/audio/transcriptions", &buf)
	if err != nil {
		return "", err
	}
	req.Header.Set("Content-Type", w.FormDataContentType())
	c.setAuthHeaders(req)

	res, err := httpClient.Do(req)
	if err != nil {
		return "", err
	}
	defer res.Body.Close()
	raw, _ := io.ReadAll(res.Body)
	if res.StatusCode < 200 || res.StatusCode >= 300 {
		return "", fmt.Errorf("transcribe http %d: %s", res.StatusCode, strings.TrimSpace(string(raw)))
	}
	var out struct {
		Text  string `json:"text"`
		Error *struct {
			Message string `json:"message"`
		} `json:"error"`
	}
	if err := json.Unmarshal(raw, &out); err != nil {
		return "", err
	}
	if out.Error != nil && out.Error.Message != "" {
		return "", fmt.Errorf("transcribe: %s", out.Error.Message)
	}
	text := strings.TrimSpace(out.Text)
	if text == "" {
		return "", fmt.Errorf("transcribe: empty transcript")
	}
	return text, nil
}
