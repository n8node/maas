package middleware

import (
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/resource"
)

// FileWorkspaceScope applies the same owner registry and workspace membership
// boundary to the shared Files API for both personal and organization files.
func FileWorkspaceScope(pool *pgxpool.Pool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			principal, ok := auth.PrincipalFromContext(r.Context())
			if !ok {
				writeJSONErr(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
				return
			}

			scope := resource.Scope{
				OwnerType: resource.OwnerUser, OwnerID: principal.UserID,
				ActorID: principal.UserID, ServiceOwnerID: principal.UserID, Role: "owner",
			}
			if rawID := strings.TrimSpace(r.Header.Get(OrganizationWorkspaceHeader)); rawID != "" {
				organizationID, err := uuid.Parse(rawID)
				if err != nil {
					writeJSONErr(w, http.StatusBadRequest, "INVALID_WORKSPACE", "invalid organization workspace")
					return
				}
				err = pool.QueryRow(r.Context(), `
					SELECT om.role, COALESCE(
						(SELECT ro.service_owner_id FROM resource_ownership ro
						 WHERE ro.owner_type='organization' AND ro.owner_organization_id=o.id
						   AND ro.resource_type IN ('memory_instance','stored_file','agent')
						 ORDER BY CASE ro.resource_type WHEN 'memory_instance' THEN 0 WHEN 'stored_file' THEN 1 ELSE 2 END, ro.created_at
						 LIMIT 1), o.created_by, om.user_id)
					FROM organization_members om
					JOIN organizations o ON o.id = om.organization_id AND o.status = 'active'
					WHERE om.organization_id = $1 AND om.user_id = $2`, organizationID, principal.UserID).
					Scan(&scope.Role, &scope.ServiceOwnerID)
				if err != nil {
					writeJSONErr(w, http.StatusNotFound, "WORKSPACE_NOT_FOUND", "organization workspace not found")
					return
				}
				scope.OwnerType = resource.OwnerOrganization
				scope.OwnerID = organizationID
			}

			if scope.OwnerType == resource.OwnerOrganization && !canOperateOnOrganizationFile(r, scope.Role) {
				writeJSONErr(w, http.StatusForbidden, "FORBIDDEN", "your organization role cannot perform this file operation")
				return
			}

			ctx := resource.WithScope(r.Context(), scope)
			if scope.OwnerType == resource.OwnerOrganization {
				// Memory/file services use the organization's legacy service owner
				// as their database lookup key; the actor remains in Scope.
				p := *principal
				p.UserID = scope.ServiceOwnerID
				ctx = auth.WithPrincipal(ctx, &p)
			}
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func canOperateOnOrganizationFile(r *http.Request, role string) bool {
	if role == "owner" || role == "admin" || r.Method == http.MethodGet {
		return true
	}
	if role != "member" {
		return false
	}
	path := strings.TrimRight(r.URL.Path, "/")
	if r.Method == http.MethodPut {
		return strings.HasSuffix(path, "/files/upload/relay")
	}
	if r.Method != http.MethodPost {
		return false
	}
	return strings.Contains(path, "/upload/") || strings.HasSuffix(path, "/attach") ||
		strings.HasSuffix(path, "/cancel") || strings.HasSuffix(path, "/retry")
}
