package organization

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"html/template"
	"net/url"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/email"
)

func invitationDigest(token string) string {
	h := sha256.Sum256([]byte(token))
	return hex.EncodeToString(h[:])
}

func (s *Service) expireInvitationsTx(ctx context.Context, tx pgx.Tx, organizationID uuid.UUID, actorID *uuid.UUID) error {
	rows, err := tx.Query(ctx, `UPDATE organization_invitations SET status='expired' WHERE organization_id=$1 AND status='pending' AND expires_at<=now() RETURNING id`, organizationID)
	if err != nil {
		return err
	}
	defer rows.Close()
	for rows.Next() {
		var invitationID uuid.UUID
		if err := rows.Scan(&invitationID); err != nil {
			return err
		}
		if _, err := tx.Exec(ctx, `INSERT INTO organization_invitation_events (invitation_id, actor_user_id, action) VALUES ($1,$2,'expired')`, invitationID, actorID); err != nil {
			return err
		}
	}
	return rows.Err()
}

func (s *Service) expireInvitations(ctx context.Context, organizationID uuid.UUID) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err := s.expireInvitationsTx(ctx, tx, organizationID, nil); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) expireUserInvitations(ctx context.Context, userID uuid.UUID) (int, error) {
	rows, err := s.pool.Query(ctx, `UPDATE organization_invitations SET status='expired' WHERE lower(email)=(SELECT lower(email) FROM users WHERE id=$1) AND status='pending' AND expires_at<=now() RETURNING id`, userID)
	if err != nil {
		return 0, err
	}
	defer rows.Close()
	count := 0
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return count, err
		}
		if _, err := s.pool.Exec(ctx, `INSERT INTO organization_invitation_events (invitation_id, action) VALUES ($1,'expired')`, id); err != nil {
			return count, err
		}
		count++
	}
	return count, rows.Err()
}

func (s *Service) IncomingInvitations(ctx context.Context, userID uuid.UUID) ([]Invitation, error) {
	if _, err := s.expireUserInvitations(ctx, userID); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `
		SELECT i.id,i.organization_id,o.name,i.email,i.role,i.status,i.created_at,i.expires_at,i.resend_count,COALESCE(sender.email,'')
		FROM organization_invitations i JOIN organizations o ON o.id=i.organization_id
		JOIN users recipient ON recipient.id=$1 LEFT JOIN users sender ON sender.id=i.invited_by
		WHERE lower(i.email)=lower(recipient.email) AND o.status='active' ORDER BY i.created_at DESC`, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]Invitation, 0)
	for rows.Next() {
		var invitation Invitation
		if err := rows.Scan(&invitation.ID, &invitation.OrganizationID, &invitation.OrganizationName, &invitation.Email, &invitation.Role, &invitation.Status, &invitation.CreatedAt, &invitation.ExpiresAt, &invitation.ResendCount, &invitation.InvitedBy); err != nil {
			return nil, err
		}
		items = append(items, invitation)
	}
	return items, rows.Err()
}

func (s *Service) sendInvitation(ctx context.Context, invitation Invitation, token string) error {
	if s.sender == nil {
		return errors.New("organization invitation email delivery is not configured")
	}
	link := invitationLink(s.appURL, token)
	role := strings.ToUpper(invitation.Role[:1]) + invitation.Role[1:]
	expires := invitation.ExpiresAt.UTC().Format(time.RFC1123)
	text := fmt.Sprintf("You are invited to join %s on Mnemoniqa as %s.\n\nReview the invitation: %s\n\nThis single-use link expires %s.", invitation.OrganizationName, role, link, expires)
	body := fmt.Sprintf("<!doctype html><html><body style=\"font-family:Arial,sans-serif;color:#20231f\"><h1>Join %s on Mnemoniqa</h1><p>You were invited as %s.</p><p><a href=\"%s\">Review invitation</a></p><p>This single-use link expires %s. Sign in or register with the invited address.</p></body></html>", template.HTMLEscapeString(invitation.OrganizationName), template.HTMLEscapeString(role), template.HTMLEscapeString(link), expires)
	return s.sender.Send(ctx, email.Message{To: invitation.Email, Subject: "You are invited to " + invitation.OrganizationName + " on Mnemoniqa", TextBody: text, HTMLBody: body})
}

func invitationLink(appURL, token string) string {
	baseURL := strings.TrimRight(strings.TrimSpace(appURL), "/")
	if !strings.HasSuffix(baseURL, "/dashboard") {
		baseURL += "/dashboard"
	}
	return baseURL + "/organizations/accept#token=" + url.QueryEscape(token)
}

func (s *Service) ResendInvitation(ctx context.Context, actorID, organizationID, invitationID uuid.UUID) error {
	var actorRole, invitationRole, organizationName string
	err := s.pool.QueryRow(ctx, `SELECT om.role,i.role,o.name FROM organization_members om JOIN organization_invitations i ON i.organization_id=om.organization_id JOIN organizations o ON o.id=om.organization_id WHERE om.organization_id=$1 AND i.id=$2 AND om.user_id=$3 AND o.status='active' AND i.status='pending' AND i.expires_at>now()`, organizationID, invitationID, actorID).Scan(&actorRole, &invitationRole, &organizationName)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrInvitationNotFound
	}
	if err != nil {
		return err
	}
	if actorRole != "owner" && actorRole != "admin" {
		return ErrNotAllowed
	}
	if actorRole == "admin" && invitationRole != "member" {
		return ErrNotAllowed
	}
	token, err := newInvitationToken()
	if err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var invitation Invitation
	err = tx.QueryRow(ctx, `UPDATE organization_invitations SET token_hash=$3,created_at=now(),expires_at=now()+(SELECT invitation_expiry_days FROM organizations WHERE id=$1)*interval '1 day',resent_at=now(),resend_count=resend_count+1,delivery_status='pending' WHERE organization_id=$1 AND id=$2 AND status='pending' AND expires_at>now() RETURNING id,organization_id,email,role,status,created_at,expires_at,resend_count`, organizationID, invitationID, invitationDigest(token)).Scan(&invitation.ID, &invitation.OrganizationID, &invitation.Email, &invitation.Role, &invitation.Status, &invitation.CreatedAt, &invitation.ExpiresAt, &invitation.ResendCount)
	if err != nil {
		return ErrInvitationNotFound
	}
	if _, err := tx.Exec(ctx, `INSERT INTO organization_invitation_events (invitation_id,actor_user_id,action) VALUES ($1,$2,'resent')`, invitationID, actorID); err != nil {
		return err
	}
	if err := appendAudit(ctx, tx, organizationID, &actorID, "organization.invitation_resent", map[string]any{"invitation_id": invitationID.String()}); err != nil {
		return err
	}
	invitation.OrganizationName = organizationName
	if err := s.sendInvitation(ctx, invitation, token); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `UPDATE organization_invitations SET delivery_status='sent' WHERE id=$1`, invitationID); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) SetInvitationExpiry(ctx context.Context, actorID, organizationID uuid.UUID, days int) error {
	if days < 1 || days > 365 {
		return ErrInvalidInput
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `UPDATE organizations SET invitation_expiry_days=$3,updated_at=now() WHERE id=$2 AND EXISTS(SELECT 1 FROM organization_members WHERE organization_id=$2 AND user_id=$1 AND role='owner')`, actorID, organizationID, days)
	if err != nil {
		return err
	}
	if tag.RowsAffected() != 1 {
		return ErrNotAllowed
	}
	if err := appendAudit(ctx, tx, organizationID, &actorID, "organization.invitation_expiry_changed", map[string]any{"days": days}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) InvitationExpiryDays(ctx context.Context, userID, organizationID uuid.UUID) (int, error) {
	var days int
	err := s.pool.QueryRow(ctx, `SELECT o.invitation_expiry_days FROM organizations o JOIN organization_members om ON om.organization_id=o.id WHERE o.id=$1 AND om.user_id=$2 AND om.role='owner'`, organizationID, userID).Scan(&days)
	if errors.Is(err, pgx.ErrNoRows) {
		return 0, ErrNotAllowed
	}
	return days, err
}

type AdminDetails struct {
	Organization              Organization        `json:"organization"`
	OwnerEmail                string              `json:"owner_email"`
	OwnerID                   *uuid.UUID          `json:"owner_id"`
	MemberCount               int                 `json:"member_count"`
	PendingInvitationCount    int                 `json:"pending_invitation_count"`
	ResourceCounts            AdminResourceCounts `json:"resource_counts"`
	PlanName                  *string             `json:"plan_name"`
	OrganizationsEnabled      bool                `json:"organizations_enabled"`
	MaxOrganizations          int                 `json:"max_organizations"`
	MaxMembersPerOrganization int                 `json:"max_members_per_organization"`
	InvitationExpiryDays      int                 `json:"invitation_expiry_days"`
	Members                   []Member            `json:"members"`
	Invitations               []Invitation        `json:"invitations"`
}

type AdminResourceCounts struct {
	Instances int `json:"instances"`
	Agents    int `json:"agents"`
	Files     int `json:"files"`
}

func (s *Service) AdminDetails(ctx context.Context, organizationID uuid.UUID) (*AdminDetails, error) {
	var d AdminDetails
	err := s.pool.QueryRow(ctx, `
		SELECT o.id, o.name, o.status, o.created_at, o.invitation_expiry_days,
		       COALESCE(owner.email, ''), owner.id,
		       (SELECT count(*)::int FROM organization_members WHERE organization_id=o.id),
		       (SELECT count(*)::int FROM organization_invitations WHERE organization_id=o.id AND status='pending' AND expires_at>now()),
		       (SELECT count(*)::int FROM resource_ownership WHERE resource_type='memory_instance' AND owner_type='organization' AND owner_organization_id=o.id),
		       (SELECT count(*)::int FROM resource_ownership WHERE resource_type='agent' AND owner_type='organization' AND owner_organization_id=o.id),
		       (SELECT count(*)::int FROM memory_stored_files f JOIN resource_ownership ro ON ro.resource_type='memory_instance' AND ro.resource_id=f.instance_id WHERE ro.owner_type='organization' AND ro.owner_organization_id=o.id),
		       p.name, COALESCE(p.organizations_enabled,false), COALESCE(p.max_organizations,0), COALESCE(p.max_members_per_organization,0)
		FROM organizations o
		LEFT JOIN users owner ON owner.id=o.created_by
		LEFT JOIN subscriptions sub ON sub.owner_type='organization' AND sub.owner_id=o.id AND sub.status='active'
		LEFT JOIN plans p ON p.id=sub.plan_id
		WHERE o.id=$1`, organizationID).
		Scan(&d.Organization.ID, &d.Organization.Name, &d.Organization.Status, &d.Organization.CreatedAt, &d.InvitationExpiryDays,
			&d.OwnerEmail, &d.OwnerID, &d.MemberCount, &d.PendingInvitationCount, &d.ResourceCounts.Instances, &d.ResourceCounts.Agents, &d.ResourceCounts.Files,
			&d.PlanName, &d.OrganizationsEnabled, &d.MaxOrganizations, &d.MaxMembersPerOrganization)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `SELECT u.id,u.email,om.role,om.created_at FROM organization_members om JOIN users u ON u.id=om.user_id WHERE om.organization_id=$1 ORDER BY CASE om.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END,u.email`, organizationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	d.Members = make([]Member, 0)
	for rows.Next() {
		var m Member
		if err := rows.Scan(&m.UserID, &m.Email, &m.Role, &m.CreatedAt); err != nil {
			return nil, err
		}
		d.Members = append(d.Members, m)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	rows, err = s.pool.Query(ctx, `SELECT i.id,i.organization_id,i.email,i.role,CASE WHEN i.status='pending' AND i.expires_at<=now() THEN 'expired' ELSE i.status END,i.created_at,i.expires_at,i.resend_count,COALESCE(u.email,'') FROM organization_invitations i LEFT JOIN users u ON u.id=i.invited_by WHERE i.organization_id=$1 ORDER BY i.created_at DESC`, organizationID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	d.Invitations = make([]Invitation, 0)
	for rows.Next() {
		var i Invitation
		if err := rows.Scan(&i.ID, &i.OrganizationID, &i.Email, &i.Role, &i.Status, &i.CreatedAt, &i.ExpiresAt, &i.ResendCount, &i.InvitedBy); err != nil {
			return nil, err
		}
		d.Invitations = append(d.Invitations, i)
	}
	return &d, rows.Err()
}
