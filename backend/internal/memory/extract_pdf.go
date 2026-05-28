package memory

import (
	"bytes"
	"fmt"
	"strings"

	"github.com/ledongthuc/pdf"
)

const minPDFLocalTextRunes = 80

func extractPDFLocal(data []byte) (string, error) {
	r, err := pdf.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", fmt.Errorf("pdf: %w", err)
	}
	var b strings.Builder
	n := r.NumPage()
	for i := 1; i <= n; i++ {
		p := r.Page(i)
		if p.V.IsNull() {
			continue
		}
		text, err := p.GetPlainText(nil)
		if err != nil {
			continue
		}
		text = strings.TrimSpace(text)
		if text == "" {
			continue
		}
		if b.Len() > 0 {
			b.WriteString("\n\n")
		}
		b.WriteString(text)
	}
	out := collapseSpace(b.String())
	if out == "" {
		return "", fmt.Errorf("pdf: no extractable text")
	}
	return out, nil
}

func pdfNeedsLLMFallback(text string, localErr error) bool {
	if localErr != nil {
		return true
	}
	return len([]rune(strings.TrimSpace(text))) < minPDFLocalTextRunes
}
