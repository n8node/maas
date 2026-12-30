package handler

import (
	"errors"
	"net/http"
	"strings"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/middleware"
	"github.com/n8node/maas/backend/internal/resource"
)

var errWebhookTargetNotFound = errors.New("target resource does not belong to the selected workspace")

type webhookWorkspace struct {
	ownerType resource.OwnerType
	ownerID   uuid.UUID
	role      string
}

func (h *Webhooks) workspaceForRequest(r *http.Request, p *auth.Principal) (webhookWorkspace, error) {
	rawID := strings.TrimSpace(r.Header.Get(middleware.OrganizationWorkspaceHeader))
	if p.APIKey && p.OrganizationID == nil && rawID != "" {
		return webhookWorkspace{}, errors.New("personal API keys cannot access organization webhooks")
	}
	if rawID == "" && p.OrganizationID != nil {
		rawID = p.OrganizationID.String()
	}
	if rawID == "" {
		return webhookWorkspace{ownerType: resource.OwnerUser, ownerID: p.UserID, role: "owner"}, nil
	}
	orgID, err := uuid.Parse(rawID)
	if err != nil {
		return webhookWorkspace{}, errors.New("invalid organization workspace")
	}
	if p.APIKey && (p.OrganizationID == nil || orgID != *p.OrganizationID) {
		return webhookWorkspace{}, errors.New("organization API key is restricted to its workspace")
	}
	var role string
	err = h.pool.QueryRow(r.Context(), `
SELECT CASE WHEN $3 THEN 'admin' ELSE om.role END
FROM organizations o
LEFT JOIN organization_members om ON om.organization_id = o.id AND om.user_id = $2
WHERE o.id = $1 AND o.status = 'active' AND ($3 OR om.user_id IS NOT NULL)`, orgID, p.UserID, p.APIKey).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return webhookWorkspace{}, errors.New("organization workspace not found")
	}
	if err != nil {
		return webhookWorkspace{}, err
	}
	if role != "owner" && role != "admin" {
		return webhookWorkspace{}, errors.New("owner or admin permission is required to manage organization webhooks")
	}
	return webhookWorkspace{ownerType: resource.OwnerOrganization, ownerID: orgID, role: role}, nil
}

func (h *Webhooks) writeWorkspaceError(w http.ResponseWriter, err error) {
	message := err.Error()
	if strings.Contains(message, "permission") || strings.Contains(message, "cannot access") {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", message)
		return
	}
	if strings.Contains(message, "restricted") {
		WriteError(w, http.StatusForbidden, "WORKSPACE_MISMATCH", message)
		return
	}
	if strings.Contains(message, "not found") {
		WriteError(w, http.StatusNotFound, "WORKSPACE_NOT_FOUND", message)
		return
	}
	if strings.Contains(message, "invalid") {
		WriteError(w, http.StatusBadRequest, "INVALID_WORKSPACE", message)
		return
	}
	WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not verify webhook workspace")
}

func (h *Webhooks) validateTarget(r *http.Request, workspace webhookWorkspace, userID uuid.UUID, resourceType string, id *uuid.UUID) error {
	if id == nil {
		return nil
	}
	var exists bool
	switch resourceType {
	case string(resource.MemoryInstanceType):
		err := h.pool.QueryRow(r.Context(), `
SELECT EXISTS (
    SELECT 1 FROM memory_instances m
    JOIN resource_ownership ro ON ro.resource_type = 'memory_instance' AND ro.resource_id = m.id AND ro.service_owner_id = m.user_id
    WHERE m.id = $1 AND ro.owner_type = $2
      AND (($2 = 'user' AND ro.owner_user_id = $3 AND m.user_id = $3)
        OR ($2 = 'organization' AND ro.owner_organization_id = $4))
)`, *id, string(workspace.ownerType), userID, workspace.ownerID).Scan(&exists)
		if err != nil {
			return err
		}
	case "agent":
		err := h.pool.QueryRow(r.Context(), `
SELECT EXISTS (
    SELECT 1 FROM agents a
    JOIN resource_ownership ro ON ro.resource_type = 'agent' AND ro.resource_id = a.id AND ro.service_owner_id = a.user_id
    WHERE a.id = $1 AND ro.owner_type = $2
      AND (($2 = 'user' AND ro.owner_user_id = $3 AND a.user_id = $3)
        OR ($2 = 'organization' AND ro.owner_organization_id = $4))
)`, *id, string(workspace.ownerType), userID, workspace.ownerID).Scan(&exists)
		if err != nil {
			return err
		}
	default:
		return errors.New("unsupported target resource")
	}
	if !exists {
		return errWebhookTargetNotFound
	}
	return nil
}
