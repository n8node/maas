package organization

import (
	"context"
	"crypto/rand"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/mail"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

var (
	ErrCreationNotAllowed = errors.New("organization creation is not available on the active plan")
	ErrOrganizationLimit  = errors.New("organization creation limit reached")
	ErrNotFound           = errors.New("organization not found")
	ErrNotAllowed         = errors.New("organization settings require owner or admin access")
	ErrInvalidInput       = errors.New("invalid organization settings")
	ErrInvitationNotFound = errors.New("organization invitation not found")
	ErrInvitationEmail    = errors.New("invitation was sent to a different email address")
	ErrInvitationPending  = errors.New("a pending invitation already exists for this email")
	ErrAlreadyMember      = errors.New("email is already a member of this organization")
)

type Organization struct {
	ID          uuid.UUID `json:"id"`
	Name        string    `json:"name"`
	Description string    `json:"description"`
	Website     string    `json:"website"`
	Role        string    `json:"role"`
	Status      string    `json:"status"`
	MemberCount int       `json:"member_count"`
	CreatedAt   time.Time `json:"created_at"`
	UpdatedAt   time.Time `json:"updated_at"`
}

type Access struct {
	Organizations []Organization `json:"organizations"`
	CanCreate     bool           `json:"can_create"`
	Max           int            `json:"max_organizations"`
	Created       int            `json:"created_organizations"`
}

type Settings struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Website     string `json:"website"`
}

type Member struct {
	UserID    uuid.UUID `json:"user_id"`
	Email     string    `json:"email"`
	Role      string    `json:"role"`
	CreatedAt time.Time `json:"created_at"`
}

type Invitation struct {
	ID        uuid.UUID `json:"id"`
	Email     string    `json:"email"`
	Role      string    `json:"role"`
	Status    string    `json:"status"`
	CreatedAt time.Time `json:"created_at"`
}

type Service struct{ pool *pgxpool.Pool }

func NewService(pool *pgxpool.Pool) *Service { return &Service{pool: pool} }

func validOrganizationName(name string) bool {
	name = strings.TrimSpace(name)
	return len([]rune(name)) > 0 && len([]rune(name)) <= 120
}

func ValidName(name string) bool { return validOrganizationName(name) }

func normalizeInvitationEmail(raw string) (string, error) {
	raw = strings.TrimSpace(raw)
	parsed, err := mail.ParseAddress(raw)
	if err != nil || parsed.Address == "" || len(parsed.Address) > 320 || !strings.EqualFold(raw, parsed.Address) {
		return "", ErrInvalidInput
	}
	return strings.ToLower(parsed.Address), nil
}

func newInvitationToken() (string, error) {
	rawToken := make([]byte, 32)
	if _, err := rand.Read(rawToken); err != nil {
		return "", err
	}
	return hex.EncodeToString(rawToken), nil
}

func invitationTokenHash(token string) string {
	digest := sha256.Sum256([]byte(token))
	return hex.EncodeToString(digest[:])
}

func appendAudit(ctx context.Context, tx pgx.Tx, organizationID uuid.UUID, actorID *uuid.UUID, action string, details map[string]any) error {
	encoded, err := json.Marshal(details)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO organization_audit_log (organization_id, actor_user_id, action, details)
		VALUES ($1, $2, $3, $4)`, organizationID, actorID, action, encoded)
	return err
}

func (s *Service) List(ctx context.Context, userID uuid.UUID) (*Access, error) {
	rows, err := s.pool.Query(ctx, `
		SELECT o.id, o.name, o.description, o.website, om.role, o.status,
		       (SELECT COUNT(*)::int FROM organization_members members WHERE members.organization_id = o.id),
		       o.created_at, o.updated_at
		FROM organization_members om
		JOIN organizations o ON o.id = om.organization_id
		WHERE om.user_id = $1 AND o.status = 'active'
		ORDER BY o.name, o.id`, userID)
	if err != nil {
		return nil, err
	}
	access := &Access{Organizations: make([]Organization, 0)}
	for rows.Next() {
		var o Organization
		if err := rows.Scan(&o.ID, &o.Name, &o.Description, &o.Website, &o.Role, &o.Status, &o.MemberCount, &o.CreatedAt, &o.UpdatedAt); err != nil {
			rows.Close()
			return nil, err
		}
		access.Organizations = append(access.Organizations, o)
	}
	if err := rows.Err(); err != nil {
		rows.Close()
		return nil, err
	}
	rows.Close()

	err = s.pool.QueryRow(ctx, `
		SELECT p.organizations_enabled, p.max_organizations,
		       (SELECT COUNT(*)::int FROM organizations o WHERE o.created_by = $1 AND o.status <> 'archived')
		FROM subscriptions sub JOIN plans p ON p.id = sub.plan_id
		WHERE sub.user_id = $1 AND sub.status = 'active' AND p.is_archived = false
		LIMIT 1`, userID).Scan(&access.CanCreate, &access.Max, &access.Created)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if errors.Is(err, pgx.ErrNoRows) {
		access.CanCreate = false
	}
	if access.Max > 0 && access.Created >= access.Max {
		access.CanCreate = false
	}
	return access, nil
}

func (s *Service) Create(ctx context.Context, userID uuid.UUID, name string) (*Organization, error) {
	name = strings.TrimSpace(name)
	if !validOrganizationName(name) {
		return nil, ErrInvalidInput
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	// Serialize a user's concurrent create requests so a plan limit cannot be exceeded.
	var lockedID uuid.UUID
	var userStatus string
	if err := tx.QueryRow(ctx, `SELECT id, status FROM users WHERE id = $1 FOR UPDATE`, userID).Scan(&lockedID, &userStatus); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, err
	}
	if userStatus != "active" {
		return nil, ErrNotFound
	}
	var enabled bool
	var max int
	var planID uuid.UUID
	err = tx.QueryRow(ctx, `
		SELECT sub.plan_id, p.organizations_enabled, p.max_organizations
		FROM subscriptions sub JOIN plans p ON p.id = sub.plan_id
		WHERE sub.user_id = $1 AND sub.status = 'active' AND p.is_archived = false
		LIMIT 1 FOR SHARE OF sub, p`, userID).Scan(&planID, &enabled, &max)
	if err != nil || !enabled {
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
		return nil, ErrCreationNotAllowed
	}
	var created int
	if err := tx.QueryRow(ctx, `SELECT COUNT(*)::int FROM organizations WHERE created_by = $1 AND status <> 'archived'`, userID).Scan(&created); err != nil {
		return nil, err
	}
	if max > 0 && created >= max {
		return nil, ErrOrganizationLimit
	}

	var org Organization
	err = tx.QueryRow(ctx, `
		INSERT INTO organizations (name, created_by)
		VALUES ($1, $2)
		RETURNING id, name, description, website, status, created_at, updated_at`, name, userID).
		Scan(&org.ID, &org.Name, &org.Description, &org.Website, &org.Status, &org.CreatedAt, &org.UpdatedAt)
	if err != nil {
		return nil, err
	}
	org.Role = "owner"
	org.MemberCount = 1
	if _, err := tx.Exec(ctx, `INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'owner')`, org.ID, userID); err != nil {
		return nil, err
	}
	if err := appendAudit(ctx, tx, org.ID, &userID, "organization.created", map[string]any{"organization_id": org.ID.String()}); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &org, nil
}

func (s *Service) Get(ctx context.Context, userID, organizationID uuid.UUID) (*Organization, error) {
	var org Organization
	err := s.pool.QueryRow(ctx, `
		SELECT o.id, o.name, o.description, o.website, om.role, o.status,
		       (SELECT COUNT(*)::int FROM organization_members members WHERE members.organization_id = o.id),
		       o.created_at, o.updated_at
		FROM organization_members om JOIN organizations o ON o.id = om.organization_id
		WHERE om.user_id = $1 AND o.id = $2 AND o.status = 'active'`, userID, organizationID).
		Scan(&org.ID, &org.Name, &org.Description, &org.Website, &org.Role, &org.Status, &org.MemberCount, &org.CreatedAt, &org.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	return &org, err
}

func (s *Service) Update(ctx context.Context, userID, organizationID uuid.UUID, in Settings) (*Organization, error) {
	in.Name = strings.TrimSpace(in.Name)
	if !validOrganizationName(in.Name) || len([]rune(in.Description)) > 2000 || len(in.Website) > 500 {
		return nil, ErrInvalidInput
	}
	in.Website = strings.TrimSpace(in.Website)
	if in.Website != "" && !strings.HasPrefix(in.Website, "https://") && !strings.HasPrefix(in.Website, "http://") {
		return nil, ErrInvalidInput
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var org Organization
	err = tx.QueryRow(ctx, `
		UPDATE organizations o SET name = $3, description = $4, website = $5, updated_at = now()
		WHERE o.id = $2 AND o.status = 'active'
		  AND EXISTS (SELECT 1 FROM organization_members om WHERE om.organization_id = o.id AND om.user_id = $1 AND om.role IN ('owner', 'admin'))
		RETURNING o.id, o.name, o.description, o.website, o.status, o.created_at, o.updated_at,
		          (SELECT role FROM organization_members WHERE organization_id = o.id AND user_id = $1),
		          (SELECT COUNT(*)::int FROM organization_members WHERE organization_id = o.id)`,
		userID, organizationID, in.Name, strings.TrimSpace(in.Description), in.Website).
		Scan(&org.ID, &org.Name, &org.Description, &org.Website, &org.Status, &org.CreatedAt, &org.UpdatedAt, &org.Role, &org.MemberCount)
	if errors.Is(err, pgx.ErrNoRows) {
		var member bool
		if checkErr := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM organization_members WHERE organization_id = $1 AND user_id = $2)`, organizationID, userID).Scan(&member); checkErr != nil {
			return nil, checkErr
		}
		if !member {
			return nil, ErrNotFound
		}
		return nil, ErrNotAllowed
	}
	if err != nil {
		return nil, err
	}
	if err := appendAudit(ctx, tx, org.ID, &userID, "organization.settings_updated", map[string]any{"organization_id": org.ID.String()}); err != nil {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &org, nil
}

func (s *Service) ListMembers(ctx context.Context, userID, organizationID uuid.UUID) ([]Member, error) {
	var role string
	if err := s.pool.QueryRow(ctx, `
		SELECT role FROM organization_members WHERE organization_id = $1 AND user_id = $2`, organizationID, userID).Scan(&role); errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	} else if err != nil {
		return nil, err
	}
	if role != "owner" && role != "admin" {
		return nil, ErrNotAllowed
	}
	rows, err := s.pool.Query(ctx, `
		SELECT u.id, u.email, om.role, om.created_at
		FROM organization_members om JOIN users u ON u.id = om.user_id
		WHERE om.organization_id = $1 AND u.status <> 'blocked'
		  AND EXISTS (SELECT 1 FROM organizations o WHERE o.id = om.organization_id AND o.status = 'active')
		  AND EXISTS (SELECT 1 FROM organization_members actor WHERE actor.organization_id = $1 AND actor.user_id = $2 AND actor.role IN ('owner', 'admin'))
		ORDER BY CASE om.role WHEN 'owner' THEN 0 WHEN 'admin' THEN 1 ELSE 2 END, u.email`, organizationID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	members := make([]Member, 0)
	for rows.Next() {
		var member Member
		if err := rows.Scan(&member.UserID, &member.Email, &member.Role, &member.CreatedAt); err != nil {
			return nil, err
		}
		members = append(members, member)
	}
	return members, rows.Err()
}

func (s *Service) ListInvitations(ctx context.Context, userID, organizationID uuid.UUID) ([]Invitation, error) {
	var role string
	if err := s.pool.QueryRow(ctx, `
		SELECT om.role FROM organization_members om JOIN organizations o ON o.id = om.organization_id
		WHERE om.organization_id = $1 AND om.user_id = $2 AND o.status = 'active'`, organizationID, userID).Scan(&role); errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	} else if err != nil {
		return nil, err
	}
	if role != "owner" && role != "admin" {
		return nil, ErrNotAllowed
	}
	rows, err := s.pool.Query(ctx, `
		SELECT id, email, role, status, created_at
		FROM organization_invitations
		WHERE organization_id = $1 AND status = 'pending'
		  AND EXISTS (SELECT 1 FROM organization_members actor JOIN organizations o ON o.id = actor.organization_id WHERE actor.organization_id = $1 AND actor.user_id = $2 AND actor.role IN ('owner', 'admin') AND o.status = 'active')
		ORDER BY created_at DESC`, organizationID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	result := make([]Invitation, 0)
	for rows.Next() {
		var invitation Invitation
		if err := rows.Scan(&invitation.ID, &invitation.Email, &invitation.Role, &invitation.Status, &invitation.CreatedAt); err != nil {
			return nil, err
		}
		result = append(result, invitation)
	}
	return result, rows.Err()
}

func (s *Service) CreateInvitation(ctx context.Context, actorID, organizationID uuid.UUID, rawEmail string) (*Invitation, string, error) {
	email, err := normalizeInvitationEmail(rawEmail)
	if err != nil {
		return nil, "", err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, "", err
	}
	defer tx.Rollback(ctx)
	var role string
	err = tx.QueryRow(ctx, `
		SELECT om.role FROM organization_members om JOIN organizations o ON o.id = om.organization_id
		WHERE om.organization_id = $1 AND om.user_id = $2 AND o.status = 'active'`, organizationID, actorID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, "", ErrNotFound
	}
	if err != nil {
		return nil, "", err
	}
	if role != "owner" && role != "admin" {
		return nil, "", ErrNotAllowed
	}
	var alreadyMember bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (
		SELECT 1 FROM organization_members om JOIN users u ON u.id = om.user_id
		WHERE om.organization_id = $1 AND lower(u.email) = $2
	)`, organizationID, email).Scan(&alreadyMember); err != nil {
		return nil, "", err
	}
	if alreadyMember {
		return nil, "", ErrAlreadyMember
	}
	token, err := newInvitationToken()
	if err != nil {
		return nil, "", err
	}
	var invitation Invitation
	err = tx.QueryRow(ctx, `
		INSERT INTO organization_invitations (organization_id, email, invited_by, token_hash)
		VALUES ($1, $2, $3, $4)
		ON CONFLICT DO NOTHING
		RETURNING id, email, role, status, created_at`, organizationID, email, actorID, invitationTokenHash(token)).
		Scan(&invitation.ID, &invitation.Email, &invitation.Role, &invitation.Status, &invitation.CreatedAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, "", ErrInvitationPending
		}
		return nil, "", err
	}
	if err := appendAudit(ctx, tx, organizationID, &actorID, "organization.invitation_created", map[string]any{"invitation_id": invitation.ID.String()}); err != nil {
		return nil, "", err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, "", err
	}
	return &invitation, token, nil
}

func (s *Service) AcceptInvitation(ctx context.Context, userID uuid.UUID, userEmail, token string) (uuid.UUID, error) {
	if len(token) != 64 {
		return uuid.Nil, ErrInvitationNotFound
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return uuid.Nil, err
	}
	defer tx.Rollback(ctx)
	var invitationID, organizationID uuid.UUID
	var email, status string
	err = tx.QueryRow(ctx, `
		SELECT id, organization_id, email, status
		FROM organization_invitations
		WHERE token_hash = $1
		FOR UPDATE`, invitationTokenHash(token)).
		Scan(&invitationID, &organizationID, &email, &status)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, ErrInvitationNotFound
	}
	if err != nil {
		return uuid.Nil, err
	}
	if !strings.EqualFold(strings.TrimSpace(userEmail), email) {
		return uuid.Nil, ErrInvitationEmail
	}
	if status != "pending" {
		return uuid.Nil, ErrInvitationNotFound
	}
	var active bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM users WHERE id = $1 AND status <> 'blocked')`, userID).Scan(&active); err != nil {
		return uuid.Nil, err
	}
	if !active {
		return uuid.Nil, ErrNotFound
	}
	var orgActive bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM organizations WHERE id = $1 AND status = 'active')`, organizationID).Scan(&orgActive); err != nil {
		return uuid.Nil, err
	}
	if !orgActive {
		return uuid.Nil, ErrNotFound
	}
	if _, err := tx.Exec(ctx, `INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'member') ON CONFLICT (organization_id, user_id) DO NOTHING`, organizationID, userID); err != nil {
		return uuid.Nil, err
	}
	if _, err := tx.Exec(ctx, `UPDATE organization_invitations SET status = 'accepted', accepted_at = now() WHERE id = $1`, invitationID); err != nil {
		return uuid.Nil, err
	}
	if err := appendAudit(ctx, tx, organizationID, &userID, "organization.invitation_accepted", map[string]any{"invitation_id": invitationID.String()}); err != nil {
		return uuid.Nil, err
	}
	return organizationID, tx.Commit(ctx)
}

func (s *Service) RevokeInvitation(ctx context.Context, actorID, organizationID, invitationID uuid.UUID) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	var role string
	err = tx.QueryRow(ctx, `
		SELECT om.role FROM organization_members om JOIN organizations o ON o.id = om.organization_id
		WHERE om.organization_id = $1 AND om.user_id = $2 AND o.status = 'active'`, organizationID, actorID).Scan(&role)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if role != "owner" && role != "admin" {
		return ErrNotAllowed
	}
	tag, err := tx.Exec(ctx, `UPDATE organization_invitations SET status = 'revoked' WHERE id = $1 AND organization_id = $2 AND status = 'pending'`, invitationID, organizationID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrInvitationNotFound
	}
	if err := appendAudit(ctx, tx, organizationID, &actorID, "organization.invitation_revoked", map[string]any{"invitation_id": invitationID.String()}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) AdminList(ctx context.Context, search string, limit, offset int) ([]Organization, int, error) {
	search = strings.TrimSpace(search)
	if limit < 1 || limit > 200 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}
	var total int
	if err := s.pool.QueryRow(ctx, `SELECT COUNT(*)::int FROM organizations WHERE ($1 = '' OR name ILIKE '%' || $1 || '%' OR id::text = $1)`, search).Scan(&total); err != nil {
		return nil, 0, err
	}
	rows, err := s.pool.Query(ctx, `
		SELECT o.id, o.name, ''::text, ''::text, COALESCE(owner.role, ''), o.status,
		       (SELECT COUNT(*)::int FROM organization_members members WHERE members.organization_id = o.id),
		       o.created_at, o.updated_at
		FROM organizations o
		LEFT JOIN organization_members owner ON owner.organization_id = o.id AND owner.role = 'owner'
		WHERE ($1 = '' OR o.name ILIKE '%' || $1 || '%' OR o.id::text = $1)
		ORDER BY o.created_at DESC, o.id
		LIMIT $2 OFFSET $3`, search, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	result := make([]Organization, 0)
	for rows.Next() {
		var o Organization
		if err := rows.Scan(&o.ID, &o.Name, &o.Description, &o.Website, &o.Role, &o.Status, &o.MemberCount, &o.CreatedAt, &o.UpdatedAt); err != nil {
			return nil, 0, err
		}
		result = append(result, o)
	}
	return result, total, rows.Err()
}

func (s *Service) AdminSetStatus(ctx context.Context, adminID, organizationID uuid.UUID, status string) (*Organization, error) {
	if status != "active" && status != "suspended" && status != "archived" {
		return nil, ErrInvalidInput
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)
	var o Organization
	err = tx.QueryRow(ctx, `
		UPDATE organizations SET status = $2, updated_at = now() WHERE id = $1
		RETURNING id, name, description, website, status, created_at, updated_at`, organizationID, status).
		Scan(&o.ID, &o.Name, &o.Description, &o.Website, &o.Status, &o.CreatedAt, &o.UpdatedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrNotFound
	}
	if err != nil {
		return nil, err
	}
	if status == "archived" {
		if _, err := tx.Exec(ctx, `UPDATE organization_invitations SET status = 'revoked' WHERE organization_id = $1 AND status = 'pending'`, organizationID); err != nil {
			return nil, err
		}
	}
	if err := appendAudit(ctx, tx, organizationID, &adminID, "organization.platform_status_changed", map[string]any{"status": status}); err != nil {
		return nil, err
	}
	if err := tx.QueryRow(ctx, `SELECT COUNT(*)::int FROM organization_members WHERE organization_id = $1`, o.ID).Scan(&o.MemberCount); err != nil {
		return nil, err
	}
	if err := tx.QueryRow(ctx, `SELECT role FROM organization_members WHERE organization_id = $1 AND role = 'owner'`, o.ID).Scan(&o.Role); err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, err
	}
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &o, nil
}

func (s *Service) AdminRename(ctx context.Context, adminID, organizationID uuid.UUID, name string) error {
	name = strings.TrimSpace(name)
	if !validOrganizationName(name) {
		return ErrInvalidInput
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `UPDATE organizations SET name = $2, updated_at = now() WHERE id = $1`, organizationID, name)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	if err := appendAudit(ctx, tx, organizationID, &adminID, "organization.platform_renamed", map[string]any{"name": name}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}

func (s *Service) Archive(ctx context.Context, userID, organizationID uuid.UUID) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	tag, err := tx.Exec(ctx, `
		UPDATE organizations o SET status = 'archived', updated_at = now()
		WHERE o.id = $2 AND o.status = 'active'
		  AND EXISTS (SELECT 1 FROM organization_members om WHERE om.organization_id = o.id AND om.user_id = $1 AND om.role = 'owner')`,
		userID, organizationID)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		var isOwner bool
		if err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM organization_members WHERE organization_id = $1 AND user_id = $2 AND role = 'owner')`, organizationID, userID).Scan(&isOwner); err != nil {
			return err
		}
		if !isOwner {
			return ErrNotAllowed
		}
		return ErrNotFound
	}
	if _, err := tx.Exec(ctx, `UPDATE organization_invitations SET status = 'revoked' WHERE organization_id = $1 AND status = 'pending'`, organizationID); err != nil {
		return err
	}
	if err := appendAudit(ctx, tx, organizationID, &userID, "organization.archived", map[string]any{"organization_id": organizationID.String()}); err != nil {
		return err
	}
	return tx.Commit(ctx)
}
