package mcpconnect

import "testing"

func TestKeyAllowsToolHonorsOrganizationPermissions(t *testing.T) {
	tests := []struct {
		name        string
		permissions []string
		target      string
		tool        string
		want        bool
	}{
		{name: "wildcard", permissions: []string{"*"}, target: "agent", tool: "memory_ingest", want: true},
		{name: "agent read", permissions: []string{"agents:read"}, target: "agent", tool: "memory_query", want: true},
		{name: "agent cannot write", permissions: []string{"agents:read"}, target: "agent", tool: "memory_ingest"},
		{name: "memory write", permissions: []string{"memory:write"}, target: "instance", tool: "memory_ingest", want: true},
		{name: "memory cannot query agent", permissions: []string{"memory:read"}, target: "agent", tool: "memory_query"},
		{name: "agent write does not grant read", permissions: []string{"agents:write"}, target: "agent", tool: "memory_query"},
		{name: "agent write can list tools", permissions: []string{"agents:write"}, target: "agent", tool: "tools/list", want: true},
		{name: "memory write cannot enumerate resources", permissions: []string{"memory:write"}, target: "instance", tool: "memory_list_instances"},
		{name: "agent write cannot enumerate resources", permissions: []string{"agents:write"}, target: "agent", tool: "memory_list_instances"},
		{name: "memory read can enumerate resources", permissions: []string{"memory:read"}, target: "instance", tool: "memory_list_instances", want: true},
		{name: "list handshake requires read permission", permissions: []string{}, target: "instance", tool: "tools/list"},
		{name: "list allowed with memory read", permissions: []string{"memory:read"}, target: "instance", tool: "tools/list", want: true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := KeyAllowsTool(tt.permissions, tt.target, tt.tool); got != tt.want {
				t.Fatalf("KeyAllowsTool(%v, %q, %q) = %v, want %v", tt.permissions, tt.target, tt.tool, got, tt.want)
			}
		})
	}
}

func TestKeyAllowsToolDoesNotTreatReadAsWrite(t *testing.T) {
	if KeyAllowsTool([]string{"agents:read"}, "agent", "archival_memory_delete") {
		t.Fatal("read-only key must not allow archival deletes")
	}
}

func TestToolsForAccessFiltersOrganizationTools(t *testing.T) {
	tools := ToolsForAccess("agent", true, []string{"agents:read"}, true)
	for _, tool := range tools {
		if tool.Name == "memory_ingest" || tool.Name == "core_memory_update" {
			t.Fatalf("write tool %q exposed to read-only key", tool.Name)
		}
	}
	if len(tools) == 0 {
		t.Fatal("expected read tools to remain available")
	}
}
