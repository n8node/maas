package resource

import (
	"context"

	"github.com/google/uuid"
)

type OwnerType string

const (
	OwnerUser          OwnerType = "user"
	OwnerOrganization  OwnerType = "organization"
	MemoryInstanceType           = "memory_instance"
)

// Scope is the authenticated workspace for a resource operation. ActorID is
// always the signed-in user; ServiceOwnerID is only for legacy owner-scoped
// services that still accept a user ID as their resource lookup key.
type Scope struct {
	OwnerType      OwnerType
	OwnerID        uuid.UUID
	ActorID        uuid.UUID
	ServiceOwnerID uuid.UUID
	Role           string
}

type scopeKey struct{}

func WithScope(ctx context.Context, scope Scope) context.Context {
	return context.WithValue(ctx, scopeKey{}, scope)
}

func ScopeFromContext(ctx context.Context) (Scope, bool) {
	scope, ok := ctx.Value(scopeKey{}).(Scope)
	return scope, ok
}
