package handler

import (
	"net/http/httptest"
	"testing"
)

func TestMCPAPIKeyFromRequestUsesHeadersOnly(t *testing.T) {
	tests := []struct {
		name   string
		header string
		bearer string
		query  string
		want   string
	}{
		{name: "x api key", header: "mcp-secret-key", want: "mcp-secret-key"},
		{name: "bearer", bearer: "Bearer mcp-bearer-key", want: "mcp-bearer-key"},
		{name: "query key ignored", query: "mcp-query-secret"},
		{name: "unsupported authorization scheme ignored", bearer: "Basic mcp-basic-key"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			r := httptest.NewRequest("GET", "/mcp/prefix/target?api_key="+tt.query, nil)
			if tt.header != "" {
				r.Header.Set("X-API-Key", tt.header)
			}
			if tt.bearer != "" {
				r.Header.Set("Authorization", tt.bearer)
			}
			if got := mcpAPIKeyFromRequest(r); got != tt.want {
				t.Fatalf("mcpAPIKeyFromRequest() = %q, want %q", got, tt.want)
			}
		})
	}
}
