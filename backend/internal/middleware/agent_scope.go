package middleware

import (
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/resource"
)

// AgentWorkspaceScope applies the selected personal or organization workspace
// to the shared Agents API. Organization membership and manager permissions are
// checked here before the handler or service can access an agent.
func AgentWorkspaceScope(pool *pgxpool.Pool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			principal, ok := auth.PrincipalFromContext(r.Context())
			if !ok {
				writeJSONErr(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
				return
			}

			scope := resource.Scope{
				OwnerType: resource.OwnerUser,
				OwnerID:   principal.UserID,
				ActorID:   principal.UserID,
				Role:      "owner",
			}
			if principal.APIKey && principal.OrganizationID == nil && strings.TrimSpace(r.Header.Get(OrganizationWorkspaceHeader)) != "" {
				writeJSONErr(w, http.StatusForbidden, "WORKSPACE_MISMATCH", "personal API keys cannot access organization resources")
				return
			}
			if principal.APIKey && principal.OrganizationID != nil && strings.TrimSpace(r.Header.Get(OrganizationWorkspaceHeader)) == "" {
				r.Header.Set(OrganizationWorkspaceHeader, principal.OrganizationID.String())
			}
			if principal.APIKey && principal.OrganizationID != nil {
				if rawID := strings.TrimSpace(r.Header.Get(OrganizationWorkspaceHeader)); rawID != "" {
					requestedID, err := uuid.Parse(rawID)
					if err != nil || requestedID != *principal.OrganizationID {
						writeJSONErr(w, http.StatusForbidden, "WORKSPACE_MISMATCH", "API key is restricted to its organization workspace")
						return
					}
				}
				r.Header.Set(OrganizationWorkspaceHeader, principal.OrganizationID.String())
			}
			if rawID := strings.TrimSpace(r.Header.Get(OrganizationWorkspaceHeader)); rawID != "" {
				organizationID, err := uuid.Parse(rawID)
				if err != nil {
					writeJSONErr(w, http.StatusBadRequest, "INVALID_WORKSPACE", "invalid organization workspace")
					return
				}
				err = pool.QueryRow(r.Context(), `
					SELECT CASE WHEN $3 THEN 'admin' ELSE om.role END,
					       COALESCE(owner.service_owner_id, o.created_by, om.user_id)
					FROM organizations o
					LEFT JOIN organization_members om ON om.organization_id = o.id AND om.user_id = $2
					LEFT JOIN LATERAL (
					    SELECT ro.service_owner_id FROM resource_ownership ro
					    WHERE ro.owner_type='organization' AND ro.owner_organization_id=o.id
					    ORDER BY ro.created_at, ro.resource_id LIMIT 1
					) owner ON true
					WHERE o.id=$1 AND o.status='active' AND ($3 OR om.user_id IS NOT NULL)`, organizationID, principal.UserID, principal.APIKey).
					Scan(&scope.Role, &scope.ServiceOwnerID)
				if err != nil {
					if principal.APIKey && principal.OrganizationID != nil {
						writeJSONErr(w, http.StatusUnauthorized, "INVALID_API_KEY", "organization API key is no longer active")
					} else {
						writeJSONErr(w, http.StatusNotFound, "WORKSPACE_NOT_FOUND", "organization workspace not found")
					}
					return
				}
				scope.OwnerType = resource.OwnerOrganization
				scope.OwnerID = organizationID
				if agentWorkspaceRequiresManager(r.Method, r.URL.Path) && scope.Role != "owner" && scope.Role != "admin" {
					writeJSONErr(w, http.StatusForbidden, "FORBIDDEN", "organization owner or admin permission is required to manage agents")
					return
				}
				// Agent and memory services use a legacy user_id as their lookup key.
				// Keep the real actor separately in resource.Scope for audit and billing.
				p := *principal
				p.UserID = scope.ServiceOwnerID
				if p.APIKey && p.ActorUserID != nil {
					scope.ActorID = *p.ActorUserID
				} else if p.APIKey {
					scope.ActorID = scope.ServiceOwnerID
				}
				r = r.WithContext(auth.WithPrincipal(r.Context(), &p))
			}
			r = r.WithContext(resource.WithScope(r.Context(), scope))
			next.ServeHTTP(w, r)
		})
	}
}

func agentWorkspaceRequiresManager(method, path string) bool {
	segments := strings.Split(strings.Trim(strings.TrimRight(path, "/"), "/"), "/")
	agentIndex := -1
	for i, segment := range segments {
		if segment == "agents" {
			agentIndex = i
			break
		}
	}
	if agentIndex < 0 {
		return method == http.MethodPost && strings.HasSuffix(strings.TrimRight(path, "/"), "/rollback")
	}
	resourceSegments := segments[agentIndex+1:]
	if len(resourceSegments) == 0 {
		return method == http.MethodPost
	}
	if len(resourceSegments) >= 2 {
		switch resourceSegments[1] {
		case "core-memory":
			return method == http.MethodPost || method == http.MethodPatch || method == http.MethodDelete || method == http.MethodPut
		case "snapshot":
			return method == http.MethodPost
		case "ingest":
			return method == http.MethodPost
		case "conversations":
			return method == http.MethodPatch
		case "chats":
			return method == http.MethodDelete && len(resourceSegments) >= 3 ||
				method == http.MethodPost && len(resourceSegments) >= 4 && resourceSegments[3] == "clear"
		}
	}
	if len(resourceSegments) >= 2 && resourceSegments[1] == "layers" {
		return method == http.MethodPost || method == http.MethodPatch || method == http.MethodDelete
	}
	return len(resourceSegments) == 1 && (method == http.MethodPatch || method == http.MethodDelete)
}
