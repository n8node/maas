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
)

// StoredFile is a row from memory_stored_files with instance context.
type StoredFile struct {
	ID             uuid.UUID
	InstanceID     uuid.UUID
	InstanceName   string
	MemoryType     string
	Filename       string
	MimeType       string
	ByteSize       int64
	ObjectKey      string
	RagSourceID    *uuid.UUID
	WikiSourceID   *uuid.UUID
	RagTokensTotal *int64
	CreatedAt      time.Time
}

// StoredFilesOverview aggregates for dashboard charts and badges.
type StoredFilesOverview struct {
	TotalFiles           int                      `json:"total_files"`
	TotalBytes           int64                    `json:"total_bytes"`
	InstanceCount        int                      `json:"instance_count"`
	ObjectStorageEnabled bool                     `json:"object_storage_enabled"`
	ByType               []StoredFilesTypeSlice   `json:"by_type"`
	ByInstance           []StoredFilesInstSlice   `json:"by_instance"`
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
		SELECT COUNT(*)::int, COALESCE(SUM(f.byte_size), 0)::bigint, COUNT(DISTINCT f.instance_id)::int
		FROM memory_stored_files f
		INNER JOIN memory_instances m ON m.id = f.instance_id AND m.user_id = $1`,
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
		INNER JOIN memory_instances m ON m.id = f.instance_id AND m.user_id = $1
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
		FROM memory_stored_files f
		INNER JOIN memory_instances m ON m.id = f.instance_id AND m.user_id = $1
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
		INNER JOIN memory_instances m ON m.id = f.instance_id AND m.user_id = $1
		LEFT JOIN rag_sources rs ON rs.id = f.rag_source_id AND rs.instance_id = f.instance_id`
	args := []any{userID}
	argN := 2
	if instanceID != nil {
		base += fmt.Sprintf(" AND f.instance_id = $%d", argN)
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
		SELECT f.id, f.instance_id, m.name, m.memory_type, f.filename, f.mime_type, f.byte_size::bigint,
		       f.object_key, f.rag_source_id, f.wiki_source_id, rs.tokens_total, f.created_at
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
		if err := rows.Scan(&r.ID, &r.InstanceID, &r.InstanceName, &r.MemoryType, &r.Filename, &r.MimeType,
			&r.ByteSize, &r.ObjectKey, &r.RagSourceID, &r.WikiSourceID, &tok, &r.CreatedAt); err != nil {
			return nil, 0, err
		}
		if tok.Valid {
			v := tok.Int64
			r.RagTokensTotal = &v
		}
		list = append(list, r)
	}
	return list, total, rows.Err()
}

// DeleteStoredFile removes the canonical record: for RAG/Wiki also deletes derived source data; otherwise only DB + object.
func (s *Service) DeleteStoredFile(ctx context.Context, userID, fileID uuid.UUID) error {
	var inst uuid.UUID
	var objectKey string
	var ragID, wikiID *uuid.UUID
	err := s.pool.QueryRow(ctx, `
		SELECT f.instance_id, f.object_key, f.rag_source_id, f.wiki_source_id
		FROM memory_stored_files f
		INNER JOIN memory_instances m ON m.id = f.instance_id AND m.user_id = $1
		WHERE f.id = $2`,
		userID, fileID).Scan(&inst, &objectKey, &ragID, &wikiID)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	if ragID != nil && *ragID != uuid.Nil {
		return s.DeleteSource(ctx, userID, inst, *ragID)
	}
	if wikiID != nil && *wikiID != uuid.Nil {
		return s.DeleteWikiSource(ctx, userID, inst, *wikiID)
	}
	if s.obj != nil && strings.TrimSpace(objectKey) != "" {
		_ = s.obj.DeleteKeys(ctx, []string{strings.TrimSpace(objectKey)})
	}
	ct, err := s.pool.Exec(ctx, `
		DELETE FROM memory_stored_files f
		USING memory_instances m
		WHERE f.id = $1 AND m.id = f.instance_id AND m.user_id = $2`,
		fileID, userID)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return ErrNotFound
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
		INNER JOIN memory_instances m ON m.id = f.instance_id AND m.user_id = $1
		WHERE f.id = $2`,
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
	return s.obj.PresignGet(ctx, key, 15*time.Minute)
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
