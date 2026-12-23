package middleware

import "testing"

func TestCanOperateOnInstanceRoles(t *testing.T) {
	tests := []struct {
		name, method, path, role string
		want                     bool
	}{
		{"member reaches billing guard for query", "POST", "/api/v1/instances/id/query", "member", true},
		{"member reaches billing guard for graph traversal", "POST", "/api/v1/instances/id/graph/traverse", "member", true},
		{"member cannot update instance", "PATCH", "/api/v1/instances/id", "member", false},
		{"member cannot delete instance", "DELETE", "/api/v1/instances/id", "member", false},
		{"member cannot delete source", "DELETE", "/api/v1/instances/id/sources/source", "member", false},
		{"member cannot flush expired working keys", "POST", "/api/v1/instances/id/working/flush-expired", "member", false},
		{"manager can flush expired working keys", "POST", "/api/v1/instances/id/working/flush-expired", "admin", true},
		{"member can set working key", "PUT", "/api/v1/instances/id/working/sessions/s/keys/k", "member", true},
		{"member cannot delete working key", "DELETE", "/api/v1/instances/id/working/sessions/s/keys/k", "member", false},
		{"member can post ingest request", "POST", "/api/v1/instances/id/ingest", "member", true},
		{"member can upload file", "POST", "/api/v1/instances/id/ingest-file", "member", true},
		{"member reaches billing guard for presigned upload", "POST", "/api/v1/instances/id/ingest-file/presign", "member", true},
		{"member reaches billing guard for query", "POST", "/api/v1/instances/id/query", "member", true},
		{"member cannot save settings", "PATCH", "/api/v1/instances/id", "member", false},
		{"member cannot run unmetered gardener reject", "POST", "/api/v1/instances/id/wiki/gardener/proposals/p/reject", "member", false},
		{"admin can manage instance", "DELETE", "/api/v1/instances/id", "admin", true},
		{"owner can run ingest", "POST", "/api/v1/instances/id/ingest", "owner", true},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			if got := canOperateOnInstance(tt.method, tt.path, tt.role); got != tt.want {
				t.Fatalf("canOperateOnInstance(%q, %q, %q) = %v, want %v", tt.method, tt.path, tt.role, got, tt.want)
			}
		})
	}
}

func TestRequiresOrganizationBilling(t *testing.T) {
	tests := []struct {
		method, path string
		want         bool
	}{
		{"POST", "/api/v1/instances/id/ingest", true},
		{"POST", "/api/v1/instances/id/query", true},
		{"POST", "/api/v1/instances/id/ingest-file/presign", true},
		{"POST", "/api/v1/instances/id/graph/traverse", true},
		{"POST", "/api/v1/instances/id/wiki/gardener/triage", true},
		{"POST", "/api/v1/instances/id/wiki/gardener/proposals/p/approve", true},
		{"POST", "/api/v1/instances/id/wiki/gardener/proposals/p/reject", false},
		{"POST", "/api/v1/instances/id/wiki/gardener/proposals/p/dismiss", false},
		{"PATCH", "/api/v1/instances/id/wiki/concepts/c", false},
		{"POST", "/api/v1/instances/id/working/flush-expired", false},
		{"GET", "/api/v1/instances/id/query", false},
	}
	for _, tt := range tests {
		if got := requiresOrganizationBilling(tt.method, tt.path); got != tt.want {
			t.Errorf("requiresOrganizationBilling(%q, %q) = %v, want %v", tt.method, tt.path, got, tt.want)
		}
	}
}
