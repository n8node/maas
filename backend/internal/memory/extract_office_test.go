package memory

import (
	"archive/zip"
	"bytes"
	"errors"
	"strings"
	"testing"

	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func TestExtractPPTX(t *testing.T) {
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	slide, err := w.Create("ppt/slides/slide1.xml")
	require.NoError(t, err)
	_, err = slide.Write([]byte(`<p:sld><a:t>Hello slide</a:t><a:t>Second line</a:t></p:sld>`))
	require.NoError(t, err)
	require.NoError(t, w.Close())

	text, err := extractPPTX(buf.Bytes())
	require.NoError(t, err)
	assert.Contains(t, text, "Hello slide")
	assert.Contains(t, text, "Second line")
}

func TestExtractXLSX(t *testing.T) {
	var buf bytes.Buffer
	w := zip.NewWriter(&buf)
	shared, err := w.Create("xl/sharedStrings.xml")
	require.NoError(t, err)
	_, err = shared.Write([]byte(`<sst><si><t>Cell A</t></si><si><t>Cell B</t></si></sst>`))
	require.NoError(t, err)
	require.NoError(t, w.Close())

	text, err := extractXLSX(buf.Bytes())
	require.NoError(t, err)
	assert.Contains(t, text, "Cell A")
	assert.Contains(t, text, "Cell B")
}

func TestPDFNeedsLLMFallback(t *testing.T) {
	assert.True(t, pdfNeedsLLMFallback("", errors.New("pdf parse failed")))
	assert.True(t, pdfNeedsLLMFallback("short", nil))
	assert.False(t, pdfNeedsLLMFallback(strings.Repeat("x", minPDFLocalTextRunes), nil))
}

func TestSupportedIngestExtensionsIncludesOfficeAndAudio(t *testing.T) {
	exts := SupportedIngestExtensions()
	for _, want := range []string{"pdf", "doc", "pptx", "xlsx", "mp3", "wav"} {
		assert.Contains(t, exts, want)
	}
}
