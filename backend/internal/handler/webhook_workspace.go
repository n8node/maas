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

type webhookWorkspace struct {
	ownerType resource.OwnerType
	ownerID   uuid.UUID
	role      string
}

func (h *Webhooks) workspaceForRequest(r *http.Request, p *auth.Principal) (webhookWorkspace, error) {
	rawID := strings.TrimSpace(r.Header.Get(middleware.OrganizationWorkspaceHeader))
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
	if strings.Contains(err.Error(), "permission") {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if strings.Contains(err.Error(), "not found") {
		WriteError(w, http.StatusNotFound, "WORKSPACE_NOT_FOUND", err.Error())
		return
	}
	if strings.Contains(err.Error(), "invalid") {
		WriteError(w, http.StatusBadRequest, "INVALID_WORKSPACE", err.Error())
		return
	}
	WriteError(w, http.StatusForbidden, "WORKSPACE_MISMATCH", err.Error())
}

func (h *Webhooks) validateTarget(r *http.Request, workspace webhookWorkspace, userID uuid.UUID, resourceType string, id *uuid.UUID) error {
	if id == nil {
		return nil
	}
	var exists bool
	err := h.pool.QueryRow(r.Context(), `
SELECT EXISTS (
    SELECT 1 FROM resource_ownership ro
    WHERE ro.resource_type = $1 AND ro.resource_id = $2 AND ro.owner_type = $3
      AND (($3 = 'user' AND ro.owner_user_id = $4) OR ($3 = 'organization' AND ro.owner_organization_id = $5))
)`, resourceType, *id, string(workspace.ownerType), userID, workspace.ownerID).Scan(&exists)
	if err != nil {
		return err
	}
	if !exists {
		return errors.New("target resource does not belong to the selected workspace")
	}
	return nil
}

