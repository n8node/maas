package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/organization"
	"github.com/n8node/maas/backend/internal/repository"
)

type Organizations struct {
	svc   *organization.Service
	audit *repository.AdminAuditRepo
}

func NewOrganizations(svc *organization.Service, audit *repository.AdminAuditRepo) *Organizations {
	return &Organizations{svc: svc, audit: audit}
}

func (h *Organizations) List(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	result, err := h.svc.List(r.Context(), p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list organizations")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": result})
}

func (h *Organizations) Create(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	if !p.EmailVerified {
		WriteError(w, http.StatusForbidden, "EMAIL_UNVERIFIED", "verify your email address before accepting organization invitations")
		return
	}
	var body struct {
		Name        string `json:"name"`
		Description string `json:"description"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	result, err := h.svc.Create(r.Context(), p.UserID, body.Name, body.Description)
	switch {
	case errors.Is(err, organization.ErrCreationNotAllowed):
		WriteError(w, http.StatusForbidden, "ORGANIZATION_CREATION_NOT_ALLOWED", err.Error())
	case errors.Is(err, organization.ErrOrganizationLimit):
		WriteError(w, http.StatusConflict, "ORGANIZATION_LIMIT_REACHED", err.Error())
	case errors.Is(err, organization.ErrInvalidInput):
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
	case err != nil:
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not create organization")
	default:
		WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"organization": result}})
	}
}

func (h *Organizations) Get(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	result, err := h.svc.Get(r.Context(), p.UserID, id)
	if errors.Is(err, organization.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization not found")
		return
	}
	if errors.Is(err, organization.ErrNotAllowed) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load organization")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"organization": result}})
}

func (h *Organizations) Members(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	result, err := h.svc.ListMembers(r.Context(), p.UserID, id)
	if errors.Is(err, organization.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization not found")
		return
	}
	if errors.Is(err, organization.ErrNotAllowed) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list organization members")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"members": result}})
}

func (h *Organizations) Invitations(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	result, err := h.svc.ListInvitations(r.Context(), p.UserID, id)
	if errors.Is(err, organization.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization not found")
		return
	}
	if errors.Is(err, organization.ErrNotAllowed) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list invitations")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"invitations": result}})
}

func (h *Organizations) CreateInvitation(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	var body struct {
		Email string `json:"email"`
		Role  string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	invitation, _, err := h.svc.CreateInvitation(r.Context(), p.UserID, id, body.Email, body.Role)
	switch {
	case errors.Is(err, organization.ErrNotFound):
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization or member not found")
	case errors.Is(err, organization.ErrNotAllowed):
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
	case errors.Is(err, organization.ErrInvitationPending):
		WriteError(w, http.StatusConflict, "CONFLICT", err.Error())
	case errors.Is(err, organization.ErrAlreadyMember):
		WriteError(w, http.StatusConflict, "CONFLICT", err.Error())
	case errors.Is(err, organization.ErrMemberLimit):
		WriteError(w, http.StatusConflict, "MEMBER_LIMIT_REACHED", err.Error())
	case errors.Is(err, organization.ErrInvalidInput):
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
	case err != nil:
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not create invitation")
	default:
		WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"invitation": invitation}})
	}
}

func (h *Organizations) ResendInvitation(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	orgID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	invID, err := uuid.Parse(chi.URLParam(r, "invitationId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid invitation id")
		return
	}
	err = h.svc.ResendInvitation(r.Context(), p.UserID, orgID, invID)
	if errors.Is(err, organization.ErrNotAllowed) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if errors.Is(err, organization.ErrInvitationNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusServiceUnavailable, "EMAIL_DELIVERY_FAILED", "could not resend invitation email")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Organizations) IncomingInvitations(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	items, err := h.svc.IncomingInvitations(r.Context(), p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list invitations")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"invitations": items}})
}

func (h *Organizations) DeclineInvitation(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	if !p.EmailVerified {
		WriteError(w, http.StatusForbidden, "EMAIL_UNVERIFIED", organization.ErrEmailUnverified.Error())
		return
	}
	var body struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	err := h.svc.DeclineInvitation(r.Context(), p.UserID, p.Email, strings.TrimSpace(body.Token))
	if errors.Is(err, organization.ErrInvitationNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "invitation is invalid, revoked, expired, or already used")
		return
	}
	if errors.Is(err, organization.ErrInvitationEmail) || errors.Is(err, organization.ErrEmailUnverified) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not decline invitation")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Organizations) RevokeInvitation(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	organizationID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	invitationID, err := uuid.Parse(chi.URLParam(r, "invitationId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid invitation id")
		return
	}
	err = h.svc.RevokeInvitation(r.Context(), p.UserID, organizationID, invitationID)
	if errors.Is(err, organization.ErrNotFound) || errors.Is(err, organization.ErrInvitationNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization invitation not found")
		return
	}
	if errors.Is(err, organization.ErrNotAllowed) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not revoke invitation")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Organizations) AcceptInvitation(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	if !p.EmailVerified {
		WriteError(w, http.StatusForbidden, "EMAIL_UNVERIFIED", organization.ErrEmailUnverified.Error())
		return
	}
	var body struct {
		Token string `json:"token"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	organizationID, err := h.svc.AcceptInvitation(r.Context(), p.UserID, p.Email, strings.TrimSpace(body.Token))
	if errors.Is(err, organization.ErrInvitationNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "invitation is invalid, revoked, or already accepted")
		return
	}
	if errors.Is(err, organization.ErrInvitationEmail) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if errors.Is(err, organization.ErrEmailUnverified) {
		WriteError(w, http.StatusForbidden, "EMAIL_UNVERIFIED", err.Error())
		return
	}
	if errors.Is(err, organization.ErrInvitationExpired) {
		WriteError(w, http.StatusGone, "INVITATION_EXPIRED", err.Error())
		return
	}
	if errors.Is(err, organization.ErrMemberLimit) {
		WriteError(w, http.StatusConflict, "MEMBER_LIMIT_REACHED", err.Error())
		return
	}
	if errors.Is(err, organization.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization or user is not active")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not accept invitation")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"organization_id": organizationID.String()}})
}

func (h *Organizations) UpdateMemberRole(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	orgID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	targetID, err := uuid.Parse(chi.URLParam(r, "userId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid user id")
		return
	}
	var body struct {
		Role string `json:"role"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	err = h.svc.UpdateMemberRole(r.Context(), p.UserID, orgID, targetID, strings.TrimSpace(body.Role))
	if errors.Is(err, organization.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", err.Error())
		return
	}
	if errors.Is(err, organization.ErrNotAllowed) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Organizations) RemoveMember(w http.ResponseWriter, r *http.Request) {
	h.memberAccessMutation(w, r, false)
}
func (h *Organizations) Leave(w http.ResponseWriter, r *http.Request) {
	h.memberAccessMutation(w, r, true)
}
func (h *Organizations) memberAccessMutation(w http.ResponseWriter, r *http.Request, leaving bool) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	orgID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	targetID := p.UserID
	if !leaving {
		targetID, err = uuid.Parse(chi.URLParam(r, "userId"))
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid user id")
			return
		}
	}
	if leaving {
		err = h.svc.Leave(r.Context(), p.UserID, orgID)
	} else {
		err = h.svc.RemoveMember(r.Context(), p.UserID, orgID, targetID)
	}
	if errors.Is(err, organization.ErrLastOwner) {
		WriteError(w, http.StatusConflict, "OWNER_REQUIRED", err.Error())
		return
	}
	if errors.Is(err, organization.ErrNotAllowed) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if errors.Is(err, organization.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not update organization membership")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Organizations) SetInvitationExpiry(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	var body struct {
		Days int `json:"days"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	err = h.svc.SetInvitationExpiry(r.Context(), p.UserID, id, body.Days)
	if errors.Is(err, organization.ErrNotAllowed) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"days": body.Days}})
}

func (h *Organizations) InvitationExpiry(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	days, err := h.svc.InvitationExpiryDays(r.Context(), p.UserID, id)
	if errors.Is(err, organization.ErrNotAllowed) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load invitation expiry")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"days": days}})
}

func (h *Organizations) Update(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	var body organization.Settings
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	result, err := h.svc.Update(r.Context(), p.UserID, id, body)
	switch {
	case errors.Is(err, organization.ErrNotFound):
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization not found")
	case errors.Is(err, organization.ErrNotAllowed):
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
	case errors.Is(err, organization.ErrInvalidInput):
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
	case err != nil:
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not update organization")
	default:
		WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"organization": result}})
	}
}

func (h *Organizations) Archive(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	if err := h.svc.Archive(r.Context(), p.UserID, id); errors.Is(err, organization.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization not found")
		return
	} else if errors.Is(err, organization.ErrNotAllowed) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "only the organization owner can archive it")
		return
	} else if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not archive organization")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Organizations) AdminList(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	offset, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	rows, total, err := h.svc.AdminList(r.Context(), r.URL.Query().Get("q"), limit, offset)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list organizations")
		return
	}
	metadata := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		metadata = append(metadata, map[string]any{
			"id": row.ID.String(), "name": row.Name, "status": row.Status,
			"role": row.Role, "member_count": row.MemberCount,
			"created_at": row.CreatedAt, "updated_at": row.UpdatedAt,
		})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"organizations": metadata, "total": total, "limit": limit, "offset": offset}})
}

func (h *Organizations) AdminDetails(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	details, err := h.svc.AdminDetails(r.Context(), id)
	if errors.Is(err, organization.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load organization metadata")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": details})
}

func (h *Organizations) AdminSetStatus(w http.ResponseWriter, r *http.Request) {
	admin, ok := auth.PrincipalFromContext(r.Context())
	if !ok || admin.Role != "superadmin" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin only")
		return
	}
	if h.audit == nil {
		WriteError(w, http.StatusServiceUnavailable, "AUDIT_UNAVAILABLE", "organization administration is unavailable")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	var body struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	status := strings.TrimSpace(body.Status)
	if status != "active" && status != "suspended" && status != "archived" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "status must be active, suspended, or archived")
		return
	}
	if err := h.audit.Log(r.Context(), &admin.UserID, "organization.status_change_requested", nil, map[string]any{"organization_id": id.String(), "status": status}); err != nil {
		WriteError(w, http.StatusServiceUnavailable, "AUDIT_UNAVAILABLE", "organization administration is unavailable")
		return
	}
	_, err = h.svc.AdminSetStatus(r.Context(), admin.UserID, id, status)
	if errors.Is(err, organization.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization not found")
		return
	}
	if errors.Is(err, organization.ErrInvalidInput) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "status must be active, suspended, or archived")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not update organization status")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"id": id.String(), "status": status}})
}

func (h *Organizations) AdminRename(w http.ResponseWriter, r *http.Request) {
	admin, ok := auth.PrincipalFromContext(r.Context())
	if !ok || admin.Role != "superadmin" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin only")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	var body struct {
		Name string `json:"name"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	name := strings.TrimSpace(body.Name)
	if !organization.ValidName(name) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "organization name must be between 1 and 120 characters")
		return
	}
	if h.audit == nil {
		WriteError(w, http.StatusServiceUnavailable, "AUDIT_UNAVAILABLE", "organization administration is unavailable")
		return
	}
	if err := h.audit.Log(r.Context(), &admin.UserID, "organization.rename_requested", nil, map[string]any{"organization_id": id.String()}); err != nil {
		WriteError(w, http.StatusServiceUnavailable, "AUDIT_UNAVAILABLE", "organization administration is unavailable")
		return
	}
	if err := h.svc.AdminRename(r.Context(), admin.UserID, id, name); errors.Is(err, organization.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization not found")
		return
	} else if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not rename organization")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"id": id.String(), "name": name}})
}
