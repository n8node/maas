package middleware

import (
	"net/http"
	"testing"
)

func TestAgentWorkspaceRequiresManager(t *testing.T) {
	tests := []struct {
		name   string
		method string
		path   string
		want   bool
	}{
		{name: "create agent", method: http.MethodPost, path: "/api/v1/agents", want: true},
		{name: "read agent", method: http.MethodGet, path: "/api/v1/agents/agent-id", want: false},
		{name: "query agent", method: http.MethodPost, path: "/api/v1/agents/agent-id/query", want: false},
		{name: "agent ingest", method: http.MethodPost, path: "/api/v1/agents/agent-id/ingest", want: true},
		{name: "load chat context", method: http.MethodPost, path: "/api/v1/agents/agent-id/context", want: false},
		{name: "create chat", method: http.MethodPost, path: "/api/v1/agents/agent-id/chats", want: false},
		{name: "send chat message", method: http.MethodPost, path: "/api/v1/agents/agent-id/chats/chat-id/messages", want: false},
		{name: "read core memory", method: http.MethodGet, path: "/api/v1/agents/agent-id/core-memory", want: false},
		{name: "update core memory", method: http.MethodPatch, path: "/api/v1/agents/agent-id/core-memory", want: true},
		{name: "rollback core memory", method: http.MethodPost, path: "/api/v1/agents/agent-id/core-memory/rollback", want: true},
		{name: "attach layer", method: http.MethodPost, path: "/api/v1/agents/agent-id/layers", want: true},
		{name: "toggle layer", method: http.MethodPatch, path: "/api/v1/agents/agent-id/layers/instance-id", want: true},
		{name: "refresh snapshot", method: http.MethodPost, path: "/api/v1/agents/agent-id/snapshot", want: true},
		{name: "read snapshot", method: http.MethodGet, path: "/api/v1/agents/agent-id/snapshot", want: false},
		{name: "rollback snapshot", method: http.MethodPost, path: "/api/v1/snapshots/snapshot-id/rollback", want: true},
		{name: "delete chat", method: http.MethodDelete, path: "/api/v1/agents/agent-id/chats/chat-id", want: true},
		{name: "clear chat", method: http.MethodPost, path: "/api/v1/agents/agent-id/chats/chat-id/clear", want: true},
		{name: "flag conversation", method: http.MethodPatch, path: "/api/v1/agents/agent-id/conversations/session-id", want: true},
		{name: "read conversation", method: http.MethodGet, path: "/api/v1/agents/agent-id/conversations/session-id", want: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := agentWorkspaceRequiresManager(tt.method, tt.path); got != tt.want {
				t.Fatalf("agentWorkspaceRequiresManager(%q, %q) = %t, want %t", tt.method, tt.path, got, tt.want)
			}
		})
	}
}
