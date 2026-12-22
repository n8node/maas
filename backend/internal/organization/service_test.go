package organization

import (
	"strings"
	"testing"
)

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
