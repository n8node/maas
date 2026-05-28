package memory

import (
	"context"
	"fmt"
	"path/filepath"
	"strings"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/billing"
)

// FileExtractResult is text plus optional LLM token usage from document/audio parsing.
type FileExtractResult struct {
	Text           string
	TokensConsumed int64
	Method         string // local, pdf_local, document_llm, transcribe
}

var audioExtensions = map[string]struct{}{
	"mp3": {}, "mpga": {}, "mpeg": {}, "mp4": {}, "m4a": {}, "wav": {},
	"webm": {}, "ogg": {}, "oga": {}, "flac": {}, "aac": {},
}

var legacyOfficeLLMExtensions = map[string]struct{}{
	"doc": {}, "ppt": {}, "xls": {},
}

// SupportedIngestExtensions lists file extensions accepted for ingest extraction.
func SupportedIngestExtensions() []string {
	return []string{
		"txt", "md", "markdown", "csv", "log", "tsv", "json", "html", "htm",
		"docx", "doc", "pdf", "pptx", "ppt", "xlsx", "xls",
		"mp3", "mpga", "mpeg", "mp4", "m4a", "wav", "webm", "ogg", "oga", "flac", "aac",
	}
}

func fileExtension(filename string) string {
	return strings.ToLower(strings.TrimPrefix(filepath.Ext(filename), "."))
}

func mimeTypeForExtension(ext string) string {
	switch ext {
	case "pdf":
		return "application/pdf"
	case "doc":
		return "application/msword"
	case "docx":
		return "application/vnd.openxmlformats-officedocument.wordprocessingml.document"
	case "pptx":
		return "application/vnd.openxmlformats-officedocument.presentationml.presentation"
	case "ppt":
		return "application/vnd.ms-powerpoint"
	case "xlsx":
		return "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
	case "xls":
		return "application/vnd.ms-excel"
	case "html", "htm":
		return "text/html"
	case "md", "markdown":
		return "text/markdown"
	case "json":
		return "application/json"
	case "csv":
		return "text/csv"
	case "mp3", "mpga", "mpeg":
		return "audio/mpeg"
	case "wav":
		return "audio/wav"
	case "m4a", "mp4":
		return "audio/mp4"
	case "webm":
		return "audio/webm"
	case "ogg", "oga":
		return "audio/ogg"
	case "flac":
		return "audio/flac"
	case "aac":
		return "audio/aac"
	default:
		return "text/plain"
	}
}

func isAudioExtension(ext string) bool {
	_, ok := audioExtensions[ext]
	return ok
}

func (s *Service) documentModelResolved() string {
	if v := strings.TrimSpace(s.documentModel); v != "" {
		return v
	}
	return "google/gemini-2.5-flash"
}

func (s *Service) transcribeModelResolved() string {
	if v := strings.TrimSpace(s.transcribeModel); v != "" {
		return v
	}
	return "openai/whisper-large-v3"
}

func (s *Service) extractTextFromFile(ctx context.Context, userID uuid.UUID, instanceID *uuid.UUID, memoryType, filename string, data []byte) (*FileExtractResult, error) {
	ext := fileExtension(filename)

	if isAudioExtension(ext) {
		return s.extractAudioTranscript(ctx, userID, instanceID, memoryType, filename, data)
	}

	if _, ok := legacyOfficeLLMExtensions[ext]; ok {
		return s.extractViaDocumentLLM(ctx, userID, instanceID, memoryType, filename, data, ext)
	}

	switch ext {
	case "txt", "md", "markdown", "csv", "log", "tsv", "json":
		text, err := decodeUTF8(data)
		if err != nil {
			return nil, err
		}
		return &FileExtractResult{Text: text, Method: "local"}, nil
	case "html", "htm":
		text, err := extractHTML(data)
		if err != nil {
			return nil, err
		}
		return &FileExtractResult{Text: text, Method: "local"}, nil
	case "docx":
		text, err := extractDOCX(data)
		if err != nil {
			return nil, err
		}
		return &FileExtractResult{Text: text, Method: "local"}, nil
	case "pptx":
		text, err := extractPPTX(data)
		if err != nil {
			return nil, err
		}
		return &FileExtractResult{Text: text, Method: "local"}, nil
	case "xlsx":
		text, err := extractXLSX(data)
		if err != nil {
			return nil, err
		}
		return &FileExtractResult{Text: text, Method: "local"}, nil
	case "pdf":
		localText, localErr := extractPDFLocal(data)
		if !pdfNeedsLLMFallback(localText, localErr) {
			return &FileExtractResult{Text: localText, Method: "pdf_local"}, nil
		}
		res, err := s.extractViaDocumentLLM(ctx, userID, instanceID, memoryType, filename, data, ext)
		if err != nil && localErr == nil && strings.TrimSpace(localText) != "" {
			return &FileExtractResult{Text: localText, Method: "pdf_local"}, nil
		}
		return res, err
	default:
		return nil, fmt.Errorf("unsupported file type .%s (supported: txt, md, html, docx, doc, pdf, pptx, ppt, xlsx, xls, mp3, wav, m4a, and more)", ext)
	}
}

func (s *Service) extractViaDocumentLLM(ctx context.Context, userID uuid.UUID, instanceID *uuid.UUID, memoryType, filename string, data []byte, ext string) (*FileExtractResult, error) {
	chat := s.chatForUser(ctx, userID)
	if chat == nil || strings.TrimSpace(chat.APIKey) == "" {
		return nil, ErrEmbeddingsDisabled
	}
	model := s.documentModelResolved()
	if v := s.chatOverrideForLLMRole(ctx, userID, "extraction"); v != "" {
		model = v
	}
	text, usage, err := chat.ExtractDocumentText(ctx, model, filename, mimeTypeForExtension(ext), data)
	if err != nil {
		return nil, fmt.Errorf("document extraction failed: %w", err)
	}
	text = strings.TrimSpace(text)
	if text == "" {
		return nil, fmt.Errorf("no extractable text from file")
	}
	tok := usage.TotalTokens
	if tok <= 0 {
		tok = estimateTokens(text)
	}
	if err := s.billPlatformTokens(ctx, userID, tok, &billing.UsageLedger{
		Operation:  "file_extract",
		InstanceID: instanceID,
		MemoryType: memoryType,
	}); err != nil {
		return nil, err
	}
	return &FileExtractResult{Text: text, TokensConsumed: tok, Method: "document_llm"}, nil
}

func (s *Service) extractAudioTranscript(ctx context.Context, userID uuid.UUID, instanceID *uuid.UUID, memoryType, filename string, data []byte) (*FileExtractResult, error) {
	chat := s.chatForUser(ctx, userID)
	if chat == nil || strings.TrimSpace(chat.APIKey) == "" {
		return nil, ErrEmbeddingsDisabled
	}
	model := s.transcribeModelResolved()
	text, err := chat.TranscribeAudio(ctx, model, filename, data)
	if err != nil {
		return nil, fmt.Errorf("audio transcription failed: %w", err)
	}
	tok := estimateTokens(text)
	if err := s.billPlatformTokens(ctx, userID, tok, &billing.UsageLedger{
		Operation:  "audio_transcribe",
		InstanceID: instanceID,
		MemoryType: memoryType,
	}); err != nil {
		return nil, err
	}
	return &FileExtractResult{Text: text, TokensConsumed: tok, Method: "transcribe"}, nil
}

// ExtractTextFromFile is a legacy local-only helper for tests and static validation.
func ExtractTextFromFile(filename string, data []byte) (string, error) {
	ext := fileExtension(filename)
	switch ext {
	case "txt", "md", "markdown", "csv", "log", "tsv", "json":
		return decodeUTF8(data)
	case "html", "htm":
		return extractHTML(data)
	case "docx":
		return extractDOCX(data)
	case "pptx":
		return extractPPTX(data)
	case "xlsx":
		return extractXLSX(data)
	case "pdf":
		return extractPDFLocal(data)
	default:
		return "", fmt.Errorf("unsupported file type .%s for local extract", ext)
	}
}

func extractHTML(data []byte) (string, error) {
	s, err := decodeUTF8(data)
	if err != nil {
		return "", err
	}
	s = tagStripper.ReplaceAllString(s, " ")
	return collapseSpace(s), nil
}
