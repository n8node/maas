package middleware

import (
	"context"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/resource"
)

const OrganizationWorkspaceHeader = "X-Organization-ID"

type resourceOwner struct {
	ownerType      resource.OwnerType
	ownerID        uuid.UUID
	serviceOwnerID uuid.UUID
	role           string
}

// ResourceScope verifies workspace membership and the resource's exact owner
// before any Instances handler or nested memory-data handler is reached.
func ResourceScope(pool *pgxpool.Pool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			principal, ok := auth.PrincipalFromContext(r.Context())
			if !ok {
				writeJSONErr(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
				return
			}

			var scope resource.Scope
			scope.ActorID = principal.UserID
			scope.OwnerType = resource.OwnerUser
			scope.OwnerID = principal.UserID
			scope.ServiceOwnerID = principal.UserID
			scope.Role = "owner"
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
			instanceID, hasInstanceID := uuid.Nil, false
			if rawID := strings.TrimSpace(chi.URLParam(r, "id")); rawID != "" {
				var err error
				instanceID, err = uuid.Parse(rawID)
				if err != nil {
					writeJSONErr(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid instance id")
					return
				}
				hasInstanceID = true
			}

			if rawOrgID := strings.TrimSpace(r.Header.Get(OrganizationWorkspaceHeader)); rawOrgID != "" {
				orgID, err := uuid.Parse(rawOrgID)
				if err != nil {
					writeJSONErr(w, http.StatusBadRequest, "INVALID_WORKSPACE", "invalid organization workspace")
					return
				}
				if principal.APIKey && (principal.OrganizationID == nil || orgID != *principal.OrganizationID) {
					writeJSONErr(w, http.StatusForbidden, "WORKSPACE_MISMATCH", "API key is restricted to its organization workspace")
					return
				}
				err = pool.QueryRow(r.Context(), `
					SELECT CASE WHEN $3 THEN 'admin' ELSE om.role END, COALESCE(
						(SELECT ro.service_owner_id FROM resource_ownership ro
						 WHERE ro.owner_type='organization' AND ro.owner_organization_id=o.id
						   AND ro.resource_type IN ('memory_instance','stored_file','agent')
						 ORDER BY CASE ro.resource_type WHEN 'memory_instance' THEN 0 WHEN 'stored_file' THEN 1 ELSE 2 END, ro.created_at
						 LIMIT 1), o.created_by, om.user_id)
					FROM organizations o
				LEFT JOIN organization_members om ON om.organization_id=o.id AND om.user_id=$2
				WHERE o.id=$1 AND o.status='active' AND ($3 OR om.user_id IS NOT NULL)`, orgID, principal.UserID, principal.APIKey).Scan(&scope.Role, &scope.ServiceOwnerID)
				if principal.APIKey {
					scope.ActorID = principal.ActorUserIDValue()
				}
				if err != nil {
					if principal.APIKey && principal.OrganizationID != nil {
						writeJSONErr(w, http.StatusUnauthorized, "INVALID_API_KEY", "organization API key is no longer active")
					} else {
						writeJSONErr(w, http.StatusNotFound, "WORKSPACE_NOT_FOUND", "organization workspace not found")
					}
					return
				}
				scope.OwnerType = resource.OwnerOrganization
				scope.OwnerID = orgID
			}

			if scope.OwnerType == resource.OwnerOrganization && !hasInstanceID && isOrganizationMemoryCreate(r.Method, r.URL.Path) && (scope.Role == "viewer" || scope.Role == "read_only") {
				writeJSONErr(w, http.StatusForbidden, "FORBIDDEN", "owner or admin permission is required to create organization memory")
				return
			}

			if hasInstanceID {
				owner, err := resolveMemoryOwner(r.Context(), pool, instanceID, scope)
				if err != nil {
					if err == pgx.ErrNoRows {
						writeJSONErr(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
					} else {
						writeJSONErr(w, http.StatusInternalServerError, "INTERNAL", "could not verify resource ownership")
					}
					return
				}
				if scope.OwnerType == resource.OwnerOrganization {
					scope.ServiceOwnerID = owner.serviceOwnerID
					if principal.APIKey {
						p := *principal
						p.UserID = scope.ServiceOwnerID
						r = r.WithContext(auth.WithPrincipal(r.Context(), &p))
					}
				}
				if scope.OwnerType == resource.OwnerOrganization {
					if !canOperateOnInstance(r.Method, r.URL.Path, scope.Role) {
						writeJSONErr(w, http.StatusForbidden, "FORBIDDEN", "your organization role cannot perform this operation")
						return
					}
				}
			}

			ctx := resource.WithScope(r.Context(), scope)
			if scope.OwnerType == resource.OwnerOrganization {
				// Existing memory services use user_id as a legacy resource lookup
				// key. Resolve it only after verifying membership and exact ownership;
				// the actor remains separately available in the immutable Scope.
				p := *principal
				p.UserID = scope.ServiceOwnerID
				ctx = auth.WithPrincipal(ctx, &p)
			}

			if hasInstanceID && scope.OwnerType == resource.OwnerOrganization && isMutation(r.Method) && !isRootInstanceManagementOperation(r.Method, r.URL.Path) {
				if err := recordResourceActivity(ctx, pool, scope, instanceID, r.Method, r.URL.Path); err != nil {
					writeJSONErr(w, http.StatusServiceUnavailable, "AUDIT_UNAVAILABLE", "resource activity logging is unavailable")
					return
				}
			}
			next.ServeHTTP(w, r.WithContext(ctx))
		})
	}
}

func isOrganizationMemoryCreate(method, path string) bool {
	if method != http.MethodPost {
		return false
	}
	path = strings.TrimRight(path, "/")
	return strings.HasSuffix(path, "/instances") || strings.HasSuffix(path, "/files/upload/presign") || strings.HasSuffix(path, "/files/upload/complete") || strings.Contains(path, "/files/") && strings.HasSuffix(path, "/attach")
}

// BillingWorkspaceScope applies workspace ownership and finance permissions to
// billing endpoints without rewriting the authenticated principal. Only
// organization owners and admins may view or mutate organization finances.
func BillingWorkspaceScope(pool *pgxpool.Pool) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			rawID := strings.TrimSpace(r.Header.Get(OrganizationWorkspaceHeader))
			if rawID == "" {
				next.ServeHTTP(w, r)
				return
			}
			principal, ok := auth.PrincipalFromContext(r.Context())
			if !ok {
				writeJSONErr(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
				return
			}
			if principal.APIKey && principal.OrganizationID == nil {
				writeJSONErr(w, http.StatusForbidden, "FORBIDDEN", "personal API keys cannot access organization billing")
				return
			}
			orgID, err := uuid.Parse(rawID)
			if err != nil {
				writeJSONErr(w, http.StatusBadRequest, "INVALID_WORKSPACE", "invalid organization workspace")
				return
			}
			if principal.APIKey && orgID != *principal.OrganizationID {
				writeJSONErr(w, http.StatusForbidden, "WORKSPACE_MISMATCH", "API key is restricted to its organization workspace")
				return
			}
			var scope resource.Scope
			actorID := principal.UserID
			if principal.ActorUserID != nil {
				actorID = *principal.ActorUserID
			}
			scope = resource.Scope{OwnerType: resource.OwnerOrganization, OwnerID: orgID, ActorID: actorID, ServiceOwnerID: principal.UserID}
			err = pool.QueryRow(r.Context(), `
				SELECT CASE WHEN $3 THEN 'admin' ELSE om.role END,
				       COALESCE(owner.service_owner_id, o.created_by, om.user_id)
				FROM organizations o
				LEFT JOIN organization_members om ON om.organization_id=o.id AND om.user_id=$2
				LEFT JOIN LATERAL (
					SELECT ro.service_owner_id FROM resource_ownership ro
					WHERE ro.owner_type='organization' AND ro.owner_organization_id=o.id
					ORDER BY ro.created_at, ro.resource_id LIMIT 1
				) owner ON true
				WHERE o.id=$1 AND o.status='active' AND ($3 OR om.user_id IS NOT NULL)`, orgID, principal.UserID, principal.APIKey).Scan(&scope.Role, &scope.ServiceOwnerID)
			if err != nil {
				if principal.APIKey && principal.OrganizationID != nil {
					writeJSONErr(w, http.StatusUnauthorized, "INVALID_API_KEY", "organization API key is no longer active")
				} else {
					writeJSONErr(w, http.StatusNotFound, "WORKSPACE_NOT_FOUND", "organization workspace not found")
				}
				return
			}
			if scope.Role != "owner" && scope.Role != "admin" {
				writeJSONErr(w, http.StatusForbidden, "FORBIDDEN", "organization owner or admin permission is required to view or manage billing")
				return
			}
			if principal.APIKey && principal.ActorUserID != nil {
				scope.ActorID = *principal.ActorUserID
			}
			next.ServeHTTP(w, r.WithContext(resource.WithScope(r.Context(), scope)))
		})
	}
}

func resolveMemoryOwner(ctx context.Context, pool *pgxpool.Pool, instanceID uuid.UUID, scope resource.Scope) (resourceOwner, error) {
	var owner resourceOwner
	err := pool.QueryRow(ctx, `
		SELECT ro.owner_type, COALESCE(ro.owner_user_id, ro.owner_organization_id), ro.service_owner_id,
		       CASE WHEN ro.owner_type = 'organization' THEN om.role ELSE 'owner' END
		FROM resource_ownership ro
		LEFT JOIN organization_members om ON om.organization_id = ro.owner_organization_id AND om.user_id = $3
		JOIN memory_instances mi ON mi.id = ro.resource_id
		WHERE ro.resource_type = $1 AND ro.resource_id = $2
		  AND mi.user_id = ro.service_owner_id
		  AND ro.owner_type = $4
		  AND (($4 = 'user' AND ro.owner_user_id = $3)
		       OR ($4 = 'organization' AND ro.owner_organization_id = $5 AND om.user_id IS NOT NULL))`,
		string(resource.MemoryInstanceType), instanceID, scope.ActorID, string(scope.OwnerType), scope.OwnerID).
		Scan(&owner.ownerType, &owner.ownerID, &owner.serviceOwnerID, &owner.role)
	if err == nil && owner.ownerType == resource.OwnerOrganization {
		owner.role = scope.Role
	}
	return owner, err
}

func canOperateOnInstance(method, path, role string) bool {
	if role == "owner" || role == "admin" {
		return true
	}
	if role != "member" {
		return false
	}
	if method == http.MethodGet {
		return true
	}
	// Members may add content and update Working keys, but may not change
	// instance settings or delete shared data.
	if method == http.MethodPut && strings.Contains(path, "/working/sessions/") && strings.Contains(path, "/keys/") {
		return true
	}
	if method == http.MethodPut && strings.HasSuffix(path, "/ingest-file/upload") {
		return true
	}
	if method == http.MethodPost && strings.Contains(path, "/ingest-file") {
		return true
	}
	if method == http.MethodPost && strings.HasSuffix(path, "/ingest") {
		return true
	}
	if method == http.MethodPost && (strings.HasSuffix(path, "/query") || strings.HasSuffix(path, "/graph/traverse")) {
		return true
	}
	return false
}

func instanceRouteSegments(path string) ([]string, int) {
	segments := strings.Split(strings.Trim(strings.TrimRight(path, "/"), "/"), "/")
	instanceIndex := -1
	for i, segment := range segments {
		if segment == "instances" {
			instanceIndex = i
			break
		}
	}
	return segments, instanceIndex
}

func isRootInstanceManagementOperation(method, path string) bool {
	segments, instanceIndex := instanceRouteSegments(path)
	return instanceIndex >= 0 && instanceIndex+2 == len(segments) &&
		(method == http.MethodPatch || method == http.MethodDelete)
}

func requiresOrganizationBilling(method, path string) bool {
	if method != http.MethodPost && method != http.MethodPut && method != http.MethodPatch {
		return false
	}
	path = strings.TrimRight(path, "/")
	if strings.HasPrefix(path, "/api/v1/files/") {
		return method == http.MethodPost && strings.Contains(path, "/upload/")
	}
	for _, suffix := range []string{
		"/query", "/ingest-file", "/ingest-file/presign", "/ingest-file/complete",
		"/sources/sync", "/graph/traverse", "/wiki/gardener/triage", "/wiki/gardener/repair",
	} {
		if strings.HasSuffix(path, suffix) {
			return true
		}
	}
	if method == http.MethodPatch && strings.Contains(path, "/wiki/concepts/") {
		return false
	}
	if strings.Contains(path, "/wiki/gardener/proposals/") && strings.HasSuffix(path, "/approve") {
		return true
	}
	if method == http.MethodPost && strings.HasSuffix(path, "/ingest") {
		return true
	}
	return false
}

func isMutation(method string) bool {
	return method == http.MethodPost || method == http.MethodPut || method == http.MethodPatch || method == http.MethodDelete
}

func recordResourceActivity(ctx context.Context, pool *pgxpool.Pool, scope resource.Scope, instanceID uuid.UUID, method, path string) error {
	_, err := pool.Exec(ctx, `
		INSERT INTO resource_activity_log (resource_type, resource_id, owner_type, owner_id, actor_user_id, action, details)
		VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)`,
		string(resource.MemoryInstanceType), instanceID, string(scope.OwnerType), scope.OwnerID, scope.ActorID,
		"memory.resource."+strings.ToLower(method), mustJSON(map[string]any{"path": path, "role": scope.Role, "actor_id": scope.ActorID.String()}))
	return err
}

func mustJSON(v any) string {
	b, err := json.Marshal(v)
	if err != nil {
		return `{}`
	}
	return string(b)
}
