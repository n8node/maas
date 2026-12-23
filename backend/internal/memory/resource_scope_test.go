package memory

import (
	"context"
	"testing"

	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/resource"
)

func TestOrganizationBillingIsUnavailableWithoutPersonalDebit(t *testing.T) {
	actorID := uuid.New()
	ctx := resource.WithScope(context.Background(), resource.Scope{
		OwnerType: resource.OwnerOrganization,
		OwnerID:   uuid.New(),
		ActorID:   actorID,
	})
	if err := ensureOrganizationBillingAvailable(ctx); err != ErrOrganizationBillingUnavailable {
		t.Fatalf("organization billing guard error = %v, want %v", err, ErrOrganizationBillingUnavailable)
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
