package memory

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/models"
	"github.com/n8node/maas/backend/internal/objectstore"
)

const embedBatchSize = 32

type FileIngestResult struct {
	SourceID           uuid.UUID
	ChunksAdded        int
	TokensConsumed     int64
	EmbeddingModel     string
	WikiConceptsAdded  int
	WikiExtractionNote string
	SyncAction         string // created, updated, skipped (RAG only)
	ExtractTokens      int64  // document/audio extraction LLM usage
}

type FileIngestInput struct {
	Filename          string
	MimeType          string
	Body              []byte
	UserScope         *string
	ExistingObjectKey *string // optional: object already in bucket (browser-direct upload)
	IngestTaskID      *uuid.UUID
}

func (s *Service) upsertStoredFileOriginal(ctx context.Context, tx pgx.Tx, userID, instanceID uuid.UUID, filename, mime string, body []byte, existingKey *string) (uuid.UUID, error) {
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return uuid.Nil, ErrObjectStorageUnavailable
	}
	var key string
	if existingKey != nil && strings.TrimSpace(*existingKey) != "" {
		key = strings.TrimSpace(*existingKey)
		if !objectstore.ObjectKeyBelongsToUser(userID, key) {
			return uuid.Nil, fmt.Errorf("object key is not owned by user")
		}
	} else {
		key = objectstore.BuildObjectKey(userID, instanceID, filename)
		if err := s.obj.Put(ctx, key, mime, body); err != nil {
			return uuid.Nil, err
		}
	}

	var fileID uuid.UUID
	err := tx.QueryRow(ctx, `
		INSERT INTO memory_stored_files (user_id, instance_id, object_key, filename, mime_type, byte_size)
		VALUES ($1, $2, $3, $4, $5, $6)
		ON CONFLICT (object_key) DO UPDATE
		  SET filename = EXCLUDED.filename,
		      mime_type = EXCLUDED.mime_type,
		      byte_size = EXCLUDED.byte_size,
		      user_id = EXCLUDED.user_id
		RETURNING id`,
		userID, instanceID, key, filepath.Base(filename), mime, len(body)).Scan(&fileID)
	if err != nil {
		return uuid.Nil, err
	}
	return fileID, nil
}

func (s *Service) linkStoredFileToInstanceTx(ctx context.Context, tx pgx.Tx, userID, fileID, instanceID uuid.UUID, ragID, wikiID *uuid.UUID) error {
	_, err := tx.Exec(ctx, `
		INSERT INTO memory_file_attachments (user_id, file_id, instance_id, rag_source_id, wiki_source_id)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (file_id, instance_id) DO UPDATE
		  SET rag_source_id = EXCLUDED.rag_source_id,
		      wiki_source_id = EXCLUDED.wiki_source_id`,
		userID, fileID, instanceID, ragID, wikiID)
	if err != nil {
		return err
	}
	_, err = tx.Exec(ctx, `
		UPDATE memory_stored_files
		SET instance_id = COALESCE(instance_id, $2),
		    rag_source_id = COALESCE(rag_source_id, $3),
		    wiki_source_id = COALESCE(wiki_source_id, $4)
		WHERE id = $1`,
		fileID, instanceID, ragID, wikiID)
	return err
}

func (s *Service) linkStoredFileToInstance(ctx context.Context, userID, fileID, instanceID uuid.UUID, ragID, wikiID *uuid.UUID) {
	_, err := s.pool.Exec(ctx, `
		INSERT INTO memory_file_attachments (user_id, file_id, instance_id, rag_source_id, wiki_source_id)
		VALUES ($1, $2, $3, $4, $5)
		ON CONFLICT (file_id, instance_id) DO UPDATE
		  SET rag_source_id = EXCLUDED.rag_source_id,
		      wiki_source_id = EXCLUDED.wiki_source_id`,
		userID, fileID, instanceID, ragID, wikiID)
	if err != nil {
		slog.Error("memory: memory_file_attachments upsert failed", "err", err)
		return
	}
	_, _ = s.pool.Exec(ctx, `
		UPDATE memory_stored_files
		SET instance_id = COALESCE(instance_id, $2),
		    rag_source_id = COALESCE(rag_source_id, $3),
		    wiki_source_id = COALESCE(wiki_source_id, $4)
		WHERE id = $1`, fileID, instanceID, ragID, wikiID)
}

func (s *Service) recordMemoryOriginal(ctx context.Context, userID, instanceID uuid.UUID, filename, mime string, body []byte, existingKey *string, ragID, wikiID *uuid.UUID) error {
	key := ""
	if existingKey != nil {
		key = strings.TrimSpace(*existingKey)
	}
	return s.bill.WithStorageCapacity(ctx, userID, key, int64(len(body)), func(tx pgx.Tx) error {
		fileID, err := s.upsertStoredFileOriginal(ctx, tx, userID, instanceID, filename, mime, body, existingKey)
		if err != nil {
			return err
		}
		return s.linkStoredFileToInstanceTx(ctx, tx, userID, fileID, instanceID, ragID, wikiID)
	})
}

func (s *Service) IngestFile(ctx context.Context, userID, instanceID uuid.UUID, in FileIngestInput) (*FileIngestResult, error) {
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	name := filepath.Base(strings.TrimSpace(in.Filename))
	if name == "" || name == "." {
		return nil, fmt.Errorf("filename required")
	}
	if len(in.Body) == 0 {
		return nil, ErrEmptyContent
	}
	const maxFile = 32 << 20
	if len(in.Body) > maxFile {
		return nil, fmt.Errorf("file too large (max 32 MB)")
	}
	objectKey := ""
	if in.ExistingObjectKey != nil {
		objectKey = strings.TrimSpace(*in.ExistingObjectKey)
	}
	if err := s.bill.EnsureStorageAvailable(ctx, userID, int64(len(in.Body)), objectKey); err != nil {
		return nil, err
	}

	extractRes, err := s.extractTextFromFile(ctx, userID, &instanceID, inst.MemoryType, name, in.Body)
	if err != nil {
		return nil, err
	}
	text := strings.TrimSpace(extractRes.Text)
	if text == "" {
		return nil, fmt.Errorf("no extractable text from file")
	}
	s.updateIngestTaskProgress(ctx, in.IngestTaskID, "extract", 0.06)
	extractTokens := extractRes.TokensConsumed

	mimeType := strings.TrimSpace(in.MimeType)
	if mimeType == "" {
		mimeType = "application/octet-stream"
	}

	switch inst.MemoryType {
	case "wiki":
		s.updateIngestTaskProgress(ctx, in.IngestTaskID, "ingest", 0.12)
		res, err := s.Ingest(ctx, userID, instanceID, IngestInput{
			Text:        text,
			SourceTitle: name,
			UserScope:   in.UserScope,
		})
		if err != nil {
			return nil, err
		}
		out := &FileIngestResult{
			SourceID:           res.SourceID,
			ChunksAdded:        res.ChunksAdded,
			TokensConsumed:     res.TokensConsumed + extractTokens,
			ExtractTokens:      extractTokens,
			EmbeddingModel:     "",
			WikiConceptsAdded:  res.WikiConceptsAdded,
			WikiExtractionNote: res.WikiExtractionNote,
		}
		wsid := res.SourceID
		if err := s.recordMemoryOriginal(ctx, userID, instanceID, name, mimeType, in.Body, in.ExistingObjectKey, nil, &wsid); err != nil {
			slog.Error("memory: memory_stored_files upsert failed", "err", err)
		}
		return out, nil
	case "rag":
		s.updateIngestTaskProgress(ctx, in.IngestTaskID, "chunk", 0.08)
		ragRes, err := s.ingestRAGDocument(ctx, userID, inst, RAGDocumentIngestInput{
			Text:         text,
			Filename:     name,
			MimeType:     mimeType,
			UserScope:    in.UserScope,
			ByteSize:     len(in.Body),
			IngestTaskID: in.IngestTaskID,
		})
		if err != nil {
			return nil, err
		}
		fr := &FileIngestResult{
			SourceID:       ragRes.SourceID,
			ChunksAdded:    ragRes.ChunksAdded,
			TokensConsumed: ragRes.TokensConsumed + extractTokens,
			ExtractTokens:  extractTokens,
			EmbeddingModel: ragRes.EmbeddingModel,
			SyncAction:     ragRes.Action,
		}
		if ragRes.Action != RAGIngestActionSkipped {
			if err := s.recordMemoryOriginal(ctx, userID, instanceID, name, mimeType, in.Body, in.ExistingObjectKey, &ragRes.SourceID, nil); err != nil {
				slog.Error("memory: memory_stored_files upsert failed", "err", err)
			}
		}
		return fr, nil
	case "graph":
		s.updateIngestTaskProgress(ctx, in.IngestTaskID, "ingest", 0.15)
		label := strings.TrimSuffix(name, filepath.Ext(name))
		if strings.TrimSpace(label) == "" {
			label = "upload"
		}
		res, err := s.Ingest(ctx, userID, instanceID, IngestInput{
			Text:        text,
			SourceLabel: label,
			UserScope:   in.UserScope,
		})
		if err != nil {
			return nil, err
		}
		out := &FileIngestResult{
			TokensConsumed: res.TokensConsumed + extractTokens,
			ExtractTokens:  extractTokens,
		}
		if err := s.recordMemoryOriginal(ctx, userID, instanceID, name, mimeType, in.Body, in.ExistingObjectKey, nil, nil); err != nil {
			slog.Error("memory: memory_stored_files upsert failed", "err", err)
		}
		return out, nil
	case "episodic":
		s.updateIngestTaskProgress(ctx, in.IngestTaskID, "ingest", 0.15)
		res, err := s.Ingest(ctx, userID, instanceID, IngestInput{
			Text:        text,
			SourceLabel: name,
			UserScope:   in.UserScope,
		})
		if err != nil {
			return nil, err
		}
		out := &FileIngestResult{
			TokensConsumed: res.TokensConsumed + extractTokens,
			ExtractTokens:  extractTokens,
		}
		if err := s.recordMemoryOriginal(ctx, userID, instanceID, name, mimeType, in.Body, in.ExistingObjectKey, nil, nil); err != nil {
			slog.Error("memory: memory_stored_files upsert failed", "err", err)
		}
		return out, nil
	case "reflective":
		s.updateIngestTaskProgress(ctx, in.IngestTaskID, "ingest", 0.15)
		if reflectiveConsentRequired(inst) {
			return nil, fmt.Errorf("reflective instance requires consent on text ingest; use POST /ingest with consent, or disable consent in settings")
		}
		consentTrue := true
		state := "neutral"
		res, err := s.Ingest(ctx, userID, instanceID, IngestInput{
			Text:          text,
			SourceLabel:   name,
			UserScope:     in.UserScope,
			Consent:       &consentTrue,
			ReactionState: &state,
		})
		if err != nil {
			return nil, err
		}
		out := &FileIngestResult{
			TokensConsumed: res.TokensConsumed + extractTokens,
			ExtractTokens:  extractTokens,
		}
		if err := s.recordMemoryOriginal(ctx, userID, instanceID, name, mimeType, in.Body, in.ExistingObjectKey, nil, nil); err != nil {
			slog.Error("memory: memory_stored_files upsert failed", "err", err)
		}
		return out, nil
	case "working":
		s.updateIngestTaskProgress(ctx, in.IngestTaskID, "ingest", 0.15)
		payload, err := json.Marshal(map[string]string{
			"source": name,
			"text":   text,
		})
		if err != nil {
			return nil, err
		}
		key := workingWizardFileKey(name)
		if err := s.WorkingPutKey(ctx, userID, instanceID, "__persistent__", key, WorkingPutInput{
			Value:       payload,
			ScopeUserID: in.UserScope,
		}); err != nil {
			return nil, err
		}
		out := &FileIngestResult{
			TokensConsumed: estimateTokens(text) + extractTokens,
			ExtractTokens:  extractTokens,
		}
		if err := s.recordMemoryOriginal(ctx, userID, instanceID, name, mimeType, in.Body, in.ExistingObjectKey, nil, nil); err != nil {
			slog.Error("memory: memory_stored_files upsert failed", "err", err)
		}
		return out, nil
	default:
		return nil, fmt.Errorf("file ingest is not available for this memory type")
	}
}

// workingWizardFileKey builds a safe key for file drops on working memory (wizard seed).
func workingWizardFileKey(filename string) string {
	base := strings.TrimSuffix(filepath.Base(strings.TrimSpace(filename)), filepath.Ext(filename))
	var b strings.Builder
	for _, r := range strings.ToLower(base) {
		switch {
		case r >= 'a' && r <= 'z', r >= '0' && r <= '9':
			b.WriteRune(r)
		case r == ' ', r == '-', r == '.':
			b.WriteRune('_')
		}
	}
	s := strings.Trim(b.String(), "_")
	if s == "" {
		s = "upload"
	}
	const max = 40
	if len(s) > max {
		s = s[:max]
	}
	return "wizard_file_" + s
}

func (s *Service) ListSources(ctx context.Context, userID, instanceID uuid.UUID) ([]models.RAGSource, error) {
	_, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `
		SELECT s.id, s.instance_id, s.filename, s.byte_size, s.mime_type, s.embedding_model,
		       s.tokens_total, s.chunk_count, s.created_at,
		       s.content_hash, s.external_key, s.sync_status, s.indexed_at, s.content_updated_at
		FROM rag_sources s
		INNER JOIN memory_instances m ON m.id = s.instance_id AND m.user_id = $2
		WHERE s.instance_id = $1
		ORDER BY s.created_at DESC`, instanceID, userID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	var out []models.RAGSource
	for rows.Next() {
		var r models.RAGSource
		var contentHash, externalKey sql.NullString
		var indexedAt, contentUpdatedAt sql.NullTime
		if err := rows.Scan(
			&r.ID, &r.InstanceID, &r.Filename, &r.ByteSize, &r.MimeType, &r.EmbeddingModel,
			&r.TokensTotal, &r.ChunkCount, &r.CreatedAt,
			&contentHash, &externalKey, &r.SyncStatus, &indexedAt, &contentUpdatedAt,
		); err != nil {
			return nil, err
		}
		r.ContentHash = nullStringPtr(contentHash)
		r.ExternalKey = nullStringPtr(externalKey)
		if indexedAt.Valid {
			t := indexedAt.Time
			r.IndexedAt = &t
		}
		if contentUpdatedAt.Valid {
			t := contentUpdatedAt.Time
			r.ContentUpdatedAt = &t
		}
		if strings.TrimSpace(r.SyncStatus) == "" {
			r.SyncStatus = RAGSyncStatusIndexed
		}
		out = append(out, r)
	}
	return out, rows.Err()
}

// DeleteSource removes a file-backed RAG source and all its chunks (including embedding vectors) via ON DELETE CASCADE.
func (s *Service) DeleteSource(ctx context.Context, userID, instanceID, sourceID uuid.UUID) error {
	if err := requireOrganizationManagement(ctx); err != nil {
		return err
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return err
	}
	if inst.MemoryType != "rag" {
		return ErrInvalidType
	}
	var sourceExists bool
	if err := s.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM rag_sources s
			INNER JOIN memory_instances m ON m.id = s.instance_id AND m.user_id = $3
			WHERE s.id = $1 AND s.instance_id = $2
		)`, sourceID, instanceID, userID).Scan(&sourceExists); err != nil {
		return err
	}
	if !sourceExists {
		return ErrNotFound
	}

	var filename, contentHash, externalKey sql.NullString
	_ = s.pool.QueryRow(ctx, `
		SELECT filename, content_hash, external_key
		FROM rag_sources s
		INNER JOIN memory_instances m ON m.id = s.instance_id AND m.user_id = $3
		WHERE s.id = $1 AND s.instance_id = $2`,
		sourceID, instanceID, userID).Scan(&filename, &contentHash, &externalKey)

	_, _ = s.pool.Exec(ctx, `
		DELETE FROM memory_file_attachments a
		USING memory_stored_files f, memory_instances m
		WHERE a.file_id = f.id
		  AND a.instance_id = $1
		  AND a.rag_source_id = $2
		  AND m.id = a.instance_id
		  AND m.user_id = $3`,
		instanceID, sourceID, userID)
	_, _ = s.pool.Exec(ctx, `
		UPDATE memory_stored_files
		SET rag_source_id = NULL
		WHERE rag_source_id = $1`, sourceID)

	ct, err := s.pool.Exec(ctx, `
		DELETE FROM rag_sources s
		USING memory_instances m
		WHERE s.id = $1 AND s.instance_id = $2 AND m.id = s.instance_id AND m.user_id = $3`,
		sourceID, instanceID, userID)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return ErrNotFound
	}

	payload := map[string]any{"source_id": sourceID.String()}
	if filename.Valid {
		payload["filename"] = filename.String
	}
	if contentHash.Valid {
		payload["content_hash"] = contentHash.String
	}
	if externalKey.Valid {
		payload["external_key"] = externalKey.String
	}
	instPtr := instanceID
	s.publishEvent(ctx, EventPublishInput{
		UserID:     userID,
		Event:      "memory.document.deleted",
		Payload:    payload,
		InstanceID: &instPtr,
	})
	return nil
}

type ChunkRow struct {
	ID            uuid.UUID
	Content       string
	TokenEstimate int
	Embedding     []float32
	CreatedAt     time.Time
	Ordinal       int
}

func (s *Service) ListChunksBySource(ctx context.Context, userID, instanceID, sourceID uuid.UUID, limit, offset int) ([]ChunkRow, int, error) {
	if _, err := s.Get(ctx, userID, instanceID); err != nil {
		return nil, 0, err
	}
	var sourceExists bool
	if err := s.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM rag_sources s
			INNER JOIN memory_instances m ON m.id = s.instance_id AND m.user_id = $3
			WHERE s.id = $1 AND s.instance_id = $2
		)`, sourceID, instanceID, userID).Scan(&sourceExists); err != nil {
		return nil, 0, err
	}
	if !sourceExists {
		return nil, 0, ErrNotFound
	}
	if limit < 1 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	if offset < 0 {
		offset = 0
	}

	var n int
	err := s.pool.QueryRow(ctx, `
		SELECT COUNT(*) FROM rag_chunks c
		INNER JOIN memory_instances m ON m.id = c.instance_id AND m.user_id = $3
		WHERE c.instance_id = $1 AND c.source_id = $2`,
		instanceID, sourceID, userID).Scan(&n)
	if err != nil {
		return nil, 0, err
	}

	rows, err := s.pool.Query(ctx, `
		WITH numbered AS (
			SELECT c.id, c.content, c.token_estimate, c.embedding::text AS emb, c.created_at,
				ROW_NUMBER() OVER (ORDER BY c.created_at ASC, c.id ASC) AS ord
			FROM rag_chunks c
			INNER JOIN memory_instances m ON m.id = c.instance_id AND m.user_id = $3
			WHERE c.instance_id = $1 AND c.source_id = $2
		)
		SELECT id, content, token_estimate, emb, created_at, ord
		FROM numbered
		ORDER BY ord
		LIMIT $4 OFFSET $5`, instanceID, sourceID, userID, limit, offset)
	if err != nil {
		return nil, 0, err
	}
	defer rows.Close()
	var list []ChunkRow
	for rows.Next() {
		var r ChunkRow
		var emb sql.NullString
		if err := rows.Scan(&r.ID, &r.Content, &r.TokenEstimate, &emb, &r.CreatedAt, &r.Ordinal); err != nil {
			return nil, 0, err
		}
		if emb.Valid && emb.String != "" {
			r.Embedding = parseVectorText(emb.String)
		}
		list = append(list, r)
	}
	return list, n, rows.Err()
}

func (s *Service) DeleteChunk(ctx context.Context, userID, instanceID, chunkID uuid.UUID) error {
	if err := requireOrganizationManagement(ctx); err != nil {
		return err
	}
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)

	var srcID *uuid.UUID
	var te int
	err = tx.QueryRow(ctx, `
		SELECT c.source_id, c.token_estimate FROM rag_chunks c
		INNER JOIN memory_instances m ON m.id = c.instance_id AND m.user_id = $3
		WHERE c.id = $1 AND c.instance_id = $2`,
		chunkID, instanceID, userID).Scan(&srcID, &te)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}

	ct, err := tx.Exec(ctx, `DELETE FROM rag_chunks WHERE id = $1 AND instance_id = $2`, chunkID, instanceID)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		return ErrNotFound
	}

	if srcID != nil && *srcID != uuid.Nil {
		_, err = tx.Exec(ctx, `
			UPDATE rag_sources SET chunk_count = GREATEST(chunk_count - 1, 0), tokens_total = GREATEST(tokens_total - $2::bigint, 0)
			WHERE id = $1`, *srcID, te)
		if err != nil {
			return err
		}
	}

	return tx.Commit(ctx)
}

// IngestFilePresign issues a temporary PUT URL for browser-direct uploads when object storage is enabled.
func (s *Service) IngestFilePresign(ctx context.Context, userID, instanceID uuid.UUID, filename, contentType string, declaredSize int64) (objectKey, signedURL string, signedHeaders map[string]string, err error) {
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return "", "", nil, ErrObjectStorageUnavailable
	}
	if _, err := s.Get(ctx, userID, instanceID); err != nil {
		return "", "", nil, err
	}
	if declaredSize < 1 || declaredSize > int64(objectstore.MaxIngestFileBytes) {
		return "", "", nil, fmt.Errorf("invalid file size")
	}
	if err = s.bill.EnsureStorageAvailable(ctx, userID, declaredSize); err != nil {
		return "", "", nil, err
	}
	name := filepath.Base(strings.TrimSpace(filename))
	if name == "" || name == "." {
		return "", "", nil, fmt.Errorf("filename required")
	}
	key := objectstore.BuildObjectKey(userID, instanceID, name)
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

// IngestFileComplete finishes a presigned upload: loads the object from storage and runs the same ingest path as multipart uploads.
func (s *Service) IngestFileComplete(ctx context.Context, userID, instanceID uuid.UUID, objectKey, filename, mime string, userScope *string) (*FileIngestResult, error) {
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return nil, ErrObjectStorageUnavailable
	}
	if _, err := s.Get(ctx, userID, instanceID); err != nil {
		return nil, err
	}
	if !objectstore.ObjectKeyBelongsTo(userID, instanceID, objectKey) && !objectstore.ObjectKeyBelongsToUser(userID, objectKey) {
		return nil, fmt.Errorf("invalid object key")
	}
	sz, _, err := s.obj.HeadObject(ctx, objectKey)
	if err != nil {
		return nil, err
	}
	if sz <= 0 || sz > int64(objectstore.MaxIngestFileBytes) {
		return nil, fmt.Errorf("file too large or empty")
	}
	if err := s.bill.EnsureStorageAvailable(ctx, userID, sz, objectKey); err != nil {
		return nil, err
	}
	body, err := s.obj.GetObject(ctx, objectKey)
	if err != nil {
		return nil, err
	}
	k := objectKey
	return s.IngestFile(ctx, userID, instanceID, FileIngestInput{
		Filename:          filename,
		MimeType:          mime,
		Body:              body,
		UserScope:         userScope,
		ExistingObjectKey: &k,
	})
}

func (s *Service) instanceHasVectorChunks(ctx context.Context, instanceID uuid.UUID) (bool, error) {
	var ok bool
	err := s.pool.QueryRow(ctx, `
		SELECT EXISTS(
			SELECT 1 FROM rag_chunks WHERE instance_id = $1 AND embedding IS NOT NULL LIMIT 1
		)`, instanceID).Scan(&ok)
	return ok, err
}
