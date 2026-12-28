package memory

import (
	"context"
	"database/sql"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/objectstore"
	"github.com/n8node/maas/backend/internal/resource"
)

// StoredFile is a row from memory_stored_files with instance context.
type StoredFile struct {
	ID             uuid.UUID
	UploadedBy     *uuid.UUID
	InstanceID     *uuid.UUID
	InstanceName   string
	MemoryType     string
	Filename       string
	MimeType       string
	ByteSize       int64
	ObjectKey      string
	RagSourceID    *uuid.UUID
	WikiSourceID   *uuid.UUID
	RagTokensTotal *int64
	AttachedCount  int
	Attachments    []StoredFileAttachment
	CreatedAt      time.Time
}

type StoredFileAttachment struct {
	InstanceID   uuid.UUID
	InstanceName string
	MemoryType   string
	RagSourceID  *uuid.UUID
	WikiSourceID *uuid.UUID
}

// StoredFilesOverview aggregates for dashboard charts and badges.
type StoredFilesOverview struct {
	TotalFiles           int                    `json:"total_files"`
	TotalBytes           int64                  `json:"total_bytes"`
	OriginalBytes        int64                  `json:"original_bytes"`
	DerivedBytes         int64                  `json:"derived_bytes"`
	InstanceCount        int                    `json:"instance_count"`
	ObjectStorageEnabled bool                   `json:"object_storage_enabled"`
	WorkspaceType        string                 `json:"workspace_type"`
	WorkspaceID          uuid.UUID              `json:"workspace_id"`
	CanManage            bool                   `json:"can_manage"`
	ActorID              uuid.UUID              `json:"actor_id"`
	ByType               []StoredFilesTypeSlice `json:"by_type"`
	ByInstance           []StoredFilesInstSlice `json:"by_instance"`
}

// StoredFilesTypeSlice is storage grouped by coarse mime category.
type StoredFilesTypeSlice struct {
	Category string `json:"category"`
	Bytes    int64  `json:"bytes"`
}

// StoredFilesInstSlice is storage per memory instance.
type StoredFilesInstSlice struct {
	InstanceID   uuid.UUID `json:"instance_id"`
	InstanceName string    `json:"instance_name"`
	MemoryType   string    `json:"memory_type"`
	Bytes        int64     `json:"bytes"`
}

func storedFileOwnerPredicate(ctx context.Context, alias, ownerArg string) string {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		return alias + ".owner_type = 'organization' AND " + alias + ".owner_organization_id = " + ownerArg + "::uuid"
	}
	return alias + ".owner_type = 'user' AND " + alias + ".owner_user_id = " + ownerArg + "::uuid"
}

func storedInstanceOwnerPredicate(ctx context.Context, alias, ownerArg string) string {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		return alias + ".owner_type = 'organization' AND " + alias + ".owner_organization_id = " + ownerArg + "::uuid"
	}
	return alias + ".owner_type = 'user' AND " + alias + ".owner_user_id = " + ownerArg + "::uuid"
}

func workspaceOwnerID(ctx context.Context, userID uuid.UUID) uuid.UUID {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		return scope.OwnerID
	}
	return userID
}

// StoredFilesOverview returns aggregates for the Files UI (charts + sidebar count).
func (s *Service) StoredFilesOverview(ctx context.Context, userID uuid.UUID) (StoredFilesOverview, error) {
	var out StoredFilesOverview
	out.ObjectStorageEnabled = s.obj != nil && s.obj.IsActive(ctx)
	out.CanManage = true
	out.WorkspaceType = string(resource.OwnerUser)
	out.WorkspaceID = userID
	out.ActorID = userID
	fileOwner := storedFileOwnerPredicate(ctx, "fo", "$1")
	instanceOwner := storedInstanceOwnerPredicate(ctx, "io", "$1")
	attachmentFileOwner := storedFileOwnerPredicate(ctx, "afo", "$1")
	ownerArgs := []any{userID}
	attachmentObjectKeyFilter := ""
	instanceFileKeyFilter := ""
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		out.WorkspaceType = string(scope.OwnerType)
		out.WorkspaceID = scope.OwnerID
		out.CanManage = scope.Role == "owner" || scope.Role == "admin"
		out.ActorID = scope.ActorID
		fileOwner = storedFileOwnerPredicate(ctx, "fo", "$1")
		instanceOwner = storedInstanceOwnerPredicate(ctx, "io", "$1")
		attachmentFileOwner = storedFileOwnerPredicate(ctx, "afo", "$1")
		attachmentObjectKeyFilter = ` AND af.object_key LIKE 'memory-uploads/organizations/' || $1::uuid::text || '/%'`
		instanceFileKeyFilter = ` AND f.object_key LIKE 'memory-uploads/organizations/' || $1::uuid::text || '/%'`
		ownerArgs = []any{scope.OwnerID}
	}

	err := s.pool.QueryRow(ctx, `
		SELECT COUNT(*)::int, COALESCE(SUM(f.byte_size), 0)::bigint,
		  COALESCE((SELECT COUNT(DISTINCT a.instance_id)::int
		            FROM memory_file_attachments a
		            JOIN memory_instances m ON m.id = a.instance_id
		            JOIN resource_ownership io ON io.resource_type = 'memory_instance' AND io.resource_id = m.id
		            JOIN memory_stored_files af ON af.id=a.file_id AND af.user_id=io.service_owner_id
		            JOIN resource_ownership afo ON afo.resource_type='stored_file' AND afo.resource_id=af.id
			WHERE m.user_id = io.service_owner_id AND `+instanceOwner+` AND `+attachmentFileOwner+attachmentObjectKeyFilter+`), 0)::int
		FROM memory_stored_files f
		JOIN resource_ownership fo ON fo.resource_type = 'stored_file' AND fo.resource_id = f.id
		WHERE f.user_id = fo.service_owner_id AND `+fileOwner, ownerArgs...).Scan(&out.TotalFiles, &out.OriginalBytes, &out.InstanceCount)
	if err != nil {
		return out, err
	}
	derivedRows, err := s.pool.Query(ctx, `
		WITH owned_files AS (
			SELECT f.id FROM memory_stored_files f
			JOIN resource_ownership fo ON fo.resource_type = 'stored_file' AND fo.resource_id = f.id
			WHERE f.user_id = fo.service_owner_id AND `+fileOwner+`
		),
		rag_sources_owned AS (
			SELECT DISTINCT rs.id
			FROM rag_sources rs
			JOIN memory_file_attachments a ON a.instance_id = rs.instance_id AND a.rag_source_id = rs.id
			JOIN owned_files f ON f.id = a.file_id
		),
		wiki_sources_owned AS (
			SELECT DISTINCT ws.id
			FROM wiki_sources ws
			JOIN memory_file_attachments a ON a.instance_id = ws.instance_id AND a.wiki_source_id = ws.id
			JOIN owned_files f ON f.id = a.file_id
		)
		SELECT
			COALESCE((SELECT SUM(octet_length(c.content)::bigint + CASE WHEN c.embedding IS NULL THEN 0 ELSE 6144 END + 256)
			          FROM rag_chunks c JOIN rag_sources_owned rs ON rs.id = c.source_id), 0)::bigint
			+ COALESCE((SELECT SUM(octet_length(rs.filename)::bigint + octet_length(rs.mime_type)::bigint + 256)
			           FROM rag_sources rs JOIN rag_sources_owned owned ON owned.id = rs.id), 0)::bigint
			+ COALESCE((SELECT SUM(octet_length(seg.content)::bigint + 256)
			           FROM wiki_segments seg JOIN wiki_sources_owned ws ON ws.id = seg.source_id), 0)::bigint
			+ COALESCE((SELECT SUM(octet_length(ws.title)::bigint + 256)
			           FROM wiki_sources ws JOIN wiki_sources_owned owned ON owned.id = ws.id), 0)::bigint AS bytes`, ownerArgs...)
	if err != nil {
		return out, err
	}
	for derivedRows.Next() {
		var bytes int64
		if err := derivedRows.Scan(&bytes); err != nil {
			derivedRows.Close()
			return out, err
		}
		out.DerivedBytes += bytes
	}
	if err := derivedRows.Err(); err != nil {
		derivedRows.Close()
		return out, err
	}
	derivedRows.Close()
	out.TotalBytes = out.OriginalBytes + out.DerivedBytes
	if err != nil {
		return out, err
	}

	// By MIME category (single scan)
	rows, err := s.pool.Query(ctx, `
		SELECT
			CASE
				WHEN LOWER(f.mime_type) LIKE 'image/%' THEN 'images'
				WHEN LOWER(f.mime_type) LIKE 'audio/%' THEN 'audio'
				WHEN LOWER(f.mime_type) LIKE 'video/%' THEN 'video'
				WHEN LOWER(f.mime_type) LIKE '%pdf%' OR LOWER(f.filename) LIKE '%.pdf' THEN 'pdf'
				WHEN LOWER(f.filename) ~ '\.(docx?|rtf|txt|md|markdown|csv|xlsx?|pptx?|ods|odt)$' THEN 'documents'
				ELSE 'other'
			END AS cat,
			SUM(f.byte_size)::bigint
		FROM memory_stored_files f
		JOIN resource_ownership fo ON fo.resource_type = 'stored_file' AND fo.resource_id = f.id
		WHERE f.user_id = fo.service_owner_id AND `+fileOwner+`
		GROUP BY 1
		ORDER BY SUM(f.byte_size) DESC`, ownerArgs...)
	if err != nil {
		return out, err
	}
	defer rows.Close()
	for rows.Next() {
		var cat string
		var b int64
		if err := rows.Scan(&cat, &b); err != nil {
			return out, err
		}
		if b > 0 {
			out.ByType = append(out.ByType, StoredFilesTypeSlice{Category: cat, Bytes: b})
		}
	}
	if err := rows.Err(); err != nil {
		return out, err
	}

	instRows, err := s.pool.Query(ctx, `
		SELECT m.id, m.name, m.memory_type, SUM(f.byte_size)::bigint
		FROM memory_file_attachments a
		INNER JOIN memory_instances m ON m.id = a.instance_id
		JOIN resource_ownership io ON io.resource_type = 'memory_instance' AND io.resource_id = m.id AND io.service_owner_id=m.user_id
		INNER JOIN memory_stored_files f ON f.id = a.file_id AND f.user_id=m.user_id
		JOIN resource_ownership fo ON fo.resource_type = 'stored_file' AND fo.resource_id = f.id
		WHERE m.user_id = io.service_owner_id AND `+instanceOwner+` AND `+fileOwner+` AND `+attachmentFileOwner+instanceFileKeyFilter+`
		GROUP BY m.id, m.name, m.memory_type
		ORDER BY SUM(f.byte_size) DESC
		LIMIT 20`, ownerArgs...)
	if err != nil {
		return out, err
	}
	defer instRows.Close()
	for instRows.Next() {
		var r StoredFilesInstSlice
		if err := instRows.Scan(&r.InstanceID, &r.InstanceName, &r.MemoryType, &r.Bytes); err != nil {
			return out, err
		}
		out.ByInstance = append(out.ByInstance, r)
	}
	return out, instRows.Err()
}

// ListStoredFiles returns paginated stored originals for the user.
func (s *Service) ListStoredFiles(ctx context.Context, userID uuid.UUID, instanceID *uuid.UUID, q, sort, category string, limit, offset int) ([]StoredFile, int, error) {
	if limit < 1 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}
	q = strings.TrimSpace(q)
	order := "f.created_at DESC"
	switch sort {
	case "oldest":
		order = "f.created_at ASC"
	case "largest":
		order = "f.byte_size::bigint DESC, f.created_at DESC"
	case "name":
		order = "LOWER(f.filename) ASC, f.created_at DESC"
	case "newest", "":
		order = "f.created_at DESC"
	}

	fileOwner := storedFileOwnerPredicate(ctx, "fo", "$1")
	attachmentFileOwner := storedFileOwnerPredicate(ctx, "afo", "$1")
	instanceOwner := storedInstanceOwnerPredicate(ctx, "io", "$1")
	fileKeyFilter := " AND f.object_key NOT LIKE 'memory-uploads/organizations/%'"
	attachedFileKeyFilter := " AND f.object_key NOT LIKE 'memory-uploads/organizations/%'"
	args := []any{userID}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		fileOwner = storedFileOwnerPredicate(ctx, "fo", "$1")
		attachmentFileOwner = storedFileOwnerPredicate(ctx, "afo", "$1")
		instanceOwner = storedInstanceOwnerPredicate(ctx, "io", "$1")
		fileKeyFilter = ` AND f.object_key LIKE 'memory-uploads/organizations/' || $1::uuid::text || '/%'`
		attachedFileKeyFilter = ` AND f.object_key LIKE 'memory-uploads/organizations/' || $1::uuid::text || '/%'`
		args = []any{scope.OwnerID}
	}
	base := `
		FROM memory_stored_files f
		JOIN resource_ownership fo ON fo.resource_type = 'stored_file' AND fo.resource_id = f.id
		LEFT JOIN LATERAL (
			SELECT
				a.instance_id,
				m.name AS instance_name,
				m.memory_type,
				a.rag_source_id,
				a.wiki_source_id,
				rs.tokens_total
			FROM memory_file_attachments a
			INNER JOIN memory_instances m ON m.id = a.instance_id
			JOIN resource_ownership io ON io.resource_type = 'memory_instance' AND io.resource_id = m.id
				AND m.user_id = io.service_owner_id
			LEFT JOIN rag_sources rs ON rs.id = a.rag_source_id AND rs.instance_id = a.instance_id
		WHERE a.file_id = f.id AND m.user_id = io.service_owner_id AND ` + instanceOwner + `
			AND EXISTS (SELECT 1 FROM resource_ownership afo WHERE afo.resource_type='stored_file' AND afo.resource_id=f.id AND ` + attachmentFileOwner + `)
			` + attachedFileKeyFilter + `
			ORDER BY a.created_at ASC
			LIMIT 1
		) att ON TRUE
		LEFT JOIN LATERAL (
			SELECT COUNT(*)::int AS attached_count
			FROM memory_file_attachments a
			INNER JOIN memory_instances m ON m.id = a.instance_id
			JOIN resource_ownership io ON io.resource_type = 'memory_instance' AND io.resource_id = m.id
				AND m.user_id = io.service_owner_id
			WHERE a.file_id = f.id AND m.user_id = io.service_owner_id AND ` + instanceOwner + `
			  AND EXISTS (SELECT 1 FROM resource_ownership afo WHERE afo.resource_type='stored_file' AND afo.resource_id=f.id AND ` + attachmentFileOwner + `)
			  ` + attachedFileKeyFilter + `
		) ac ON TRUE
		WHERE f.user_id = fo.service_owner_id AND ` + fileOwner + fileKeyFilter
	argN := len(args) + 1
	if instanceID != nil {
		base += fmt.Sprintf(` AND EXISTS (
			SELECT 1
			FROM memory_file_attachments a
			INNER JOIN memory_instances m ON m.id = a.instance_id
			JOIN resource_ownership io ON io.resource_type = 'memory_instance' AND io.resource_id = m.id
				AND m.user_id = io.service_owner_id
			WHERE a.file_id = f.id AND a.instance_id = $%d AND m.user_id = io.service_owner_id AND `+instanceOwner+` AND EXISTS (SELECT 1 FROM resource_ownership afo WHERE afo.resource_type='stored_file' AND afo.resource_id=f.id AND `+attachmentFileOwner+`)`+attachedFileKeyFilter+`
		)`, argN)
		args = append(args, *instanceID)
		argN++
	}
	if q != "" {
		pat := "%" + q + "%"
		base += fmt.Sprintf(` AND (f.filename ILIKE $%d OR f.object_key ILIKE $%d)`, argN, argN+1)
		args = append(args, pat, pat)
		argN += 2
	}
	switch strings.ToLower(strings.TrimSpace(category)) {
	case "images":
		base += ` AND LOWER(f.mime_type) LIKE 'image/%'`
	case "av":
		base += ` AND (LOWER(f.mime_type) LIKE 'audio/%' OR LOWER(f.mime_type) LIKE 'video/%')`
	case "docs":
		base += ` AND (
			LOWER(f.mime_type) LIKE '%pdf%' OR LOWER(f.filename) LIKE '%.pdf'
			OR LOWER(f.filename) ~ '\.(docx?|rtf|txt|md|markdown|csv|xlsx?|pptx?|ods|odt)$'
			OR LOWER(f.mime_type) LIKE '%word%'
			OR LOWER(f.mime_type) LIKE '%excel%'
			OR LOWER(f.mime_type) LIKE '%powerpoint%'
		)`
	}

	var total int
	if err := s.pool.QueryRow(ctx, `SELECT COUNT(*)::int `+base, args...).Scan(&total); err != nil {
		return nil, 0, err
	}

	args = append(args, limit, offset)
	limitArg := argN
	offArg := argN + 1
	sqlList := fmt.Sprintf(`
		SELECT f.id, f.uploaded_by_user_id, att.instance_id, COALESCE(att.instance_name, ''), COALESCE(att.memory_type, ''), f.filename, f.mime_type, f.byte_size::bigint,
		       f.object_key, att.rag_source_id, att.wiki_source_id, att.tokens_total, COALESCE(ac.attached_count, 0)::int, f.created_at
		%s
		ORDER BY %s
		LIMIT $%d OFFSET $%d`, base, order, limitArg, offArg)

	rows, err := s.pool.Query(ctx, sqlList, args...)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var list []StoredFile
	for rows.Next() {
		var r StoredFile
		var tok sql.NullInt64
		var instID sql.NullString
		if err := rows.Scan(&r.ID, &r.UploadedBy, &instID, &r.InstanceName, &r.MemoryType, &r.Filename, &r.MimeType,
			&r.ByteSize, &r.ObjectKey, &r.RagSourceID, &r.WikiSourceID, &tok, &r.AttachedCount, &r.CreatedAt); err != nil {
			return nil, 0, err
		}
		if instID.Valid && strings.TrimSpace(instID.String) != "" {
			if parsed, err := uuid.Parse(instID.String); err == nil {
				r.InstanceID = &parsed
			}
		}
		if tok.Valid {
			v := tok.Int64
			r.RagTokensTotal = &v
		}
		list = append(list, r)
	}
	if err := rows.Err(); err != nil {
		return nil, 0, err
	}
	if len(list) == 0 {
		return list, total, nil
	}

	fileIDs := make([]uuid.UUID, 0, len(list))
	for _, item := range list {
		fileIDs = append(fileIDs, item.ID)
	}
	ownerID := workspaceOwnerID(ctx, userID)
	instanceOwnerFilter := storedInstanceOwnerPredicate(ctx, "io", "$2")
	instanceArgs := []any{fileIDs, ownerID}
	attachmentOwnerPredicate := storedFileOwnerPredicate(ctx, "fo", "$2")
	attachmentKeyFilter := ""
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		attachmentKeyFilter = ` AND f.object_key LIKE 'memory-uploads/organizations/' || $2::uuid::text || '/%'`
	}
	attRows, err := s.pool.Query(ctx, `
		SELECT a.file_id, a.instance_id, m.name, m.memory_type, a.rag_source_id, a.wiki_source_id
		FROM memory_file_attachments a
		INNER JOIN memory_instances m ON m.id = a.instance_id
		JOIN resource_ownership io ON io.resource_type = 'memory_instance' AND io.resource_id = m.id
			AND m.user_id = io.service_owner_id
		INNER JOIN memory_stored_files f ON f.id=a.file_id AND f.user_id=m.user_id
		JOIN resource_ownership fo ON fo.resource_type='stored_file' AND fo.resource_id=f.id
		WHERE a.file_id = ANY($1::uuid[]) AND `+instanceOwnerFilter+` AND `+attachmentOwnerPredicate+attachmentKeyFilter+`
		ORDER BY a.created_at ASC`, instanceArgs...)
	if err != nil {
		return nil, 0, err
	}
	defer attRows.Close()

	byFile := make(map[uuid.UUID][]StoredFileAttachment, len(list))
	for attRows.Next() {
		var fileID uuid.UUID
		var a StoredFileAttachment
		if err := attRows.Scan(&fileID, &a.InstanceID, &a.InstanceName, &a.MemoryType, &a.RagSourceID, &a.WikiSourceID); err != nil {
			return nil, 0, err
		}
		byFile[fileID] = append(byFile[fileID], a)
	}
	if err := attRows.Err(); err != nil {
		return nil, 0, err
	}
	for i := range list {
		list[i].Attachments = byFile[list[i].ID]
	}
	return list, total, nil
}

// DeleteStoredFile removes one canonical workspace-owned file and its attached derived sources.
func (s *Service) DeleteStoredFile(ctx context.Context, userID, fileID uuid.UUID) error {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return err
	}
	if err := requireOrganizationManagement(ctx); err != nil {
		return err
	}
	ownerPredicate := storedFileOwnerPredicate(ctx, "ro", "$3::uuid")
	ownerArgs := []any{userID, fileID, workspaceOwnerID(ctx, userID)}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		ownerArgs[2] = scope.OwnerID
	}
	var objectKey string
	err := s.pool.QueryRow(ctx, `
		SELECT f.object_key
		FROM memory_stored_files f
		JOIN resource_ownership ro ON ro.resource_type = 'stored_file' AND ro.resource_id = f.id
		WHERE f.id = $2::uuid AND f.user_id = $1::uuid AND f.user_id=ro.service_owner_id AND `+ownerPredicate, ownerArgs...).Scan(&objectKey)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}

	type attachmentRow struct {
		InstanceID uuid.UUID
		RagID      *uuid.UUID
		WikiID     *uuid.UUID
	}
	attachmentArgs := []any{fileID, workspaceOwnerID(ctx, userID)}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		attachmentArgs[1] = scope.OwnerID
	}
	rows, err := s.pool.Query(ctx, `
		SELECT a.instance_id, a.rag_source_id, a.wiki_source_id
		FROM memory_file_attachments a
		JOIN memory_instances m ON m.id = a.instance_id
		JOIN resource_ownership io ON io.resource_type = 'memory_instance' AND io.resource_id = m.id
		JOIN memory_stored_files af ON af.id=a.file_id AND af.user_id=m.user_id
		JOIN resource_ownership afo ON afo.resource_type='stored_file' AND afo.resource_id=af.id
		WHERE a.file_id = $1::uuid AND m.user_id = io.service_owner_id AND `+storedInstanceOwnerPredicate(ctx, "io", "$2")+` AND `+storedFileOwnerPredicate(ctx, "afo", "$2"), attachmentArgs...)
	if err != nil {
		return err
	}
	var atts []attachmentRow
	for rows.Next() {
		var a attachmentRow
		if err := rows.Scan(&a.InstanceID, &a.RagID, &a.WikiID); err != nil {
			rows.Close()
			return err
		}
		atts = append(atts, a)
	}
	rows.Close()
	if err := rows.Err(); err != nil {
		return err
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	for _, a := range atts {
		if a.RagID != nil && *a.RagID != uuid.Nil {
			_, _ = tx.Exec(ctx, `DELETE FROM rag_sources WHERE id = $1::uuid AND instance_id = $2::uuid`, *a.RagID, a.InstanceID)
		}
		if a.WikiID != nil && *a.WikiID != uuid.Nil {
			_, _ = tx.Exec(ctx, `DELETE FROM wiki_sources WHERE id = $1::uuid AND instance_id = $2::uuid`, *a.WikiID, a.InstanceID)
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM memory_file_attachments WHERE user_id = $1::uuid AND file_id = $2::uuid`, userID, fileID); err != nil {
		return err
	}
	if _, err := tx.Exec(ctx, `DELETE FROM memory_file_attachments WHERE file_id=$1::uuid`, fileID); err != nil {
		return err
	}
	deleteOwnerPredicate := storedFileOwnerPredicate(ctx, "ro", "$3::uuid")
	ct, err := tx.Exec(ctx, `DELETE FROM memory_stored_files f USING resource_ownership ro WHERE f.id = $2::uuid AND f.user_id = $1::uuid AND f.user_id=ro.service_owner_id AND ro.resource_type = 'stored_file' AND ro.resource_id = f.id AND `+deleteOwnerPredicate, ownerArgs...)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return ErrNotFound
	}
	if _, err := tx.Exec(ctx, `DELETE FROM resource_ownership WHERE resource_type = 'stored_file' AND resource_id = $1::uuid`, fileID); err != nil {
		return err
	}
	if s.obj != nil && strings.TrimSpace(objectKey) != "" && objectKeyAllowedForWorkspace(ctx, userID, uuid.Nil, objectKey) {
		if err := s.obj.DeleteKey(ctx, objectKey); err != nil {
			return fmt.Errorf("object storage deletion failed: %w", err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	return nil
}

// PresignStoredFileDownload returns a short-lived GET URL for the original bytes.
func (s *Service) PresignStoredFileDownload(ctx context.Context, userID, fileID uuid.UUID) (string, error) {
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return "", ErrObjectStorageUnavailable
	}
	ownerPredicate := storedFileOwnerPredicate(ctx, "ro", "$3")
	args := []any{userID, fileID, workspaceOwnerID(ctx, userID)}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		ownerPredicate = storedFileOwnerPredicate(ctx, "ro", "$3")
		args[2] = scope.OwnerID
	}
	var key string
	err := s.pool.QueryRow(ctx, `
		SELECT f.object_key
		FROM memory_stored_files f
		JOIN resource_ownership ro ON ro.resource_type = 'stored_file' AND ro.resource_id = f.id
		WHERE f.id = $2 AND f.user_id = $1 AND f.user_id=ro.service_owner_id AND `+ownerPredicate, args...).Scan(&key)
	if errors.Is(err, pgx.ErrNoRows) {
		return "", ErrNotFound
	}
	if err != nil {
		return "", err
	}
	key = strings.TrimSpace(key)
	if key == "" {
		return "", fmt.Errorf("missing object key")
	}
	if !objectKeyAllowedForWorkspace(ctx, userID, uuid.Nil, key) {
		return "", ErrNotFound
	}
	return s.obj.PresignGet(ctx, key, 15*time.Minute)
}

// LibraryUploadPresign issues a short-lived server-relay ticket for library uploads.
func (s *Service) LibraryUploadPresign(ctx context.Context, userID uuid.UUID, filename, contentType string, declaredSize int64) (objectKey, ticket string, signedHeaders map[string]string, err error) {
	if err = ensureOrganizationBillingAvailable(ctx); err != nil {
		return "", "", nil, err
	}
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return "", "", nil, ErrObjectStorageUnavailable
	}
	if declaredSize < 1 || declaredSize > int64(objectstore.MaxIngestFileBytes) {
		return "", "", nil, fmt.Errorf("invalid file size")
	}
	name := filepath.Base(strings.TrimSpace(filename))
	if name == "" || name == "." {
		return "", "", nil, fmt.Errorf("filename required")
	}
	key := objectstore.BuildUserObjectKey(userID, name)
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		key = objectstore.BuildOrganizationObjectKey(scope.OwnerID, name)
	}
	// The billing check subtracts bytes already attributed to this key, so a
	// replacement only consumes the size increase while new keys reserve the
	// declared upload size.
	if err = s.bill.EnsureStorageAvailable(ctx, userID, declaredSize, key); err != nil {
		return "", "", nil, err
	}
	ct := strings.TrimSpace(contentType)
	if ct == "" {
		ct = "application/octet-stream"
	}
	issued, err := s.obj.SignUploadTicket(workspaceUploadTicket(ctx, userID, uuid.Nil, "library_file", key, name, ct, declaredSize))
	if err != nil {
		return "", "", nil, err
	}
	return key, issued, map[string]string{"Content-Type": ct}, nil
}

// LibraryUploadComplete registers uploaded bytes in file library.
func (s *Service) LibraryUploadComplete(ctx context.Context, userID uuid.UUID, objectKey, filename, mime string) (uuid.UUID, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return uuid.Nil, err
	}
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return uuid.Nil, ErrObjectStorageUnavailable
	}
	if !objectKeyAllowedForWorkspace(ctx, userID, uuid.Nil, objectKey) {
		return uuid.Nil, fmt.Errorf("invalid object key")
	}
	// Organization membership alone must not allow a member to claim a personal
	// object's key into the organization library through the complete endpoint.
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization && !objectstore.ObjectKeyBelongsToOrganization(scope.OwnerID, objectKey) {
		return uuid.Nil, fmt.Errorf("invalid object key")
	}
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return uuid.Nil, err
	}
	sz, detectedMime, err := s.obj.HeadObject(ctx, objectKey)
	if err != nil {
		return uuid.Nil, err
	}
	if sz <= 0 || sz > int64(objectstore.MaxIngestFileBytes) {
		return uuid.Nil, fmt.Errorf("file too large or empty")
	}
	name := filepath.Base(strings.TrimSpace(filename))
	if name == "" || name == "." {
		name = objectKeyTail(objectKey)
	}
	useMime := strings.TrimSpace(mime)
	if useMime == "" {
		useMime = strings.TrimSpace(detectedMime)
	}
	if useMime == "" {
		useMime = "application/octet-stream"
	}
	scope, scoped := resource.ScopeFromContext(ctx)
	uploaderID := userID
	ownerType, ownerUserID, ownerOrganizationID := string(resource.OwnerUser), any(userID), any(nil)
	if scoped {
		if scope.ActorID != uuid.Nil {
			uploaderID = scope.ActorID
		}
		if scope.OwnerType == resource.OwnerOrganization {
			ownerType, ownerUserID, ownerOrganizationID = string(scope.OwnerType), nil, scope.OwnerID
		}
	}
	var fileID uuid.UUID
	err = s.bill.WithStorageCapacity(ctx, userID, strings.TrimSpace(objectKey), sz, func(tx pgx.Tx) error {
		if err := tx.QueryRow(ctx, `
			INSERT INTO memory_stored_files (user_id, uploaded_by_user_id, instance_id, object_key, filename, mime_type, byte_size)
			VALUES ($1, $2, NULL, $3, $4, $5, $6)
		ON CONFLICT (object_key) DO NOTHING
			RETURNING id`, userID, uploaderID, strings.TrimSpace(objectKey), name, useMime, sz).Scan(&fileID); err != nil {
			if !errors.Is(err, pgx.ErrNoRows) {
				return err
			}
			workspaceKeyFilter := `f.object_key NOT LIKE 'memory-uploads/organizations/%'`
			if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
				workspaceKeyFilter = `f.object_key LIKE 'memory-uploads/organizations/' || $3::uuid::text || '/%'`
			}
			if err := tx.QueryRow(ctx, `
				SELECT f.id FROM memory_stored_files f
				JOIN resource_ownership ro ON ro.resource_type='stored_file' AND ro.resource_id=f.id
				WHERE f.object_key=$1 AND f.user_id=$2 AND f.user_id=ro.service_owner_id AND `+workspaceKeyFilter+` AND `+storedFileOwnerPredicate(ctx, "ro", "$3"), strings.TrimSpace(objectKey), userID, workspaceOwnerID(ctx, userID)).Scan(&fileID); err != nil {
				return err
			}
		}
		_, err := tx.Exec(ctx, `
			INSERT INTO resource_ownership (resource_type, resource_id, owner_type, owner_user_id, owner_organization_id, service_owner_id, created_by, updated_by)
			VALUES ('stored_file', $1, $2, $3, $4, $5, $6, $6)
			ON CONFLICT (resource_type, resource_id) DO NOTHING`, fileID, ownerType, ownerUserID, ownerOrganizationID, userID, uploaderID)
		if err != nil {
			return err
		}
		var belongs bool
		ownerID := workspaceOwnerID(ctx, userID)
		keyFilter := `f.object_key NOT LIKE 'memory-uploads/organizations/%'`
		if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
			keyFilter = `f.object_key LIKE 'memory-uploads/organizations/' || $2::uuid::text || '/%'`
		}
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM memory_stored_files f JOIN resource_ownership ro ON ro.resource_type='stored_file' AND ro.resource_id=f.id WHERE f.id=$1 AND f.user_id=ro.service_owner_id AND `+keyFilter+` AND `+storedFileOwnerPredicate(ctx, "ro", "$2")+`)`, fileID, ownerID).Scan(&belongs); err != nil {
			return err
		}
		if !belongs {
			return ErrNotFound
		}
		if _, err := tx.Exec(ctx, `UPDATE memory_stored_files SET uploaded_by_user_id=$2, filename=$3, mime_type=$4, byte_size=$5 WHERE id=$1`, fileID, uploaderID, name, useMime, sz); err != nil {
			return err
		}
		return nil
	})
	if err != nil {
		return uuid.Nil, err
	}
	return fileID, nil
}

func objectKeyTail(key string) string {
	parts := strings.Split(strings.TrimSpace(key), "/")
	if len(parts) == 0 {
		return "upload.bin"
	}
	last := strings.TrimSpace(parts[len(parts)-1])
	if last == "" {
		return "upload.bin"
	}
	return last
}

func (s *Service) cloneRAGSourceAcrossInstances(ctx context.Context, targetInstanceID, sourceID uuid.UUID) (*uuid.UUID, error) {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	var filename, mimeType, embedModel string
	var byteSize, tokensTotal int64
	var chunkCount int
	var contentHash, externalKey sql.NullString
	var syncStatus string
	var indexedAt, contentUpdatedAt sql.NullTime
	err = tx.QueryRow(ctx, `
		SELECT filename, byte_size, mime_type, embedding_model, tokens_total, chunk_count,
		       content_hash, external_key, sync_status, indexed_at, content_updated_at
		FROM rag_sources
		WHERE id = $1`, sourceID).Scan(
		&filename, &byteSize, &mimeType, &embedModel, &tokensTotal, &chunkCount,
		&contentHash, &externalKey, &syncStatus, &indexedAt, &contentUpdatedAt)
	if err != nil {
		return nil, err
	}

	var clonedID uuid.UUID
	err = tx.QueryRow(ctx, `
		INSERT INTO rag_sources (
			instance_id, filename, byte_size, mime_type, embedding_model,
			tokens_total, chunk_count, content_hash, external_key,
			sync_status, indexed_at, content_updated_at
		)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
		RETURNING id`,
		targetInstanceID, filename, byteSize, mimeType, embedModel, tokensTotal, chunkCount,
		nullStringVal(contentHash), nullStringVal(externalKey), syncStatus, indexedAt, contentUpdatedAt).Scan(&clonedID)
	if err != nil {
		return nil, err
	}

	_, err = tx.Exec(ctx, `
		INSERT INTO rag_chunks (instance_id, user_scope, source_label, content, token_estimate, source_id, embedding)
		SELECT $1, user_scope, source_label, content, token_estimate, $2, embedding
		FROM rag_chunks
		WHERE source_id = $3`,
		targetInstanceID, clonedID, sourceID)
	if err != nil {
		return nil, err
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}
	return &clonedID, nil
}

// AttachStoredFileToInstance attaches one library file to an instance.
// For RAG, if vectors already exist on another attachment for this file, it clones vectors without additional token usage.
func (s *Service) AttachStoredFileToInstance(ctx context.Context, userID, fileID, instanceID uuid.UUID, userScope *string) (*FileIngestResult, bool, error) {
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, false, err
	}
	fileOwner := storedFileOwnerPredicate(ctx, "ro", "$2")
	ownerArgs := []any{fileID, userID, userID}
	organizationWorkspace := false
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		organizationWorkspace = true
		if err := s.AuthorizeOrganizationInstance(ctx, userID, instanceID, false); err != nil {
			return nil, false, err
		}
		fileOwner = storedFileOwnerPredicate(ctx, "ro", "$2")
		ownerArgs[1] = scope.OwnerID
	}
	if inst.MemoryType != "rag" && inst.MemoryType != "wiki" {
		return nil, false, fmt.Errorf("attaching stored files requires a RAG or Wiki instance")
	}
	var alreadyRag, alreadyWiki *uuid.UUID
	err = s.pool.QueryRow(ctx, `
		SELECT rag_source_id, wiki_source_id
		FROM memory_file_attachments
		WHERE user_id = $1 AND file_id = $2 AND instance_id = $3`,
		userID, fileID, instanceID).Scan(&alreadyRag, &alreadyWiki)
	if err == nil {
		if organizationWorkspace {
			var belongs bool
			if err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM memory_stored_files f JOIN resource_ownership ro ON ro.resource_type='stored_file' AND ro.resource_id=f.id WHERE f.id=$1 AND f.user_id=$2 AND ro.owner_type='organization' AND ro.owner_organization_id=$3 AND f.object_key LIKE 'memory-uploads/organizations/' || $3::uuid::text || '/%')`, fileID, userID, workspaceOwnerID(ctx, userID)).Scan(&belongs); err != nil {
				return nil, false, err
			}
			if !belongs {
				return nil, false, ErrNotFound
			}
		}
		var src uuid.UUID
		if alreadyRag != nil {
			src = *alreadyRag
		}
		if alreadyWiki != nil {
			src = *alreadyWiki
		}
		return &FileIngestResult{SourceID: src, ChunksAdded: 0, TokensConsumed: 0}, true, nil
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return nil, false, err
	}

	var objectKey, filename, mimeType string
	fileWorkspaceKeyFilter := ""
	if organizationWorkspace {
		fileWorkspaceKeyFilter = ` AND f.object_key LIKE 'memory-uploads/organizations/' || $2::uuid::text || '/%'`
	}
	err = s.pool.QueryRow(ctx, `
		SELECT f.object_key, f.filename, f.mime_type
		FROM memory_stored_files f
		JOIN resource_ownership ro ON ro.resource_type = 'stored_file' AND ro.resource_id = f.id
		WHERE f.id = $1 AND f.user_id = $3 AND f.user_id=ro.service_owner_id AND `+fileOwner+fileWorkspaceKeyFilter,
		ownerArgs...).Scan(&objectKey, &filename, &mimeType)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, ErrNotFound
	}
	if err != nil {
		return nil, false, err
	}
	if organizationWorkspace {
		var belongs bool
		if err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM memory_stored_files f JOIN resource_ownership ro ON ro.resource_type='stored_file' AND ro.resource_id=f.id WHERE f.id=$1 AND f.user_id=$2 AND ro.owner_type='organization' AND ro.owner_organization_id=$3 AND f.object_key LIKE 'memory-uploads/organizations/' || $3::uuid::text || '/%')`, fileID, userID, workspaceOwnerID(ctx, userID)).Scan(&belongs); err != nil {
			return nil, false, err
		}
		if !belongs {
			return nil, false, ErrNotFound
		}
	}

	if inst.MemoryType == "rag" {
		var existingRagSource uuid.UUID
		err = s.pool.QueryRow(ctx, `
			SELECT a.rag_source_id
			FROM memory_file_attachments a
			INNER JOIN memory_instances m ON m.id = a.instance_id AND m.user_id = $1
			JOIN resource_ownership io ON io.resource_type = 'memory_instance' AND io.resource_id = m.id AND io.service_owner_id=m.user_id
			JOIN memory_stored_files af ON af.id=a.file_id AND af.user_id=m.user_id
			JOIN resource_ownership afo ON afo.resource_type='stored_file' AND afo.resource_id=af.id
		WHERE a.file_id = $2 AND `+storedInstanceOwnerPredicate(ctx, "io", "$4")+` AND `+storedFileOwnerPredicate(ctx, "afo", "$4")+`
			  AND a.rag_source_id IS NOT NULL
			  AND a.instance_id <> $3
			ORDER BY a.created_at ASC
		LIMIT 1`,
			userID, fileID, instanceID, workspaceOwnerID(ctx, userID)).Scan(&existingRagSource)
		if err == nil && existingRagSource != uuid.Nil {
			cloned, cerr := s.cloneRAGSourceAcrossInstances(ctx, instanceID, existingRagSource)
			if cerr != nil {
				return nil, false, cerr
			}
			s.linkStoredFileToInstance(ctx, userID, fileID, instanceID, cloned, nil)
			return &FileIngestResult{
				SourceID:       *cloned,
				ChunksAdded:    0,
				TokensConsumed: 0,
				EmbeddingModel: "",
			}, true, nil
		}
		if err != nil && !errors.Is(err, pgx.ErrNoRows) {
			return nil, false, err
		}
	}

	k := strings.TrimSpace(objectKey)
	res, err := s.IngestFileComplete(ctx, userID, instanceID, k, strings.TrimSpace(filename), strings.TrimSpace(mimeType), userScope)
	if err != nil {
		return nil, false, err
	}
	var ragID *uuid.UUID
	var wikiID *uuid.UUID
	if res.SourceID != uuid.Nil {
		if inst.MemoryType == "rag" {
			ragID = &res.SourceID
		} else if inst.MemoryType == "wiki" {
			wikiID = &res.SourceID
		}
	}
	s.linkStoredFileToInstance(ctx, userID, fileID, instanceID, ragID, wikiID)
	return res, false, nil
}

// FormatStoredFileKind returns a short format label for UI (vendor-neutral).
func FormatStoredFileKind(mime, filename string) string {
	m := strings.ToLower(strings.TrimSpace(mime))
	base := strings.ToLower(filepath.Base(strings.TrimSpace(filename)))
	switch {
	case strings.HasPrefix(m, "image/"):
		if i := strings.Index(m, "/"); i >= 0 && i+1 < len(m) {
			return m[i+1:]
		}
		return "image"
	case strings.HasPrefix(m, "audio/"):
		if i := strings.Index(m, "/"); i >= 0 && i+1 < len(m) {
			return m[i+1:]
		}
		return "audio"
	case strings.HasPrefix(m, "video/"):
		if i := strings.Index(m, "/"); i >= 0 && i+1 < len(m) {
			return m[i+1:]
		}
		return "video"
	case strings.Contains(m, "pdf"):
		return "pdf"
	case strings.Contains(m, "word") || strings.HasSuffix(base, ".docx") || strings.HasSuffix(base, ".doc"):
		return "docx"
	case strings.HasSuffix(base, ".xlsx") || strings.HasSuffix(base, ".xls"):
		return "xlsx"
	case strings.HasSuffix(base, ".pptx") || strings.HasSuffix(base, ".ppt"):
		return "pptx"
	case strings.HasSuffix(base, ".md") || strings.HasSuffix(base, ".markdown"):
		return "md"
	case strings.HasSuffix(base, ".txt"):
		return "txt"
	case strings.HasSuffix(base, ".csv"):
		return "csv"
	case m != "" && m != "application/octet-stream":
		if i := strings.Index(m, "/"); i > 0 {
			return m[:i]
		}
		return m
	default:
		if ext := strings.TrimPrefix(filepath.Ext(base), "."); ext != "" {
			return ext
		}
		return "file"
	}
}

func nullStringVal(n sql.NullString) *string {
	if !n.Valid {
		return nil
	}
	v := n.String
	return &v
}
