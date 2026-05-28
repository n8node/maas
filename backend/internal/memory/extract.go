package memory

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"regexp"
	"strings"
	"unicode/utf8"
)

var tagStripper = regexp.MustCompile(`(?s)<script.*?</script>|<style.*?</style>|<[^>]+>`)

func decodeUTF8(data []byte) (string, error) {
	if !utf8.Valid(data) {
		return string(bytes.Map(func(r rune) rune {
			if r == utf8.RuneError {
				return -1
			}
			return r
		}, data)), nil
	}
	return string(data), nil
}

func collapseSpace(s string) string {
	return strings.TrimSpace(regexp.MustCompile(`\s+`).ReplaceAllString(s, " "))
}

func extractDOCX(data []byte) (string, error) {
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", fmt.Errorf("docx: %w", err)
	}
	var docXML []byte
	for _, f := range z.File {
		if f.Name == "word/document.xml" {
			rc, err := f.Open()
			if err != nil {
				return "", err
			}
			docXML, err = io.ReadAll(rc)
			_ = rc.Close()
			if err != nil {
				return "", err
			}
			break
		}
	}
	if len(docXML) == 0 {
		return "", fmt.Errorf("docx: missing word/document.xml")
	}
	s := string(docXML)
	s = tagStripper.ReplaceAllString(s, " ")
	s = regexp.MustCompile(`<w:tab/>`).ReplaceAllString(s, "\t")
	s = regexp.MustCompile(`<w:br[^>]*/>`).ReplaceAllString(s, "\n")
	s = regexp.MustCompile(`<[^>]+>`).ReplaceAllString(s, " ")
	return collapseSpace(s), nil
}
