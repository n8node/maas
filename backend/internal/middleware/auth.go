package middleware

import (
	"crypto/subtle"
	"encoding/json"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/config"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/resource"
)

type AuthDeps struct {
	Cfg   *config.Config
	Users *repository.UserRepo
	Keys  *repository.APIKeyRepo
	Audit *repository.AdminAuditRepo
}

// Authenticate accepts either Authorization: Bearer <JWT> or X-API-Key: <key>.
func Authenticate(d AuthDeps) func(http.Handler) http.Handler {
	secret := []byte(d.Cfg.JWTSecret)
	return func(next http.Handler) http.Handler {
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if p, ok := tryBearer(r, secret, d.Users); ok {
				if !auditImpersonatedRequest(w, r, d.Audit, p) {
					return
				}
				next.ServeHTTP(w, r.WithContext(auth.WithPrincipal(r.Context(), p)))
				return
			}
			if d.Cfg.APIKeySalt != "" {
				if p, ok := tryAPIKey(r, d); ok {
					if p.OrganizationID == nil && requestHasOrganizationScope(r) {
						writeJSONErr(w, http.StatusForbidden, "WORKSPACE_MISMATCH", "personal API keys cannot access organization resources")
						return
					}
					if p.OrganizationID != nil {
						workspaceScope := resource.Scope{OwnerType: resource.OwnerOrganization, OwnerID: *p.OrganizationID, ActorID: p.ActorUserIDValue(), ServiceOwnerID: p.UserID, Role: "admin"}
						r = r.WithContext(resource.WithScope(r.Context(), workspaceScope))
						if p.APIKey && strings.HasPrefix(r.URL.Path, "/api/v1/llm/") && r.URL.Query().Get("scope_type") != "" && r.URL.Query().Get("scope_type") != "organization" {
							writeJSONErr(w, http.StatusForbidden, "FORBIDDEN", "organization API keys cannot access other LLM scopes")
							return
						}
					}
					if p.OrganizationID != nil && !apiKeyAllows(r.Method, r.URL.Path, p.APIKeyPermissions) {
						writeJSONErr(w, http.StatusForbidden, "API_KEY_PERMISSION_DENIED", "API key does not allow this operation")
						return
					}
					if p.OrganizationID != nil {
						if rawOrgID := strings.TrimSpace(r.Header.Get(OrganizationWorkspaceHeader)); rawOrgID != "" {
							requestedID, err := uuid.Parse(rawOrgID)
							if err != nil || requestedID != *p.OrganizationID {
								writeJSONErr(w, http.StatusForbidden, "WORKSPACE_MISMATCH", "API key is restricted to its organization workspace")
								return
							}
						}
						r.Header.Set(OrganizationWorkspaceHeader, p.OrganizationID.String())
					}
					if !auditImpersonatedRequest(w, r, d.Audit, p) {
						return
					}
					next.ServeHTTP(w, r.WithContext(auth.WithPrincipal(r.Context(), p)))
					return
				}
			}
			writeJSONErr(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing or invalid authentication")
		})
	}
}

func auditImpersonatedRequest(w http.ResponseWriter, r *http.Request, audit *repository.AdminAuditRepo, p *auth.Principal) bool {
	if p == nil || p.ImpersonatorUserID == nil {
		return true
	}
	if audit == nil {
		writeJSONErr(w, http.StatusServiceUnavailable, "AUDIT_UNAVAILABLE", "support access is unavailable")
		return false
	}
	route := ""
	if routeContext := chi.RouteContext(r.Context()); routeContext != nil {
		route = routeContext.RoutePattern()
	}
	if err := audit.Log(r.Context(), p.ImpersonatorUserID, "user.impersonation.api_request", &p.UserID, map[string]any{
		"method": r.Method,
		"route":  route,
	}); err != nil {
		writeJSONErr(w, http.StatusServiceUnavailable, "AUDIT_UNAVAILABLE", "support access is unavailable")
		return false
	}
	return true
}

// RequireSuperAdmin must be used after Authenticate.
func RequireSuperAdmin(next http.Handler) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		p, ok := auth.PrincipalFromContext(r.Context())
		if !ok || p.Role != "superadmin" {
			writeJSONErr(w, http.StatusForbidden, "FORBIDDEN", "superadmin only")
			return
		}
		next.ServeHTTP(w, r)
	})
}

func tryBearer(r *http.Request, secret []byte, users *repository.UserRepo) (*auth.Principal, bool) {
	h := r.Header.Get("Authorization")
	if h == "" {
		return nil, false
	}
	const pfx = "Bearer "
	if !strings.HasPrefix(h, pfx) {
		return nil, false
	}
	raw := strings.TrimSpace(strings.TrimPrefix(h, pfx))
	if raw == "" || len(secret) < 16 {
		return nil, false
	}
	claims, err := auth.ParseJWT(secret, raw)
	if err != nil {
		return nil, false
	}
	impersonatorID, ok := parseImpersonatorID(claims.Impersonator)
	if !ok {
		return nil, false
	}
	uid, err := uuid.Parse(claims.Subject)
	if err != nil {
		return nil, false
	}
	u, err := users.GetByID(r.Context(), uid)
	if err != nil {
		return nil, false
	}
	if u.Status == "blocked" {
		return nil, false
	}
	pr := &auth.Principal{UserID: u.ID, Email: u.Email, Role: u.Role, EmailVerified: u.EmailVerified, ImpersonatorUserID: impersonatorID}
	return pr, true
}

func parseImpersonatorID(raw string) (*uuid.UUID, bool) {
	if raw == "" {
		return nil, true
	}
	id, err := uuid.Parse(raw)
	if err != nil {
		return nil, false
	}
	return &id, true
}

func tryAPIKey(r *http.Request, d AuthDeps) (*auth.Principal, bool) {
	raw := strings.TrimSpace(r.Header.Get("X-API-Key"))
	if raw == "" || len(raw) < 16 {
		return nil, false
	}
	prefix := raw[:16]
	row, err := d.Keys.FindByKeyPrefix(r.Context(), prefix)
	if err != nil {
		return nil, false
	}
	want := auth.HashAPIKey(d.Cfg.APIKeySalt, raw)
	if subtle.ConstantTimeCompare([]byte(want), []byte(row.KeyHash)) != 1 {
		return nil, false
	}
	_ = d.Keys.Touch(r.Context(), row.ID)
	if row.OrganizationID != nil {
		if row.UserID != nil || row.CreatedBy == nil {
			return nil, false
		}
		managerID, err := d.Keys.OrganizationKeyAccess(r.Context(), *row.OrganizationID, row.ID)
		if err != nil {
			return nil, false
		}
		serviceOwnerID := managerID
		if err := d.Keys.OrganizationServiceOwner(r.Context(), *row.OrganizationID, &serviceOwnerID); err != nil {
			return nil, false
		}
		return &auth.Principal{
			UserID: serviceOwnerID, ActorUserID: &managerID, Role: "admin", EmailVerified: true,
			APIKey: true, OrganizationID: row.OrganizationID, APIKeyPermissions: row.Permissions,
		}, true
	}
	if row.UserID == nil || row.CreatedBy != nil && *row.CreatedBy != *row.UserID {
		return nil, false
	}
	u, err := d.Users.GetByID(r.Context(), *row.UserID)
	if err != nil {
		return nil, false
	}
	if u.Status == "blocked" {
		return nil, false
	}
	return &auth.Principal{UserID: u.ID, Email: u.Email, Role: u.Role, EmailVerified: u.EmailVerified, APIKey: true, APIKeyPermissions: row.Permissions}, true
}

func requestHasOrganizationScope(r *http.Request) bool {
	if strings.TrimSpace(r.Header.Get(OrganizationWorkspaceHeader)) != "" {
		return true
	}
	for _, key := range []string{"scope_type", "owner_type", "workspace_type"} {
		if strings.EqualFold(strings.TrimSpace(r.URL.Query().Get(key)), "organization") {
			return true
		}
	}
	if strings.HasPrefix(r.URL.Path, "/api/v1/organizations/") || strings.HasPrefix(r.URL.Path, "/api/v1/admin/organizations/") {
		return true
	}
	return false
}

func apiKeyAllows(method, path string, permissions []string) bool {
	for _, prefix := range []string{"/api/v1/api-keys", "/api/v1/organizations", "/api/v1/mcp-connect", "/api/v1/auth", "/api/v1/admin"} {
		if strings.HasPrefix(path, prefix) {
			return false
		}
	}
	if strings.HasPrefix(path, "/api/v1/webhooks") {
		return containsPermission(permissions, "webhooks:manage") || containsPermission(permissions, "*")
	}
	if containsPermission(permissions, "*") {
		return !strings.HasPrefix(path, "/api/v1/admin") && !strings.HasPrefix(path, "/api/v1/auth") && !strings.HasPrefix(path, "/api/v1/api-keys") && !strings.HasPrefix(path, "/api/v1/organizations") && !strings.HasPrefix(path, "/api/v1/mcp-connect") && !strings.HasPrefix(path, "/api/v1/user/llm-settings") && !strings.HasPrefix(path, "/api/v1/llm/providers") && !strings.HasPrefix(path, "/api/v1/llm/routes") && !strings.HasPrefix(path, "/api/v1/llm/proxies")
	}
	for _, permission := range permissions {
		switch permission {
		case "memory:read":
			if strings.HasPrefix(path, "/api/v1/instances") && (method == http.MethodGet || method == http.MethodHead) {
				return true
			}
		case "memory:write":
			if strings.HasPrefix(path, "/api/v1/instances") && method != http.MethodGet && method != http.MethodHead {
				return true
			}
		case "agents:read":
			if strings.HasPrefix(path, "/api/v1/agents") && (method == http.MethodGet || method == http.MethodHead) {
				return true
			}
		case "agents:write":
			if strings.HasPrefix(path, "/api/v1/agents") && method != http.MethodGet && method != http.MethodHead {
				return true
			}
		case "files:read":
			if strings.HasPrefix(path, "/api/v1/files") && (method == http.MethodGet || method == http.MethodHead) {
				return true
			}
		case "files:write":
			if strings.HasPrefix(path, "/api/v1/files") && method != http.MethodGet && method != http.MethodHead {
				return true
			}
		case "billing:read":
			if strings.HasPrefix(path, "/api/v1/billing/me") && (method == http.MethodGet || method == http.MethodHead) {
				return true
			}
		case "billing:write":
			if strings.HasPrefix(path, "/api/v1/billing/consume") && method == http.MethodPost {
				return true
			}
		case "llm:read":
			if (strings.HasPrefix(path, "/api/v1/llm/providers") || strings.HasPrefix(path, "/api/v1/llm/routes") || strings.HasPrefix(path, "/api/v1/llm/proxies")) && (method == http.MethodGet || method == http.MethodHead) {
				return true
			}
		case "llm:write":
			if strings.HasPrefix(path, "/api/v1/llm/") && (strings.Contains(path, "/providers") || strings.Contains(path, "/routes") || strings.Contains(path, "/proxies")) && method != http.MethodGet && method != http.MethodHead {
				return true
			}
		}
	}
	return false
}

func containsPermission(permissions []string, target string) bool {
	for _, permission := range permissions {
		if permission == target {
			return true
		}
	}
	return false
}

func writeJSONErr(w http.ResponseWriter, status int, code, msg string) {
	w.Header().Set("Content-Type", "application/json; charset=utf-8")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{
		"error": map[string]string{"code": code, "message": msg},
	})
}
