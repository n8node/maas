package memory

import (
	"context"
	"database/sql"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/objectstore"
	"github.com/n8node/maas/backend/internal/resource"
)

const fileIngestWorkerTimeout = 20 * time.Minute

// FileIngestTask is a row exposed to the dashboard for polling.
type FileIngestTask struct {
	ID           uuid.UUID
	UserID       uuid.UUID
	InstanceID   uuid.UUID
	InstanceName string
	MemoryType   string
	ObjectKey    string
	Filename     string
	MimeType     string
	ByteSize     int64
	ScopeUserID  *string
	Status       string
	Progress     float32
	Stage        string
	ErrorMessage string
	Result       json.RawMessage
	CreatedAt    time.Time
	StartedAt    *time.Time
	CompletedAt  *time.Time
}

type FileIngestTaskListFilter struct {
	Limit  int
	Active *bool
	Status string
	Search string
}

// EnqueueFileIngestAfterUpload validates the uploaded object, creates a queued task, and starts background processing.
// If the same user already has a queued/processing task for this object_key, returns that task id (idempotent).
func (s *Service) EnqueueFileIngestAfterUpload(ctx context.Context, userID, instanceID uuid.UUID, objectKey, filename, mime string, userScope *string) (uuid.UUID, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return uuid.Nil, err
	}
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return uuid.Nil, ErrObjectStorageUnavailable
	}
	if !objectstore.ObjectKeyBelongsTo(userID, instanceID, objectKey) {
		return uuid.Nil, fmt.Errorf("invalid object key")
	}
	if _, err := s.Get(ctx, userID, instanceID); err != nil {
		return uuid.Nil, err
	}
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return uuid.Nil, err
	}
	sz, _, err := s.obj.HeadObject(ctx, objectKey)
	if err != nil {
		return uuid.Nil, err
	}
	if sz <= 0 || sz > int64(objectstore.MaxIngestFileBytes) {
		return uuid.Nil, fmt.Errorf("file too large or empty")
	}
	if err := s.bill.EnsureStorageAvailable(ctx, userID, sz, objectKey); err != nil {
		return uuid.Nil, err
	}

	name := strings.TrimSpace(filename)
	mt := strings.TrimSpace(mime)
	if mt == "" {
		mt = "application/octet-stream"
	}

	var existing uuid.UUID
	err = s.pool.QueryRow(ctx, `
		SELECT id FROM memory_file_ingest_tasks
		WHERE user_id = $1 AND object_key = $2 AND status IN ('queued', 'processing')
		LIMIT 1`,
		userID, objectKey).Scan(&existing)
	if err == nil && existing != uuid.Nil {
		s.scheduleFileIngestTask(existing)
		return existing, nil
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, err
	}

	var id uuid.UUID
	scope := resource.ScopeFromContext
	ownerType := "user"
	ownerID := userID
	actorID := userID
	if workspace, ok := scope(ctx); ok {
		ownerType = string(workspace.OwnerType)
		ownerID = workspace.OwnerID
		actorID = workspace.ActorID
	}
	err = s.pool.QueryRow(ctx, `
		INSERT INTO memory_file_ingest_tasks (user_id, owner_type, owner_id, actor_user_id, instance_id, object_key, filename, mime_type, byte_size, scope_user_id, status, progress, stage)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'queued', 0, 'queued')
		RETURNING id`,
		userID, ownerType, ownerID, actorID, instanceID, objectKey, name, mt, sz, userScope).Scan(&id)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			// Race: unique partial index on active object_key.
			err = s.pool.QueryRow(ctx, `
				SELECT id FROM memory_file_ingest_tasks
				WHERE user_id = $1 AND object_key = $2 AND status IN ('queued', 'processing')
				LIMIT 1`,
				userID, objectKey).Scan(&existing)
			if err == nil && existing != uuid.Nil {
				s.scheduleFileIngestTask(existing)
				return existing, nil
			}
		}
		return uuid.Nil, err
	}
	s.scheduleFileIngestTask(id)
	return id, nil
}

func (s *Service) updateIngestTaskProgress(ctx context.Context, taskID *uuid.UUID, stage string, progress float32) {
	if taskID == nil || *taskID == uuid.Nil {
		return
	}
	p := progress
	if p < 0 {
		p = 0
	}
	if p > 1 {
		p = 1
	}
	_, err := s.pool.Exec(ctx, `
		UPDATE memory_file_ingest_tasks SET stage = $2, progress = $3 WHERE id = $1 AND status = 'processing'`,
		*taskID, stage, p)
	if err != nil {
		slog.Debug("memory: ingest task progress update skipped", "err", err)
	}
}

// GetFileIngestTask returns one task for the user (or ErrNotFound).
func (s *Service) GetFileIngestTask(ctx context.Context, userID, taskID uuid.UUID) (FileIngestTask, error) {
	var t FileIngestTask
	var scope sql.NullString
	var started, completed sql.NullTime
	var res []byte
	err := s.pool.QueryRow(ctx, `
		SELECT t.id, t.user_id, t.instance_id, m.name, m.memory_type, t.object_key, t.filename, t.mime_type, t.byte_size::bigint,
		       t.scope_user_id, t.status, t.progress, t.stage, COALESCE(t.error_message, ''), t.result, t.created_at, t.started_at, t.completed_at
		FROM memory_file_ingest_tasks t
		INNER JOIN memory_instances m ON m.id = t.instance_id AND m.user_id = t.user_id
		WHERE t.id = $1 AND t.user_id = $2`,
		taskID, userID).Scan(
		&t.ID, &t.UserID, &t.InstanceID, &t.InstanceName, &t.MemoryType, &t.ObjectKey, &t.Filename, &t.MimeType, &t.ByteSize,
		&scope, &t.Status, &t.Progress, &t.Stage, &t.ErrorMessage, &res, &t.CreatedAt, &started, &completed,
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return t, ErrNotFound
	}
	if err != nil {
		return t, err
	}
	if scope.Valid {
		v := scope.String
		t.ScopeUserID = &v
	}
	if started.Valid {
		tm := started.Time
		t.StartedAt = &tm
	}
	if completed.Valid {
		tm := completed.Time
		t.CompletedAt = &tm
	}
	if len(res) > 0 {
		t.Result = json.RawMessage(res)
	}
	return t, nil
}

// ListActiveFileIngestTasks returns queued/processing tasks for dashboard polling.
func (s *Service) ListActiveFileIngestTasks(ctx context.Context, userID uuid.UUID, limit int) ([]FileIngestTask, error) {
	active := true
	return s.ListFileIngestTasks(ctx, userID, FileIngestTaskListFilter{
		Limit:  limit,
		Active: &active,
	})
}

func (s *Service) ListFileIngestTasks(ctx context.Context, userID uuid.UUID, in FileIngestTaskListFilter) ([]FileIngestTask, error) {
	limit := in.Limit
	if limit < 1 {
		limit = 50
	}
	if limit > 200 {
		limit = 200
	}
	status := strings.ToLower(strings.TrimSpace(in.Status))
	switch status {
	case "", "queued", "processing", "completed", "failed", "cancelled":
	default:
		return nil, fmt.Errorf("invalid status")
	}
	search := strings.TrimSpace(in.Search)
	var active sql.NullBool
	if in.Active != nil {
		active = sql.NullBool{Bool: *in.Active, Valid: true}
	}
	rows, err := s.pool.Query(ctx, `
		SELECT t.id, t.user_id, t.instance_id, m.name, m.memory_type, t.object_key, t.filename, t.mime_type, t.byte_size::bigint,
		       t.scope_user_id, t.status, t.progress, t.stage, COALESCE(t.error_message, ''), t.result, t.created_at, t.started_at, t.completed_at
		FROM memory_file_ingest_tasks t
		INNER JOIN memory_instances m ON m.id = t.instance_id AND m.user_id = t.user_id
		WHERE t.user_id = $1
		  AND ($2::boolean IS NULL OR (t.status IN ('queued', 'processing')) = $2::boolean)
		  AND ($3::text = '' OR t.status = $3::text)
		  AND ($4::text = '' OR t.filename ILIKE ('%' || $4::text || '%') OR t.object_key ILIKE ('%' || $4::text || '%'))
		ORDER BY t.created_at DESC
		LIMIT $5`, userID, active, status, search, limit)
	if err != nil {
		return nil, err
	}
	defer rows.Close()
	return scanFileIngestTaskRows(rows)
}

func scanFileIngestTaskRows(rows pgx.Rows) ([]FileIngestTask, error) {
	var list []FileIngestTask
	for rows.Next() {
		var t FileIngestTask
		var scope sql.NullString
		var started, completed sql.NullTime
		var res []byte
		if err := rows.Scan(
			&t.ID, &t.UserID, &t.InstanceID, &t.InstanceName, &t.MemoryType, &t.ObjectKey, &t.Filename, &t.MimeType, &t.ByteSize,
			&scope, &t.Status, &t.Progress, &t.Stage, &t.ErrorMessage, &res, &t.CreatedAt, &started, &completed,
		); err != nil {
			return nil, err
		}
		if scope.Valid {
			v := scope.String
			t.ScopeUserID = &v
		}
		if started.Valid {
			tm := started.Time
			t.StartedAt = &tm
		}
		if completed.Valid {
			tm := completed.Time
			t.CompletedAt = &tm
		}
		if len(res) > 0 {
			t.Result = json.RawMessage(res)
		}
		list = append(list, t)
	}
	return list, rows.Err()
}

var fileIngestSem = make(chan struct{}, 3)
var fileIngestWg sync.WaitGroup
var fileIngestCancel sync.Map

func (s *Service) scheduleFileIngestTask(taskID uuid.UUID) {
	fileIngestWg.Add(1)
	go func() {
		defer fileIngestWg.Done()
		fileIngestSem <- struct{}{}
		defer func() { <-fileIngestSem }()
		ctx, cancel := context.WithTimeout(context.Background(), fileIngestWorkerTimeout)
		fileIngestCancel.Store(taskID, cancel)
		defer func() {
			fileIngestCancel.Delete(taskID)
			cancel()
		}()
		s.runFileIngestTask(ctx, taskID)
	}()
}

func (s *Service) CancelFileIngestTask(ctx context.Context, userID, taskID uuid.UUID) error {
	ct, err := s.pool.Exec(ctx, `
		UPDATE memory_file_ingest_tasks
		SET status = 'cancelled', stage = 'cancelled', completed_at = now(), error_message = 'cancelled by user'
		WHERE id = $1 AND user_id = $2 AND status IN ('queued', 'processing')`, taskID, userID)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		var status string
		err := s.pool.QueryRow(ctx, `SELECT status FROM memory_file_ingest_tasks WHERE id = $1 AND user_id = $2`, taskID, userID).Scan(&status)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if strings.EqualFold(status, "cancelled") {
			return nil
		}
		return fmt.Errorf("task cannot be cancelled from status %s", status)
	}
	if cancelRaw, ok := fileIngestCancel.Load(taskID); ok {
		if cancelFn, ok2 := cancelRaw.(context.CancelFunc); ok2 {
			cancelFn()
		}
	}
	return nil
}

func (s *Service) RetryFileIngestTask(ctx context.Context, userID, taskID uuid.UUID) (FileIngestTask, error) {
	t, err := s.GetFileIngestTask(ctx, userID, taskID)
	if err != nil {
		return FileIngestTask{}, err
	}
	st := strings.ToLower(strings.TrimSpace(t.Status))
	if st != "failed" && st != "cancelled" {
		return FileIngestTask{}, fmt.Errorf("task retry is allowed only for failed or cancelled status")
	}
	newID, err := s.EnqueueFileIngestAfterUpload(ctx, userID, t.InstanceID, t.ObjectKey, t.Filename, t.MimeType, t.ScopeUserID)
	if err != nil {
		return FileIngestTask{}, err
	}
	return s.GetFileIngestTask(ctx, userID, newID)
}

// RecoverFileIngestTasks resets crashed "processing" tasks and restarts all queued workers (call on server startup).
func (s *Service) RecoverFileIngestTasks(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE memory_file_ingest_tasks
		SET status = 'queued', started_at = NULL, stage = 'queued', progress = 0
		WHERE status = 'processing'`)
	if err != nil {
		return err
	}
	rows, err := s.pool.Query(ctx, `SELECT id FROM memory_file_ingest_tasks WHERE status = 'queued' ORDER BY created_at ASC`)
	if err != nil {
		return err
	}
	defer rows.Close()
	var ids []uuid.UUID
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return err
		}
		ids = append(ids, id)
	}
	if err := rows.Err(); err != nil {
		return err
	}
	for _, id := range ids {
		s.scheduleFileIngestTask(id)
	}
	slog.Info("memory: file ingest tasks recovery", slog.Int("requeued", len(ids)))
	return nil
}

// WaitFileIngestWorkers drains background workers (tests / graceful shutdown hook).
func WaitFileIngestWorkers(timeout time.Duration) bool {
	done := make(chan struct{})
	go func() {
		fileIngestWg.Wait()
		close(done)
	}()
	select {
	case <-done:
		return true
	case <-time.After(timeout):
		return false
	}
}

func (s *Service) runFileIngestTask(ctx context.Context, taskID uuid.UUID) {
	ct, err := s.pool.Exec(ctx, `
		UPDATE memory_file_ingest_tasks
		SET status = 'processing', started_at = COALESCE(started_at, now()), stage = 'loading', progress = 0.02
		WHERE id = $1 AND status = 'queued'`, taskID)
	if err != nil {
		slog.Error(memoryFileIngestLogPrefix+" transition", "task_id", taskID, "err", err)
		return
	}
	if ct.RowsAffected() == 0 {
		return
	}

	var userID, instanceID uuid.UUID
	var objectKey, filename, mime string
	var scope *string
	var ownerType string
	var ownerID, actorID uuid.UUID
	err = s.pool.QueryRow(ctx, `
		SELECT user_id, instance_id, object_key, filename, mime_type, scope_user_id, owner_type, owner_id, COALESCE(actor_user_id, user_id)
		FROM memory_file_ingest_tasks WHERE id = $1`, taskID).Scan(&userID, &instanceID, &objectKey, &filename, &mime, &scope, &ownerType, &ownerID, &actorID)
	if err != nil {
		s.failIngestTask(ctx, taskID, "task metadata lost")
		return
	}

	if s.obj == nil || !s.obj.IsActive(ctx) {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, "object storage is not configured")
		return
	}
	if _, err := s.Get(ctx, userID, instanceID); err != nil {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, "instance is not available")
		return
	}
	if !objectstore.ObjectKeyBelongsTo(userID, instanceID, objectKey) {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, "invalid object key")
		return
	}
	body, err := s.obj.GetObject(ctx, objectKey)
	if err != nil {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, err.Error())
		return
	}

	key := objectKey
	ownerScope := resource.Scope{OwnerType: resource.OwnerType(ownerType), OwnerID: ownerID, ActorID: actorID, ServiceOwnerID: userID, Role: "admin"}
	ctx = resource.WithScope(ctx, ownerScope)
	res, err := s.IngestFile(ctx, userID, instanceID, FileIngestInput{
		Filename:          filename,
		MimeType:          mime,
		Body:              body,
		UserScope:         scope,
		ExistingObjectKey: &key,
		IngestTaskID:      &taskID,
	})
	if errors.Is(err, billing.ErrTokensExhausted) {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, "insufficient tokens")
		return
	}
	if err != nil {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, err.Error())
		return
	}

	resultObj := fileIngestResultMap(res)
	raw, err := json.Marshal(resultObj)
	if err != nil {
		raw = []byte(`{}`)
	}
	ct2, err := s.pool.Exec(ctx, `
		UPDATE memory_file_ingest_tasks
		SET status = 'completed', progress = 1, stage = 'done', result = $2::jsonb, error_message = NULL, completed_at = now()
		WHERE id = $1 AND status = 'processing'`, taskID, raw)
	if err != nil {
		slog.Error(memoryFileIngestLogPrefix+" complete update", "task_id", taskID, "err", err)
		return
	}
	if ct2.RowsAffected() == 0 {
		return
	}
	s.publishEvent(ctx, EventPublishInput{
		UserID:     userID,
		Event:      "memory.ingest.completed",
		InstanceID: &instanceID,
		Payload: map[string]any{
			"task_id":         taskID.String(),
			"filename":        filename,
			"chunks_created":  res.ChunksAdded,
			"tokens_consumed": res.TokensConsumed,
		},
	})
}

func fileIngestResultMap(res *FileIngestResult) map[string]any {
	if res == nil {
		return map[string]any{}
	}
	m := map[string]any{
		"chunks_added":         res.ChunksAdded,
		"tokens_consumed":      res.TokensConsumed,
		"embedding_model":      res.EmbeddingModel,
		"wiki_concepts_added":  res.WikiConceptsAdded,
		"wiki_extraction_note": res.WikiExtractionNote,
	}
	if res.SourceID != uuid.Nil {
		m["source_id"] = res.SourceID.String()
	}
	if res.SyncAction != "" {
		m["sync_action"] = res.SyncAction
	}
	if res.ExtractTokens > 0 {
		m["extract_tokens"] = res.ExtractTokens
	}
	return m
}

func (s *Service) failIngestTask(ctx context.Context, taskID uuid.UUID, msg string) {
	msg = strings.TrimSpace(msg)
	if msg == "" {
		msg = "ingest failed"
	}
	_, err := s.pool.Exec(ctx, `
		UPDATE memory_file_ingest_tasks
		SET status = 'failed', error_message = $2, completed_at = now(), stage = 'failed'
		WHERE id = $1 AND status IN ('queued', 'processing')`, taskID, msg)
	if err != nil {
		slog.Error(memoryFileIngestLogPrefix+" fail update", "task_id", taskID, "err", err)
	}
}

func (s *Service) failIngestTaskWithMeta(ctx context.Context, taskID, userID, instanceID uuid.UUID, msg string) {
	s.failIngestTask(ctx, taskID, msg)
	s.publishEvent(ctx, EventPublishInput{
		UserID:     userID,
		Event:      "memory.ingest.failed",
		InstanceID: &instanceID,
		Payload: map[string]any{
			"task_id": taskID.String(),
			"error":   msg,
		},
	})
}

const memoryFileIngestLogPrefix = "memory: file ingest task"
