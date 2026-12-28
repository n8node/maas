package memory

import (
	"context"

	"github.com/google/uuid"
)

type RAGReindexItem struct {
	ID                  uuid.UUID `json:"id"`
	Filename            string    `json:"filename"`
	EmbeddingModel      string    `json:"embedding_model"`
	EmbeddingDimensions int       `json:"embedding_dimensions"`
	SyncStatus          string    `json:"sync_status"`
	ReindexRequired     bool      `json:"reindex_required"`
}

func (s *Service) ListRAGReindexRequired(ctx context.Context, userID, instanceID uuid.UUID) ([]RAGReindexItem, error) {
	if _, err := s.requireInstance(ctx, userID, instanceID); err != nil {
		return nil, err
	}
	rows, err := s.pool.Query(ctx, `SELECT id, filename, embedding_model, COALESCE(embedding_dimensions,0), sync_status, reindex_required FROM rag_sources WHERE instance_id=$1 AND reindex_required ORDER BY updated_at DESC NULLS LAST, created_at DESC`, instanceID)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	items := make([]RAGReindexItem, 0)
	for rows.Next() {
		var item RAGReindexItem
		if err := rows.Scan(&item.ID, &item.Filename, &item.EmbeddingModel, &item.EmbeddingDimensions, &item.SyncStatus, &item.ReindexRequired); err != nil {
			return nil, err
		}
		items = append(items, item)
	}
	return items, rows.Err()
}

func (s *Service) MarkRAGReindexRequired(ctx context.Context, userID, instanceID, sourceID uuid.UUID) error {
	if _, err := s.requireInstance(ctx, userID, instanceID); err != nil {
		return err
	}
	result, err := s.pool.Exec(ctx, `UPDATE rag_sources SET reindex_required=true, sync_status=$3 WHERE id=$1 AND instance_id=$2`, sourceID, instanceID, RAGSyncStatusPendingReindex)
	if err != nil {
		return err
	}
	if result.RowsAffected() == 0 {
		return ErrNotFound
	}
	return nil
}

func (s *Service) requireInstance(ctx context.Context, userID, instanceID uuid.UUID) (bool, error) {
	_, err := s.Get(ctx, userID, instanceID)
	if err != nil {
		return false, err
	}
	return true, nil
}
