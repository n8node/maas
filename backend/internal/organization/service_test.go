package organization

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestAdminResourceCountsJSONIsPresentAndSafe(t *testing.T) {
	details := AdminDetails{ResourceCounts: AdminResourceCounts{Instances: 2, Agents: 0, Files: 3}}
	encoded, err := json.Marshal(details)
	if err != nil {
		t.Fatal(err)
	}
	var response map[string]any
	if err := json.Unmarshal(encoded, &response); err != nil {
		t.Fatal(err)
	}
	counts, ok := response["resource_counts"].(map[string]any)
	if !ok {
		t.Fatalf("resource_counts missing or invalid in AdminDetails JSON: %s", encoded)
	}
	if counts["instances"] != float64(2) || counts["agents"] != float64(0) || counts["files"] != float64(3) {
		t.Fatalf("resource_counts = %#v, want instances=2 agents=0 files=3", counts)
	}
}

func TestValidOrganizationName(t *testing.T) {
	if !validOrganizationName("Компания") || !validOrganizationName(strings.Repeat("a", 120)) {
		t.Fatal("expected trimmed non-empty names up to 120 runes to be valid")
	}
	if validOrganizationName("  \t ") || validOrganizationName(strings.Repeat("я", 121)) {
		t.Fatal("expected blank and oversized names to be invalid")
	}
}

func TestNormalizeInvitationEmail(t *testing.T) {
	got, err := normalizeInvitationEmail("  Employee+team@Example.com ")
	if err != nil || got != "employee+team@example.com" {
		t.Fatalf("normalizeInvitationEmail() = %q, %v", got, err)
	}
	for _, input := range []string{"", "not-an-email", "Person <person@example.com>", "user@example.com,other@example.com"} {
		if _, err := normalizeInvitationEmail(input); err == nil {
			t.Errorf("normalizeInvitationEmail(%q) unexpectedly succeeded", input)
		}
	}
}

func TestInvitationTokensAreUnpredictableAndStoredAsDigests(t *testing.T) {
	first, err := newInvitationToken()
	if err != nil {
		t.Fatal(err)
	}
	second, err := newInvitationToken()
	if err != nil {
		t.Fatal(err)
	}
	if len(first) != 64 || first == second {
		t.Fatal("expected distinct 256-bit invitation tokens encoded as hex")
	}
	if invitationTokenHash(first) == first || invitationTokenHash(first) == invitationTokenHash(second) {
		t.Fatal("expected a stable one-way invitation token digest")
	}
}

func TestInvitationLinkUsesDashboardBasePath(t *testing.T) {
	tests := []struct {
		appURL string
		want   string
	}{
		{"https://mnemoniqa.com", "https://mnemoniqa.com/dashboard/organizations/accept#token=abc123"},
		{"https://mnemoniqa.com/", "https://mnemoniqa.com/dashboard/organizations/accept#token=abc123"},
		{"https://mnemoniqa.com/dashboard", "https://mnemoniqa.com/dashboard/organizations/accept#token=abc123"},
		{"https://mnemoniqa.com/dashboard/", "https://mnemoniqa.com/dashboard/organizations/accept#token=abc123"},
	}
	for _, tt := range tests {
		t.Run(tt.appURL, func(t *testing.T) {
			if got := invitationLink(tt.appURL, "abc123"); got != tt.want {
				t.Errorf("invitationLink(%q) = %q, want %q", tt.appURL, got, tt.want)
			}
		})
	}
}
