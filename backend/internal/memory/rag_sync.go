package memory

import (
	"context"
	"crypto/sha256"
	"database/sql"
	"encoding/hex"
	"errors"
	"fmt"
	"path/filepath"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/models"
)

const (
	RAGSyncStatusPending        = "pending"
	RAGSyncStatusIndexed        = "indexed"
	RAGSyncStatusPendingReindex = "pending_reindex"
	RAGIngestActionCreated      = "created"
	RAGIngestActionUpdated      = "updated"
	RAGIngestActionSkipped      = "skipped"
	RAGIngestActionDeleted      = "deleted"
)

// ContentHashText returns SHA-256 hex of normalized text (used for dedup and skip billing).
func ContentHashText(text string) string {
	n := strings.TrimSpace(text)
	sum := sha256.Sum256([]byte(n))
	return hex.EncodeToString(sum[:])
}

type ragSourceLookup struct {
	ID          uuid.UUID
	ContentHash *string
	ExternalKey *string
	Filename    string
}

type RAGDocumentIngestInput struct {
	Text         string
	Filename     string
	ExternalKey  *string
	MimeType     string
	UserScope    *string
	ByteSize     int
	IngestTaskID *uuid.UUID
}

type RAGDocumentIngestResult struct {
	SourceID            uuid.UUID
	ChunksAdded         int
	TokensConsumed      int64
	EmbeddingModel      string
	EmbeddingDimensions int
	Action              string
	ContentHash         string
}

type RAGSyncSourceItem struct {
	ExternalKey string
	Filename    string
	Content     string
}

type RAGSyncSourceResult struct {
	ExternalKey    string `json:"external_key"`
	SourceID       string `json:"source_id,omitempty"`
	Action         string `json:"action"`
	ChunksAdded    int    `json:"chunks_added"`
	TokensConsumed int64  `json:"tokens_consumed"`
	Error          string `json:"error,omitempty"`
}

type RAGSyncSummary struct {
	Created        int   `json:"created"`
	Updated        int   `json:"updated"`
	Skipped        int   `json:"skipped"`
	Deleted        int   `json:"deleted"`
	TokensConsumed int64 `json:"tokens_consumed"`
}

type RAGSyncInput struct {
	Sources            []RAGSyncSourceItem
	UserScope          *string
	ReplaceMissing     bool
	DeleteExternalKeys []string
}

type RAGSyncOutput struct {
	Results []RAGSyncSourceResult
	Summary RAGSyncSummary
}

func (s *Service) lookupRAGSource(ctx context.Context, instanceID uuid.UUID, externalKey *string, filename string) (*ragSourceLookup, error) {
	if externalKey != nil && strings.TrimSpace(*externalKey) != "" {
		key := strings.TrimSpace(*externalKey)
		var row ragSourceLookup
		var hash, ext sql.NullString
		err := s.pool.QueryRow(ctx, `
			SELECT id, content_hash, external_key, filename
			FROM rag_sources
			WHERE instance_id = $1 AND external_key = $2`,
			instanceID, key).Scan(&row.ID, &hash, &ext, &row.Filename)
		if err == nil {
			row.ContentHash = nullStringPtr(hash)
			row.ExternalKey = nullStringPtr(ext)
			return &row, nil
		}
		if !errors.Is(err, pgx.ErrNoRows) {
			return nil, err
		}
	}
	name := filepath.Base(strings.TrimSpace(filename))
	if name == "" || name == "." {
		return nil, nil
	}
	var row ragSourceLookup
	var hash, ext sql.NullString
	err := s.pool.QueryRow(ctx, `
		SELECT id, content_hash, external_key, filename
		FROM rag_sources
		WHERE instance_id = $1 AND filename = $2
		ORDER BY created_at DESC
		LIMIT 1`,
		instanceID, name).Scan(&row.ID, &hash, &ext, &row.Filename)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, nil
	}
	if err != nil {
		return nil, err
	}
	row.ContentHash = nullStringPtr(hash)
	row.ExternalKey = nullStringPtr(ext)
	return &row, nil
}

func nullStringPtr(n sql.NullString) *string {
	if !n.Valid || strings.TrimSpace(n.String) == "" {
		return nil
	}
	v := n.String
	return &v
}

func contentHashEqual(stored *string, computed string) bool {
	if stored == nil || strings.TrimSpace(*stored) == "" {
		return false
	}
	return strings.EqualFold(strings.TrimSpace(*stored), computed)
}

func (s *Service) ingestRAGDocument(ctx context.Context, userID uuid.UUID, inst *models.MemoryInstance, in RAGDocumentIngestInput) (*RAGDocumentIngestResult, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return nil, err
	}
	text := strings.TrimSpace(in.Text)
	if text == "" {
		return nil, ErrEmptyContent
	}
	contentHash := ContentHashText(text)
	name := filepath.Base(strings.TrimSpace(in.Filename))
	if name == "" || name == "." {
		name = "document.txt"
	}
	byteSize := in.ByteSize
	if byteSize <= 0 {
		byteSize = len(text)
	}
	mime := strings.TrimSpace(in.MimeType)
	if mime == "" {
		mime = "text/plain"
	}

	existing, err := s.lookupRAGSource(ctx, inst.ID, in.ExternalKey, name)
	if err != nil {
		return nil, err
	}
	if existing != nil && contentHashEqual(existing.ContentHash, contentHash) {
		return &RAGDocumentIngestResult{
			SourceID:            existing.ID,
			ChunksAdded:         0,
			TokensConsumed:      0,
			EmbeddingModel:      "",
			EmbeddingDimensions: 0,
			Action:              RAGIngestActionSkipped,
			ContentHash:         contentHash,
		}, nil
	}

	embedder := s.embedForUser(ctx, userID)
	if embedder == nil {
		return nil, ErrEmbeddingsDisabled
	}
	s.updateIngestTaskStage(ctx, in.IngestTaskID, "chunking")
	chunks := splitChunksWithConfig(text, effectiveChunkingConfig(inst.Config))
	if len(chunks) == 0 {
		return nil, ErrEmptyContent
	}
	s.updateIngestTaskStage(ctx, in.IngestTaskID, "embedding")

	var totalTok int64
	for _, c := range chunks {
		totalTok += estimateTokens(c)
	}
	_ = s.bill.EnsureWelcomeSubscription(ctx, userID)

	model := embedder.Model
	action := RAGIngestActionCreated
	var srcID uuid.UUID

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, err
	}
	defer tx.Rollback(ctx)

	extKey := (*string)(nil)
	if in.ExternalKey != nil && strings.TrimSpace(*in.ExternalKey) != "" {
		v := strings.TrimSpace(*in.ExternalKey)
		extKey = &v
	}
	now := time.Now().UTC()

	if existing != nil {
		action = RAGIngestActionUpdated
		srcID = existing.ID
		_, err = tx.Exec(ctx, `
			UPDATE rag_sources
			SET sync_status = $2,
			    filename = $3,
			    byte_size = $4,
			    mime_type = $5,
			    embedding_model = $6,
			    embedding_dimensions = $7,
			    reindex_required = true,
			    content_hash = $8,
			    external_key = COALESCE($9, external_key),
			    content_updated_at = $10
			WHERE id = $1`,
			srcID, RAGSyncStatusPendingReindex, name, byteSize, mime, model, embedder.Dim(), contentHash, extKey, now)
		if err != nil {
			return nil, err
		}
		_, err = tx.Exec(ctx, `DELETE FROM rag_chunks WHERE source_id = $1 AND instance_id = $2`, srcID, inst.ID)
		if err != nil {
			return nil, err
		}
	} else {
		err = tx.QueryRow(ctx, `
			INSERT INTO rag_sources (
				instance_id, filename, byte_size, mime_type, embedding_model, embedding_dimensions,
				tokens_total, chunk_count, content_hash, external_key,
				sync_status, reindex_required, indexed_at, content_updated_at
			) VALUES ($1, $2, $3, $4, $5, $6, 0, 0, $7, $8, $9, true, NULL, $10)
			RETURNING id`,
			inst.ID, name, byteSize, mime, model, embedder.Dim(), contentHash, extKey, RAGSyncStatusPendingReindex, now).Scan(&srcID)
		if err != nil {
			return nil, err
		}
	}

	nBatches := (len(chunks) + embedBatchSize - 1) / embedBatchSize
	if nBatches < 1 {
		nBatches = 1
	}
	var inserted []uuid.UUID
	batchIdx := 0
	for i := 0; i < len(chunks); i += embedBatchSize {
		j := i + embedBatchSize
		if j > len(chunks) {
			j = len(chunks)
		}
		batch := chunks[i:j]
		vecs, err := embedder.Embed(ctx, batch)
		if err != nil {
			return nil, err
		}
		for k, content := range batch {
			te := int(estimateTokens(content))
			vecStr := vectorLiteral(vecs[k])
			var cid uuid.UUID
			err := tx.QueryRow(ctx, `
				INSERT INTO rag_chunks (instance_id, user_scope, source_label, content, token_estimate, source_id, embedding)
				VALUES ($1, $2, $3, $4, $5, $6, $7::vector) RETURNING id`,
				inst.ID, in.UserScope, name, content, te, srcID, vecStr).Scan(&cid)
			if err != nil {
				return nil, err
			}
			inserted = append(inserted, cid)
		}
		batchIdx++
		s.updateIngestTaskProgress(ctx, in.IngestTaskID, "embedding", ingestBatchProgress(batchIdx, nBatches))
	}

	s.updateIngestTaskStage(ctx, in.IngestTaskID, "saving")
	_, err = tx.Exec(ctx, `
		UPDATE rag_sources
		SET tokens_total = $2,
		    chunk_count = $3,
		    sync_status = $4,
		    reindex_required = false,
		    embedding_dimensions = $5,
		    indexed_at = $6,
		    content_updated_at = $6
		WHERE id = $1`,
		srcID, totalTok, len(inserted), RAGSyncStatusIndexed, embedder.Dim(), now)
	if err != nil {
		return nil, err
	}

	s.updateIngestTaskStage(ctx, in.IngestTaskID, "finalizing")
	if err := tx.Commit(ctx); err != nil {
		return nil, err
	}

	instPtr := inst.ID
	if err := s.billPlatformTokens(ctx, userID, totalTok, &billing.UsageLedger{
		Operation:    "embedding",
		InstanceID:   &instPtr,
		MemoryType:   "rag",
		IngestTaskID: in.IngestTaskID,
	}); err != nil {
		for _, cid := range inserted {
			_, _ = s.pool.Exec(ctx, `DELETE FROM rag_chunks WHERE id = $1`, cid)
		}
		if action == RAGIngestActionCreated {
			_, _ = s.pool.Exec(ctx, `DELETE FROM rag_sources WHERE id = $1`, srcID)
		}
		return nil, err
	}

	res := &RAGDocumentIngestResult{
		SourceID:            srcID,
		ChunksAdded:         len(inserted),
		TokensConsumed:      totalTok,
		EmbeddingModel:      model,
		EmbeddingDimensions: embedder.Dim(),
		Action:              action,
		ContentHash:         contentHash,
	}

	event := "memory.document.indexed"
	if action == RAGIngestActionUpdated {
		event = "memory.document.updated"
	}
	payload := map[string]any{
		"source_id":       srcID.String(),
		"filename":        name,
		"content_hash":    contentHash,
		"chunks_added":    len(inserted),
		"tokens_consumed": totalTok,
		"action":          action,
	}
	if extKey != nil {
		payload["external_key"] = *extKey
	}
	s.publishEvent(ctx, EventPublishInput{
		UserID:     userID,
		Event:      event,
		Payload:    payload,
		InstanceID: &instPtr,
	})

	return res, nil
}

// SyncRAGSources upserts documents by external_key with content-hash deduplication.
func (s *Service) SyncRAGSources(ctx context.Context, userID, instanceID uuid.UUID, in RAGSyncInput) (*RAGSyncOutput, error) {
	if err := requireOrganizationManagement(ctx); err != nil {
		return nil, err
	}
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return nil, err
	}
	inst, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return nil, err
	}
	if inst.MemoryType != "rag" {
		return nil, ErrInvalidType
	}
	if len(in.Sources) == 0 && len(in.DeleteExternalKeys) == 0 && !in.ReplaceMissing {
		return nil, fmt.Errorf("sources, delete_external_keys, or replace_missing is required")
	}

	out := &RAGSyncOutput{}
	seenKeys := map[string]struct{}{}

	for _, item := range in.Sources {
		extKey := strings.TrimSpace(item.ExternalKey)
		if extKey == "" {
			out.Results = append(out.Results, RAGSyncSourceResult{
				ExternalKey: item.ExternalKey,
				Action:      "",
				Error:       "external_key is required",
			})
			continue
		}
		seenKeys[extKey] = struct{}{}
		content := strings.TrimSpace(item.Content)
		if content == "" {
			out.Results = append(out.Results, RAGSyncSourceResult{
				ExternalKey: extKey,
				Action:      "",
				Error:       "content must not be empty",
			})
			continue
		}
		filename := strings.TrimSpace(item.Filename)
		if filename == "" {
			filename = extKey + ".txt"
		}
		keyCopy := extKey
		res, err := s.ingestRAGDocument(ctx, userID, inst, RAGDocumentIngestInput{
			Text:        content,
			Filename:    filename,
			ExternalKey: &keyCopy,
			MimeType:    "text/plain",
			UserScope:   in.UserScope,
			ByteSize:    len(content),
		})
		if err != nil {
			out.Results = append(out.Results, RAGSyncSourceResult{
				ExternalKey: extKey,
				Action:      "",
				Error:       err.Error(),
			})
			continue
		}
		out.Results = append(out.Results, RAGSyncSourceResult{
			ExternalKey:    extKey,
			SourceID:       res.SourceID.String(),
			Action:         res.Action,
			ChunksAdded:    res.ChunksAdded,
			TokensConsumed: res.TokensConsumed,
		})
		switch res.Action {
		case RAGIngestActionCreated:
			out.Summary.Created++
		case RAGIngestActionUpdated:
			out.Summary.Updated++
		case RAGIngestActionSkipped:
			out.Summary.Skipped++
		}
		out.Summary.TokensConsumed += res.TokensConsumed
	}

	for _, key := range in.DeleteExternalKeys {
		k := strings.TrimSpace(key)
		if k == "" {
			continue
		}
		if err := s.deleteRAGSourceByExternalKey(ctx, userID, instanceID, k); err != nil {
			out.Results = append(out.Results, RAGSyncSourceResult{
				ExternalKey: k,
				Action:      "",
				Error:       err.Error(),
			})
			continue
		}
		out.Results = append(out.Results, RAGSyncSourceResult{
			ExternalKey: k,
			Action:      RAGIngestActionDeleted,
		})
		out.Summary.Deleted++
	}

	if in.ReplaceMissing && len(seenKeys) > 0 {
		keys := make([]string, 0, len(seenKeys))
		for k := range seenKeys {
			keys = append(keys, k)
		}
		rows, err := s.pool.Query(ctx, `
			SELECT id, external_key
			FROM rag_sources
			WHERE instance_id = $1
			  AND external_key IS NOT NULL
			  AND NOT (external_key = ANY($2::text[]))`,
			instanceID, keys)
		if err != nil {
			return nil, err
		}
		defer rows.Close()
		for rows.Next() {
			var sid uuid.UUID
			var extKey string
			if err := rows.Scan(&sid, &extKey); err != nil {
				return nil, err
			}
			if err := s.DeleteSource(ctx, userID, instanceID, sid); err != nil {
				out.Results = append(out.Results, RAGSyncSourceResult{
					ExternalKey: extKey,
					Action:      "",
					Error:       err.Error(),
				})
				continue
			}
			out.Results = append(out.Results, RAGSyncSourceResult{
				ExternalKey: extKey,
				SourceID:    sid.String(),
				Action:      RAGIngestActionDeleted,
			})
			out.Summary.Deleted++
		}
		if err := rows.Err(); err != nil {
			return nil, err
		}
	}

	return out, nil
}

func (s *Service) deleteRAGSourceByExternalKey(ctx context.Context, userID, instanceID uuid.UUID, externalKey string) error {
	var sid uuid.UUID
	err := s.pool.QueryRow(ctx, `
		SELECT s.id
		FROM rag_sources s
		INNER JOIN memory_instances m ON m.id = s.instance_id AND m.user_id = $3
		WHERE s.instance_id = $1 AND s.external_key = $2`,
		instanceID, externalKey, userID).Scan(&sid)
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrNotFound
	}
	if err != nil {
		return err
	}
	return s.DeleteSource(ctx, userID, instanceID, sid)
}
