package memory

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/resource"
)

func TestOrganizationBillingGuardAllowsSharedService(t *testing.T) {
	actorID := uuid.New()
	ctx := resource.WithScope(context.Background(), resource.Scope{
		OwnerType: resource.OwnerOrganization,
		OwnerID:   uuid.New(),
		ActorID:   actorID,
	})
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		t.Fatalf("organization billing guard error = %v, want nil", err)
	}
	if err := ensureOrganizationBillingAvailable(context.Background()); err != nil {
		t.Fatalf("personal billing guard error = %v, want nil", err)
	}
}

func TestOrganizationManagementGuard(t *testing.T) {
	for _, tc := range []struct {
		role string
		want error
	}{{role: "owner"}, {role: "admin"}, {role: "member", want: ErrOrganizationPermissionDenied}} {
		t.Run(tc.role, func(t *testing.T) {
			ctx := resource.WithScope(context.Background(), resource.Scope{
				OwnerType: resource.OwnerOrganization,
				OwnerID:   uuid.New(),
				ActorID:   uuid.New(),
				Role:      tc.role,
			})
			if err := requireOrganizationManagement(ctx); err != tc.want {
				t.Fatalf("requireOrganizationManagement() error = %v, want %v", err, tc.want)
			}
		})
	}
}

func TestStoredFileOwnerPredicatesKeepWorkspaceIDsAsUUID(t *testing.T) {
	if got := storedFileOwnerPredicate(context.Background(), "ro", "$1"); got != "ro.owner_type = 'user' AND ro.owner_user_id = $1::uuid" {
		t.Fatalf("personal file owner predicate = %q", got)
	}
	ctx := resource.WithScope(context.Background(), resource.Scope{OwnerType: resource.OwnerOrganization, OwnerID: uuid.New()})
	if got := storedFileOwnerPredicate(ctx, "ro", "$2"); got != "ro.owner_type = 'organization' AND ro.owner_organization_id = $2::uuid" {
		t.Fatalf("organization file owner predicate = %q", got)
	}
	if got := storedInstanceOwnerPredicate(ctx, "io", "$3"); got != "io.owner_type = 'organization' AND io.owner_organization_id = $3::uuid" {
		t.Fatalf("organization instance owner predicate = %q", got)
	}
}
