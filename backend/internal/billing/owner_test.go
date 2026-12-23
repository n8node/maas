package billing

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/resource"
)

func TestOwnerForUsesOrganizationAndActorSeparately(t *testing.T) {
	actorID := uuid.New()
	organizationID := uuid.New()
	serviceOwnerID := uuid.New()
	ctx := resource.WithScope(context.Background(), resource.Scope{
		OwnerType:      resource.OwnerOrganization,
		OwnerID:        organizationID,
		ActorID:        actorID,
		ServiceOwnerID: serviceOwnerID,
		Role:           "member",
	})

	owner := ownerFor(ctx, serviceOwnerID)
	if owner.Type != resource.OwnerOrganization || owner.ID != organizationID || owner.ActorID != actorID {
		t.Fatalf("ownerFor() = %#v; want organization owner %s with actor %s", owner, organizationID, actorID)
	}
	if owner.ID == serviceOwnerID {
		t.Fatal("organization billing resolved to legacy service owner instead of organization")
	}
}

func TestNormalizeOwnerRejectsOrganizationWithoutActor(t *testing.T) {
	if _, err := normalizeOwner(Owner{Type: resource.OwnerOrganization, ID: uuid.New()}); err == nil {
		t.Fatal("normalizeOwner() accepted organization billing without actor attribution")
	}
	if _, err := normalizeOwner(Owner{Type: resource.OwnerType("invalid"), ID: uuid.New(), ActorID: uuid.New()}); err == nil {
		t.Fatal("normalizeOwner() accepted an unsupported owner type")
	}
}