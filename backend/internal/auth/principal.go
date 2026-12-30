package auth

import (
	"context"

	"github.com/google/uuid"
)

type ctxKey int

const principalKey ctxKey = 1

type Principal struct {
	UserID             uuid.UUID
	Email              string
	Role               string
	EmailVerified      bool
	ImpersonatorUserID *uuid.UUID // set when JWT was issued via admin impersonation
	APIKey             bool
	ActorUserID        *uuid.UUID
	OrganizationID     *uuid.UUID
	APIKeyPermissions  []string
}

func (p *Principal) ActorUserIDValue() uuid.UUID {
	if p != nil && p.ActorUserID != nil {
		return *p.ActorUserID
	}
	if p != nil {
		return p.UserID
	}
	return uuid.Nil
}

func WithPrincipal(ctx context.Context, p *Principal) context.Context {
	return context.WithValue(ctx, principalKey, p)
}

func PrincipalFromContext(ctx context.Context) (*Principal, bool) {
	p, ok := ctx.Value(principalKey).(*Principal)
	return p, ok && p != nil
}
