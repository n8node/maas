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
	InstanceCount        int                    `json:"instance_count"`
	ObjectStorageEnabled bool                   `json:"object_storage_enabled"`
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

// StoredFilesOverview returns aggregates for the Files UI (charts + sidebar count).
func (s *Service) StoredFilesOverview(ctx context.Context, userID uuid.UUID) (StoredFilesOverview, error) {
	var out StoredFilesOverview
	out.ObjectStorageEnabled = s.obj != nil && s.obj.IsActive(ctx)

	err := s.pool.QueryRow(ctx, `
		SELECT
		  COUNT(*)::int,
		  COALESCE(SUM(f.byte_size), 0)::bigint,
		  COALESCE((SELECT COUNT(DISTINCT a.instance_id)::int
		            FROM memory_file_attachments a
		            WHERE a.user_id = $1), 0)::int
		FROM memory_stored_files f
		WHERE f.user_id = $1`,
		userID).Scan(&out.TotalFiles, &out.TotalBytes, &out.InstanceCount)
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
		WHERE f.user_id = $1
		GROUP BY 1
		ORDER BY SUM(f.byte_size) DESC`, userID)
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
		INNER JOIN memory_instances m ON m.id = a.instance_id AND m.user_id = $1
		INNER JOIN memory_stored_files f ON f.id = a.file_id
		GROUP BY m.id, m.name, m.memory_type
		ORDER BY SUM(f.byte_size) DESC
		LIMIT 20`, userID)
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

	base := `
		FROM memory_stored_files f
		LEFT JOIN LATERAL (
			SELECT
				a.instance_id,
				m.name AS instance_name,
				m.memory_type,
				a.rag_source_id,
				a.wiki_source_id,
				rs.tokens_total
			FROM memory_file_attachments a
			INNER JOIN memory_instances m ON m.id = a.instance_id AND m.user_id = $1
			LEFT JOIN rag_sources rs ON rs.id = a.rag_source_id AND rs.instance_id = a.instance_id
			WHERE a.file_id = f.id
			ORDER BY a.created_at ASC
			LIMIT 1
		) att ON TRUE
		LEFT JOIN LATERAL (
			SELECT COUNT(*)::int AS attached_count
			FROM memory_file_attachments a
			INNER JOIN memory_instances m ON m.id = a.instance_id AND m.user_id = $1
			WHERE a.file_id = f.id
		) ac ON TRUE
		WHERE f.user_id = $1`
	args := []any{userID}
	argN := 2
	if instanceID != nil {
		base += fmt.Sprintf(` AND EXISTS (
			SELECT 1
			FROM memory_file_attachments a
			INNER JOIN memory_instances m ON m.id = a.instance_id AND m.user_id = $1
			WHERE a.file_id = f.id AND a.instance_id = $%d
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
		SELECT f.id, att.instance_id, COALESCE(att.instance_name, ''), COALESCE(att.memory_type, ''), f.filename, f.mime_type, f.byte_size::bigint,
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
		if err := rows.Scan(&r.ID, &instID, &r.InstanceName, &r.MemoryType, &r.Filename, &r.MimeType,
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
	attRows, err := s.pool.Query(ctx, `
		SELECT a.file_id, a.instance_id, m.name, m.memory_type, a.rag_source_id, a.wiki_source_id
		FROM memory_file_attachments a
		INNER JOIN memory_instances m ON m.id = a.instance_id AND m.user_id = $1
		WHERE a.file_id = ANY($2::uuid[])
		ORDER BY a.created_at ASC`, userID, fileIDs)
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

// DeleteStoredFile removes the canonical record: for RAG/Wiki also deletes derived source data; otherwise only DB + object.
func (s *Service) DeleteStoredFile(ctx context.Context, userID, fileID uuid.UUID) error {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return err
	}
	var objectKey string
	err := s.pool.QueryRow(ctx, `
		SELECT f.object_key
		FROM memory_stored_files f
		WHERE f.user_id = $1 AND f.id = $2`,
		userID, fileID).Scan(&objectKey)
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
	rows, err := s.pool.Query(ctx, `
		SELECT a.instance_id, a.rag_source_id, a.wiki_source_id
		FROM memory_file_attachments a
		INNER JOIN memory_instances m ON m.id = a.instance_id AND m.user_id = $1
		WHERE a.file_id = $2`, userID, fileID)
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
			_, _ = tx.Exec(ctx, `DELETE FROM rag_sources WHERE id = $1 AND instance_id = $2`, *a.RagID, a.InstanceID)
		}
		if a.WikiID != nil && *a.WikiID != uuid.Nil {
			_, _ = tx.Exec(ctx, `DELETE FROM wiki_sources WHERE id = $1 AND instance_id = $2`, *a.WikiID, a.InstanceID)
		}
	}
	if _, err := tx.Exec(ctx, `DELETE FROM memory_file_attachments WHERE user_id = $1 AND file_id = $2`, userID, fileID); err != nil {
		return err
	}
	ct, err := tx.Exec(ctx, `DELETE FROM memory_stored_files WHERE user_id = $1 AND id = $2`, userID, fileID)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return ErrNotFound
	}
	if err := tx.Commit(ctx); err != nil {
		return err
	}
	if s.obj != nil && strings.TrimSpace(objectKey) != "" && objectstore.ObjectKeyBelongsToUser(userID, objectKey) {
		_ = s.obj.DeleteKeys(ctx, []string{strings.TrimSpace(objectKey)})
	}
	return nil
}

// PresignStoredFileDownload returns a short-lived GET URL for the original bytes.
func (s *Service) PresignStoredFileDownload(ctx context.Context, userID, fileID uuid.UUID) (string, error) {
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return "", ErrObjectStorageUnavailable
	}
	var key string
	err := s.pool.QueryRow(ctx, `
		SELECT f.object_key
		FROM memory_stored_files f
		WHERE f.user_id = $1 AND f.id = $2`,
		userID, fileID).Scan(&key)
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
	if !objectstore.ObjectKeyBelongsToUser(userID, key) {
		return "", ErrNotFound
	}
	return s.obj.PresignGet(ctx, key, 15*time.Minute)
}

// LibraryUploadPresign issues presigned URL for file-library uploads (without immediate instance attachment).
func (s *Service) LibraryUploadPresign(ctx context.Context, userID uuid.UUID, filename, contentType string, declaredSize int64) (objectKey, signedURL string, signedHeaders map[string]string, err error) {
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
	ct := strings.TrimSpace(contentType)
	if ct == "" {
		ct = "application/octet-stream"
	}
	u, h, err := s.obj.PresignPut(ctx, key, ct, 15*time.Minute)
	if err != nil {
		return "", "", nil, err
	}
	return key, u, h, nil
}

// LibraryUploadComplete registers uploaded bytes in file library.
func (s *Service) LibraryUploadComplete(ctx context.Context, userID uuid.UUID, objectKey, filename, mime string) (uuid.UUID, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return uuid.Nil, err
	}
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return uuid.Nil, ErrObjectStorageUnavailable
	}
	if !objectstore.ObjectKeyBelongsToUser(userID, objectKey) {
		return uuid.Nil, fmt.Errorf("invalid object key")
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
	var fileID uuid.UUID
	err = s.pool.QueryRow(ctx, `
		INSERT INTO memory_stored_files (user_id, instance_id, object_key, filename, mime_type, byte_size)
		VALUES ($1, NULL, $2, $3, $4, $5)
		ON CONFLICT (object_key) DO UPDATE
		  SET filename = EXCLUDED.filename,
		      mime_type = EXCLUDED.mime_type,
		      byte_size = EXCLUDED.byte_size,
		      user_id = EXCLUDED.user_id
		RETURNING id`,
		userID, strings.TrimSpace(objectKey), name, useMime, sz).Scan(&fileID)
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
	var organizationRole string
	err := s.pool.QueryRow(ctx, `
		SELECT om.role
		FROM resource_ownership ro
		JOIN organizations o ON o.id = ro.owner_organization_id AND o.status = 'active'
		JOIN organization_members om ON om.organization_id = ro.owner_organization_id AND om.user_id = $2
		WHERE ro.resource_type = $1 AND ro.resource_id = $3 AND ro.owner_type = 'organization'`,
		resource.MemoryInstanceType, userID, instanceID).Scan(&organizationRole)
	if err == nil {
		if organizationRole != "owner" && organizationRole != "admin" {
			return nil, false, ErrOrganizationPermissionDenied
		}
		return nil, false, ErrOrganizationBillingUnavailable
	}
	if !errors.Is(err, pgx.ErrNoRows) {
		return nil, false, err
	}
	var alreadyRag, alreadyWiki *uuid.UUID
	err = s.pool.QueryRow(ctx, `
		SELECT rag_source_id, wiki_source_id
		FROM memory_file_attachments
		WHERE user_id = $1 AND file_id = $2 AND instance_id = $3`,
		userID, fileID, instanceID).Scan(&alreadyRag, &alreadyWiki)
	if err == nil {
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
	err = s.pool.QueryRow(ctx, `
		SELECT object_key, filename, mime_type
		FROM memory_stored_files
		WHERE id = $1 AND user_id = $2`, fileID, userID).Scan(&objectKey, &filename, &mimeType)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, ErrNotFound
	}
	if err != nil {
		return nil, false, err
	}

	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, false, err
	}
	if inst.MemoryType == "rag" {
		var existingRagSource uuid.UUID
		err = s.pool.QueryRow(ctx, `
			SELECT a.rag_source_id
			FROM memory_file_attachments a
			INNER JOIN memory_instances m ON m.id = a.instance_id AND m.user_id = $1
			WHERE a.file_id = $2
			  AND a.rag_source_id IS NOT NULL
			  AND a.instance_id <> $3
			ORDER BY a.created_at ASC
			LIMIT 1`,
			userID, fileID, instanceID).Scan(&existingRagSource)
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
