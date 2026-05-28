package memory

import (
	"archive/zip"
	"bytes"
	"fmt"
	"io"
	"regexp"
	"sort"
	"strings"
)

var pptTextRe = regexp.MustCompile(`<a:t[^>]*>([^<]*)</a:t>`)
var xlsxSharedTextRe = regexp.MustCompile(`<t[^>]*>([^<]*)</t>`)

func extractPPTX(data []byte) (string, error) {
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", fmt.Errorf("pptx: %w", err)
	}
	var names []string
	textBySlide := map[string][]string{}
	for _, f := range z.File {
		if !strings.HasPrefix(f.Name, "ppt/slides/slide") || !strings.HasSuffix(f.Name, ".xml") {
			continue
		}
		names = append(names, f.Name)
		rc, err := f.Open()
		if err != nil {
			return "", err
		}
		raw, err := io.ReadAll(rc)
		_ = rc.Close()
		if err != nil {
			return "", err
		}
		for _, m := range pptTextRe.FindAllStringSubmatch(string(raw), -1) {
			if len(m) > 1 {
				t := strings.TrimSpace(m[1])
				if t != "" {
					textBySlide[f.Name] = append(textBySlide[f.Name], t)
				}
			}
		}
	}
	sort.Strings(names)
	var parts []string
	for _, n := range names {
		if chunk := strings.Join(textBySlide[n], " "); chunk != "" {
			parts = append(parts, chunk)
		}
	}
	out := collapseSpace(strings.Join(parts, "\n\n"))
	if out == "" {
		return "", fmt.Errorf("pptx: no extractable text")
	}
	return out, nil
}

func extractXLSX(data []byte) (string, error) {
	z, err := zip.NewReader(bytes.NewReader(data), int64(len(data)))
	if err != nil {
		return "", fmt.Errorf("xlsx: %w", err)
	}
	var shared []string
	var sheetNames []string
	sheetText := map[string][]string{}
	for _, f := range z.File {
		switch {
		case f.Name == "xl/sharedStrings.xml":
			rc, err := f.Open()
			if err != nil {
				return "", err
			}
			raw, err := io.ReadAll(rc)
			_ = rc.Close()
			if err != nil {
				return "", err
			}
			for _, m := range xlsxSharedTextRe.FindAllStringSubmatch(string(raw), -1) {
				if len(m) > 1 {
					t := strings.TrimSpace(m[1])
					if t != "" {
						shared = append(shared, t)
					}
				}
			}
		case strings.HasPrefix(f.Name, "xl/worksheets/sheet") && strings.HasSuffix(f.Name, ".xml"):
			sheetNames = append(sheetNames, f.Name)
			rc, err := f.Open()
			if err != nil {
				return "", err
			}
			raw, err := io.ReadAll(rc)
			_ = rc.Close()
			if err != nil {
				return "", err
			}
			for _, m := range xlsxSharedTextRe.FindAllStringSubmatch(string(raw), -1) {
				if len(m) > 1 {
					t := strings.TrimSpace(m[1])
					if t != "" {
						sheetText[f.Name] = append(sheetText[f.Name], t)
					}
				}
			}
		}
	}
	sort.Strings(sheetNames)
	var parts []string
	if len(shared) > 0 {
		parts = append(parts, strings.Join(shared, "\n"))
	}
	for _, n := range sheetNames {
		if chunk := strings.Join(sheetText[n], " "); chunk != "" {
			parts = append(parts, chunk)
		}
	}
	out := collapseSpace(strings.Join(parts, "\n\n"))
	if out == "" {
		return "", fmt.Errorf("xlsx: no extractable text")
	}
	return out, nil
}
