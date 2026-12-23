package handler

import (
	"encoding/json"
	"testing"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/models"
)

func TestOrganizationBillingJSONMatchesAdminBillingDTO(t *testing.T) {
	organizationID := uuid.New()
	plan := models.Plan{ID: uuid.New(), Name: "Workspace", Slug: "workspace", MonthlyTokens: 12_000}
	subscription := models.Subscription{ID: uuid.New(), Status: "active"}
	details := &billing.OrganizationBillingDetails{
		OrganizationID:   organizationID,
		OrganizationName: "Example",
		Summary: &billing.Summary{
			Plan:         &plan,
			Subscription: &subscription,
			Buckets:      []billing.BucketSummary{},
			TokensLeft:   12_000,
		},
	}

	response := organizationBillingJSON(details)
	if response["organization_id"] != organizationID.String() {
		t.Fatalf("organization_id = %v, want %s", response["organization_id"], organizationID)
	}
	summary, ok := response["summary"].(map[string]any)
	if !ok {
		t.Fatalf("summary has unexpected type %T", response["summary"])
	}
	planJSON, ok := summary["plan"].(map[string]any)
	if !ok || planJSON["slug"] != "workspace" {
		t.Fatalf("summary.plan = %#v, want plan slug workspace", summary["plan"])
	}
	if summary["tokens_remaining"] != int64(12_000) {
		t.Fatalf("tokens_remaining = %v, want 12000", summary["tokens_remaining"])
	}
	subscriptionJSON, ok := summary["subscription"].(map[string]any)
	if !ok || subscriptionJSON["status"] != "active" {
		t.Fatalf("summary.subscription = %#v, want active subscription", summary["subscription"])
	}
	for _, field := range []string{"payments", "usage"} {
		value, exists := response[field]
		if !exists {
			t.Fatalf("%s is missing from organization billing response", field)
		}
		if value == nil {
			t.Fatalf("%s should be an empty array, not null", field)
		}
		encoded, err := json.Marshal(value)
		if err != nil {
			t.Fatalf("marshal %s: %v", field, err)
		}
		if string(encoded) != "[]" {
			t.Fatalf("%s = %s, want [] for empty organization", field, encoded)
		}
	}
}
