package middleware

import (
	"net/http/httptest"
	"testing"
)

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
		{"member can relay authorized file upload", "PUT", "/api/v1/instances/id/ingest-file/upload", "member", true},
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

func TestCanOperateOnOrganizationFileRoles(t *testing.T) {
	for _, tc := range []struct {
		name, method, path, role string
		want                     bool
	}{
		{"member can view files", "GET", "/api/v1/files/", "member", true},
		{"member can presign library upload", "POST", "/api/v1/files/upload/presign", "member", true},
		{"member can complete library upload", "POST", "/api/v1/files/upload/complete", "member", true},
		{"member can relay library upload", "PUT", "/api/v1/files/upload/relay", "member", true},
		{"member can attach library file", "POST", "/api/v1/files/file-id/attach", "member", true},
		{"member can retry own task", "POST", "/api/v1/files/ingest-tasks/task-id/retry", "member", true},
		{"member cannot delete shared file", "DELETE", "/api/v1/files/file-id", "member", false},
		{"viewer cannot upload", "POST", "/api/v1/files/upload/presign", "viewer", false},
		{"admin can delete", "DELETE", "/api/v1/files/file-id", "admin", true},
	} {
		t.Run(tc.name, func(t *testing.T) {
			r := httptest.NewRequest(tc.method, tc.path, nil)
			if got := canOperateOnOrganizationFile(r, tc.role); got != tc.want {
				t.Fatalf("canOperateOnOrganizationFile(%q, %q) = %v, want %v", tc.method, tc.role, got, tc.want)
			}
		})
	}
}

func TestFileWorkspaceRolePermissions(t *testing.T) {
	tests := []struct {
		method, path, role string
		want               bool
	}{
		{"GET", "/api/v1/files/", "member", true},
		{"POST", "/api/v1/files/upload/presign", "member", true},
		{"POST", "/api/v1/files/upload/complete", "member", true},
		{"PUT", "/api/v1/files/upload/relay", "member", true},
		{"POST", "/api/v1/files/file-id/attach", "member", true},
		{"POST", "/api/v1/files/ingest-tasks/task-id/retry", "member", true},
		{"DELETE", "/api/v1/files/file-id", "member", false},
		{"POST", "/api/v1/files/upload/presign", "viewer", false},
		{"DELETE", "/api/v1/files/file-id", "admin", true},
	}
	for _, tc := range tests {
		r := httptest.NewRequest(tc.method, tc.path, nil)
		if got := canOperateOnOrganizationFile(r, tc.role); got != tc.want {
			t.Errorf("canOperateOnOrganizationFile(%s %s as %s)=%v, want %v", tc.method, tc.path, tc.role, got, tc.want)
		}
	}
}

func TestIsOrganizationMemoryCreate(t *testing.T) {
	for _, tc := range []struct {
		method, path string
		want         bool
	}{
		{"POST", "/api/v1/instances", true},
		{"POST", "/api/v1/files/upload/presign", true},
		{"POST", "/api/v1/files/upload/complete", true},
		{"POST", "/api/v1/files/file-id/attach", true},
		{"POST", "/api/v1/files/ingest-tasks/task-id/cancel", false},
		{"GET", "/api/v1/instances", false},
	} {
		if got := isOrganizationMemoryCreate(tc.method, tc.path); got != tc.want {
			t.Errorf("isOrganizationMemoryCreate(%s %s) = %v, want %v", tc.method, tc.path, got, tc.want)
		}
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
		{"POST", "/api/v1/files/upload/complete", true},
		{"POST", "/api/v1/files/upload/presign", true},
		{"POST", "/api/v1/files/file-id/attach", false},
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
