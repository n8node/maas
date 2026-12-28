package memory

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/models"
	"github.com/n8node/maas/backend/internal/objectstore"
	"github.com/n8node/maas/backend/internal/resource"
)

const embedBatchSize = 32

var ErrInvalidUploadSize = errors.New("uploaded file size does not match the authorized size")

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
		if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization && !objectstore.ObjectKeyBelongsToOrganization(scope.OwnerID, key) {
			return uuid.Nil, fmt.Errorf("object key is not owned by organization workspace")
		}
		if !objectKeyAllowedForWorkspace(ctx, userID, instanceID, key) {
			return uuid.Nil, fmt.Errorf("object key is not owned by user")
		}
		if _, _, err := s.obj.HeadObject(ctx, key); err != nil {
			return uuid.Nil, err
		}
	} else {
		key = objectstore.BuildObjectKey(userID, instanceID, filename)
		if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
			key = objectstore.BuildOrganizationObjectKey(scope.OwnerID, filename)
		}
		if err := s.obj.Put(ctx, key, mime, body); err != nil {
			return uuid.Nil, err
		}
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
	err := tx.QueryRow(ctx, `
		INSERT INTO memory_stored_files (user_id, uploaded_by_user_id, instance_id, object_key, filename, mime_type, byte_size)
		VALUES ($1, $2, $3, $4, $5, $6, $7)
		ON CONFLICT (object_key) DO NOTHING
		RETURNING id`,
		userID, uploaderID, instanceID, key, filepath.Base(filename), mime, len(body)).Scan(&fileID)
	if errors.Is(err, pgx.ErrNoRows) {
		ownerID := userID
		if scoped && scope.OwnerType == resource.OwnerOrganization {
			ownerID = scope.OwnerID
		}
		err = tx.QueryRow(ctx, `
			SELECT f.id FROM memory_stored_files f
			JOIN resource_ownership ro ON ro.resource_type='stored_file' AND ro.resource_id=f.id
			WHERE f.object_key=$1 AND f.user_id=$2 AND f.user_id=ro.service_owner_id AND `+storedFileOwnerPredicate(ctx, "ro", "$3"), key, userID, ownerID).Scan(&fileID)
	}
	if err != nil {
		return uuid.Nil, err
	}
	_, err = tx.Exec(ctx, `
		INSERT INTO resource_ownership (resource_type, resource_id, owner_type, owner_user_id, owner_organization_id, service_owner_id, created_by, updated_by)
		VALUES ('stored_file', $1, $2, $3, $4, $5, $6, $6)
		ON CONFLICT (resource_type, resource_id) DO NOTHING`,
		fileID, ownerType, ownerUserID, ownerOrganizationID, userID, uploaderID)
	if err != nil {
		return uuid.Nil, err
	}
	ownerID := userID
	if scoped && scope.OwnerType == resource.OwnerOrganization {
		ownerID = scope.OwnerID
	}
	var belongs bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM resource_ownership ro WHERE ro.resource_type='stored_file' AND ro.resource_id=$1 AND `+storedFileOwnerPredicate(ctx, "ro", "$2")+`)`, fileID, ownerID).Scan(&belongs); err != nil {
		return uuid.Nil, err
	}
	if !belongs {
		return uuid.Nil, ErrNotFound
	}
	return fileID, nil
}

func objectKeyAllowedForWorkspace(ctx context.Context, userID, instanceID uuid.UUID, key string) bool {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		if objectstore.ObjectKeyBelongsToOrganization(scope.OwnerID, key) {
			return true
		}
		return false
	}
	return objectstore.ObjectKeyBelongsTo(userID, instanceID, key) || objectstore.ObjectKeyBelongsToUser(userID, key)
}

func workspaceUploadTicket(ctx context.Context, userID, instanceID uuid.UUID, purpose, objectKey, filename, contentType string, size int64) objectstore.UploadTicket {
	t := objectstore.UploadTicket{
		UserID: userID.String(), ActorID: userID.String(),
		OwnerType: string(resource.OwnerUser), OwnerID: userID.String(), ServiceOwner: userID.String(),
		ObjectKey: objectKey, Filename: filename, ContentType: contentType, ByteSize: size, Purpose: purpose,
	}
	if instanceID != uuid.Nil {
		t.InstanceID = instanceID.String()
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok {
		t.ActorID = scope.ActorID.String()
		t.OwnerType = string(scope.OwnerType)
		t.OwnerID = scope.OwnerID.String()
		t.ServiceOwner = scope.ServiceOwnerID.String()
	}
	return t
}

// UploadFileWithTicket streams a browser upload through the application server
// to object storage after validating its short-lived workspace-bound ticket.
func (s *Service) UploadFileWithTicket(ctx context.Context, userID uuid.UUID, rawTicket, purpose string, instanceID uuid.UUID, body io.Reader, contentLength int64) error {
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return ErrObjectStorageUnavailable
	}
	ticket, err := s.obj.ParseUploadTicket(rawTicket)
	if err != nil {
		return objectstore.ErrInvalidUploadTicket
	}
	scope := resource.Scope{OwnerType: resource.OwnerUser, OwnerID: userID, ActorID: userID, ServiceOwnerID: userID}
	if activeScope, ok := resource.ScopeFromContext(ctx); ok {
		scope = activeScope
	}
	if ticket.Purpose != purpose || ticket.UserID != userID.String() || ticket.OwnerType != string(scope.OwnerType) ||
		ticket.OwnerID != scope.OwnerID.String() || ticket.ActorID != scope.ActorID.String() || ticket.ServiceOwner != scope.ServiceOwnerID.String() ||
		ticket.InstanceID != instanceIDString(instanceID) || ticket.ByteSize < 1 || ticket.ByteSize > objectstore.MaxIngestFileBytes {
		return objectstore.ErrInvalidUploadTicket
	}
	if contentLength >= 0 && contentLength != ticket.ByteSize {
		return ErrInvalidUploadSize
	}
	if instanceID != uuid.Nil {
		if scope.OwnerType == resource.OwnerOrganization {
			if !objectstore.ObjectKeyBelongsToOrganization(scope.OwnerID, ticket.ObjectKey) {
				return objectstore.ErrInvalidUploadTicket
			}
		} else if !objectstore.ObjectKeyBelongsTo(userID, instanceID, ticket.ObjectKey) {
			return objectstore.ErrInvalidUploadTicket
		}
	} else if scope.OwnerType == resource.OwnerOrganization {
		if !objectstore.ObjectKeyBelongsToOrganization(scope.OwnerID, ticket.ObjectKey) {
			return objectstore.ErrInvalidUploadTicket
		}
	} else if !objectstore.ObjectKeyBelongsToUser(userID, ticket.ObjectKey) {
		return objectstore.ErrInvalidUploadTicket
	}
	if body == nil {
		return ErrInvalidUploadSize
	}
	limited := &io.LimitedReader{R: body, N: ticket.ByteSize}
	if err := s.obj.PutReader(ctx, ticket.ObjectKey, ticket.ContentType, ticket.ByteSize, limited); err != nil {
		return err
	}
	removeUploadedObject := func() {
		_ = s.obj.DeleteKeys(ctx, []string{ticket.ObjectKey})
	}
	if limited.N != 0 {
		removeUploadedObject()
		return ErrInvalidUploadSize
	}
	var extra [1]byte
	n, readErr := io.ReadFull(body, extra[:])
	if n > 0 {
		removeUploadedObject()
		return ErrInvalidUploadSize
	}
	if readErr != io.EOF {
		removeUploadedObject()
		return readErr
	}
	return nil
}

func instanceIDString(id uuid.UUID) string {
	if id == uuid.Nil {
		return ""
	}
	return id.String()
}

func (s *Service) linkStoredFileToInstanceTx(ctx context.Context, tx pgx.Tx, userID, fileID, instanceID uuid.UUID, ragID, wikiID *uuid.UUID) error {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		var belongs bool
		if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM memory_stored_files f JOIN resource_ownership ro ON ro.resource_type='stored_file' AND ro.resource_id=f.id WHERE f.id=$1 AND f.user_id=$2 AND f.user_id=ro.service_owner_id AND ro.owner_type='organization' AND ro.owner_organization_id=$3 AND f.object_key LIKE 'memory-uploads/organizations/' || $3::uuid::text || '/%')`, fileID, userID, scope.OwnerID).Scan(&belongs); err != nil {
			return err
		}
		if !belongs {
			return ErrNotFound
		}
	}
	var validInstanceOwner bool
	if err := tx.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM memory_instances m JOIN resource_ownership io ON io.resource_type='memory_instance' AND io.resource_id=m.id WHERE m.id=$1 AND m.user_id=io.service_owner_id AND `+storedInstanceOwnerPredicate(ctx, "io", "$2")+`)`, instanceID, workspaceOwnerID(ctx, userID)).Scan(&validInstanceOwner); err != nil {
		return err
	}
	if !validInstanceOwner {
		return ErrNotFound
	}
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
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		_, err = tx.Exec(ctx, `UPDATE memory_stored_files SET instance_id=COALESCE(instance_id,$2), rag_source_id=COALESCE(rag_source_id,$3), wiki_source_id=COALESCE(wiki_source_id,$4) WHERE id=$1 AND user_id=$5`, fileID, instanceID, ragID, wikiID, userID)
		return err
	}
	_, err = tx.Exec(ctx, `
		UPDATE memory_stored_files
		SET instance_id = COALESCE(instance_id, $2),
		    rag_source_id = COALESCE(rag_source_id, $3),
		    wiki_source_id = COALESCE(wiki_source_id, $4)
		WHERE id = $1 AND user_id = $5`,
		fileID, instanceID, ragID, wikiID, userID)
	return err
}

func (s *Service) linkStoredFileToInstance(ctx context.Context, userID, fileID, instanceID uuid.UUID, ragID, wikiID *uuid.UUID) {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		var belongs bool
		if err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM memory_stored_files f JOIN resource_ownership ro ON ro.resource_type='stored_file' AND ro.resource_id=f.id WHERE f.id=$1 AND f.user_id=$2 AND f.user_id=ro.service_owner_id AND ro.owner_type='organization' AND ro.owner_organization_id=$3 AND f.object_key LIKE 'memory-uploads/organizations/' || $3::uuid::text || '/%')`, fileID, userID, scope.OwnerID).Scan(&belongs); err != nil || !belongs {
			if err != nil {
				slog.Error("memory: validate organization file ownership failed", "err", err)
			}
			return
		}
	}
	var validInstanceOwner bool
	if err := s.pool.QueryRow(ctx, `SELECT EXISTS (SELECT 1 FROM memory_instances m JOIN resource_ownership io ON io.resource_type='memory_instance' AND io.resource_id=m.id WHERE m.id=$1 AND m.user_id=io.service_owner_id AND `+storedInstanceOwnerPredicate(ctx, "io", "$2")+`)`, instanceID, workspaceOwnerID(ctx, userID)).Scan(&validInstanceOwner); err != nil || !validInstanceOwner {
		if err != nil {
			slog.Error("memory: validate attachment instance ownership failed", "err", err)
		}
		return
	}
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
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		_, _ = s.pool.Exec(ctx, `UPDATE memory_stored_files SET instance_id=COALESCE(instance_id,$2), rag_source_id=COALESCE(rag_source_id,$3), wiki_source_id=COALESCE(wiki_source_id,$4) WHERE id=$1 AND user_id=$5`, fileID, instanceID, ragID, wikiID, userID)
		return
	}
	_, _ = s.pool.Exec(ctx, `
		UPDATE memory_stored_files
		SET instance_id = COALESCE(instance_id, $2),
		    rag_source_id = COALESCE(rag_source_id, $3),
		    wiki_source_id = COALESCE(wiki_source_id, $4)
		WHERE id = $1 AND user_id = $5`, fileID, instanceID, ragID, wikiID, userID)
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
		  AND m.user_id = $3
		  AND f.user_id = $3`,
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

// IngestFilePresign issues a short-lived server-relay ticket for an instance upload.
func (s *Service) IngestFilePresign(ctx context.Context, userID, instanceID uuid.UUID, filename, contentType string, declaredSize int64) (objectKey, ticket string, signedHeaders map[string]string, err error) {
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return "", "", nil, ErrObjectStorageUnavailable
	}
	if _, err := s.Get(ctx, userID, instanceID); err != nil {
		return "", "", nil, err
	}
	if declaredSize < 1 || declaredSize > int64(objectstore.MaxIngestFileBytes) {
		return "", "", nil, fmt.Errorf("invalid file size")
	}
	name := filepath.Base(strings.TrimSpace(filename))
	if name == "" || name == "." {
		return "", "", nil, fmt.Errorf("filename required")
	}
	key := organizationUploadKey(ctx, userID, instanceID, name)
	if err = ensureOrganizationBillingAvailable(ctx); err != nil {
		return "", "", nil, err
	}
	if err = s.bill.EnsureStorageAvailable(ctx, userID, declaredSize, key); err != nil {
		return "", "", nil, err
	}
	ct := strings.TrimSpace(contentType)
	if ct == "" {
		ct = "application/octet-stream"
	}
	issued, err := s.obj.SignUploadTicket(workspaceUploadTicket(ctx, userID, instanceID, "instance_file", key, name, ct, declaredSize))
	if err != nil {
		return "", "", nil, err
	}
	return key, issued, map[string]string{"Content-Type": ct}, nil
}

func organizationUploadKey(ctx context.Context, userID, instanceID uuid.UUID, filename string) string {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		return objectstore.BuildOrganizationObjectKey(scope.OwnerID, filename)
	}
	return objectstore.BuildObjectKey(userID, instanceID, filename)
}

// IngestFileComplete finishes a presigned upload: loads the object from storage and runs the same ingest path as multipart uploads.
func (s *Service) IngestFileComplete(ctx context.Context, userID, instanceID uuid.UUID, objectKey, filename, mime string, userScope *string) (*FileIngestResult, error) {
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return nil, ErrObjectStorageUnavailable
	}
	if _, err := s.Get(ctx, userID, instanceID); err != nil {
		return nil, err
	}
	if !objectKeyAllowedForWorkspace(ctx, userID, instanceID, objectKey) {
		return nil, fmt.Errorf("invalid object key")
	}
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization && !objectstore.ObjectKeyBelongsToOrganization(scope.OwnerID, objectKey) {
		return nil, fmt.Errorf("invalid object key")
	}
	sz, _, err := s.obj.HeadObject(ctx, objectKey)
	if err != nil {
		return nil, err
	}
	if sz <= 0 || sz > int64(objectstore.MaxIngestFileBytes) {
		return nil, fmt.Errorf("file too large or empty")
	}
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return nil, err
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
