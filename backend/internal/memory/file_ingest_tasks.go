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
	OwnerType    string
	OwnerID      uuid.UUID
	ActorID      uuid.UUID
	ActorEmail   string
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
// If the same workspace already has a queued/processing task for this object_key, returns that task id (idempotent).
func (s *Service) EnqueueFileIngestAfterUpload(ctx context.Context, userID, instanceID uuid.UUID, objectKey, filename, mime string, userScope *string) (uuid.UUID, error) {
	if err := ensureOrganizationBillingAvailable(ctx); err != nil {
		return uuid.Nil, err
	}
	if s.obj == nil || !s.obj.IsActive(ctx) {
		return uuid.Nil, ErrObjectStorageUnavailable
	}
	if !objectKeyAllowedForWorkspace(ctx, userID, instanceID, objectKey) {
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
	name := strings.TrimSpace(filename)
	if name == "" || name == "." {
		return uuid.Nil, fmt.Errorf("filename required")
	}
	mt := strings.TrimSpace(mime)
	if mt == "" {
		mt = "application/octet-stream"
	}
	if err := s.bill.EnsureStorageAvailable(ctx, userID, sz, objectKey); err != nil {
		return uuid.Nil, err
	}

	ownerType, ownerID, actorID := string(resource.OwnerUser), userID, userID
	actorRestricted := false
	if scope, ok := resource.ScopeFromContext(ctx); ok {
		ownerType, ownerID, actorID = string(scope.OwnerType), scope.OwnerID, scope.ActorID
		actorRestricted = scope.OwnerType == resource.OwnerOrganization && scope.Role != "owner" && scope.Role != "admin"
	}
	var existing uuid.UUID
	err = s.pool.QueryRow(ctx, `
		SELECT id FROM memory_file_ingest_tasks
		WHERE object_key = $1 AND owner_type = $2 AND owner_id = $3 AND status IN ('queued', 'processing')
		LIMIT 1`, objectKey, ownerType, ownerID).Scan(&existing)
	if err == nil && existing != uuid.Nil {
		var existingActor uuid.UUID
		if err := s.pool.QueryRow(ctx, `SELECT COALESCE(actor_user_id, user_id) FROM memory_file_ingest_tasks WHERE id=$1`, existing).Scan(&existingActor); err != nil {
			return uuid.Nil, err
		}
		if actorRestricted && existingActor != actorID {
			return uuid.Nil, ErrNotFound
		}
		if _, err := s.pool.Exec(ctx, `UPDATE memory_file_ingest_tasks SET error_message = NULL WHERE id=$1 AND status='queued' AND error_message IS NOT NULL`, existing); err != nil {
			return uuid.Nil, err
		}
		s.scheduleFileIngestTask(existing)
		return existing, nil
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, err
	}

	var id uuid.UUID
	dbOwnerID, dbActorID := userID, userID
	if resource.OwnerType(ownerType) == resource.OwnerOrganization {
		dbOwnerID = ownerID
		dbActorID = actorID
	}
	err = s.pool.QueryRow(ctx, `
		INSERT INTO memory_file_ingest_tasks (user_id, owner_type, owner_id, actor_user_id, instance_id, object_key, filename, mime_type, byte_size, scope_user_id, status, progress, stage)
		VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, 'queued', 0, 'queued')
		RETURNING id`,
		userID, ownerType, dbOwnerID, dbActorID, instanceID, objectKey, name, mt, sz, userScope).Scan(&id)
	if err != nil {
		var pgErr *pgconn.PgError
		if errors.As(err, &pgErr) && pgErr.Code == "23505" {
			// Race: unique partial index on active object_key.
			err = s.pool.QueryRow(ctx, `
				SELECT id FROM memory_file_ingest_tasks
				WHERE object_key = $1 AND owner_type = $2 AND owner_id = $3 AND status IN ('queued', 'processing')
				LIMIT 1`, objectKey, ownerType, ownerID).Scan(&existing)
			if err == nil && existing != uuid.Nil {
				var existingActor uuid.UUID
				if lookupErr := s.pool.QueryRow(ctx, `SELECT COALESCE(actor_user_id, user_id) FROM memory_file_ingest_tasks WHERE id=$1`, existing).Scan(&existingActor); lookupErr != nil {
					return uuid.Nil, lookupErr
				}
				if actorRestricted && existingActor != actorID {
					return uuid.Nil, ErrNotFound
				}
				if _, err := s.pool.Exec(ctx, `UPDATE memory_file_ingest_tasks SET error_message = NULL WHERE id=$1 AND status='queued'`, existing); err != nil {
					return uuid.Nil, err
				}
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

func (s *Service) updateIngestTaskStage(ctx context.Context, taskID *uuid.UUID, stage string) {
	if taskID == nil || *taskID == uuid.Nil {
		return
	}
	_, err := s.pool.Exec(ctx, `
		UPDATE memory_file_ingest_tasks SET stage = $2 WHERE id = $1 AND status = 'processing'`, *taskID, stage)
	if err != nil {
		slog.Debug("memory: ingest task stage update skipped", "err", err)
	}
}

func ingestBatchProgress(completed, total int) float32 {
	if total <= 0 || completed <= 0 {
		return 0
	}
	if completed >= total {
		return 1
	}
	return float32(completed) / float32(total)
}

// GetFileIngestTask returns one task for the user (or ErrNotFound).
func (s *Service) GetFileIngestTask(ctx context.Context, userID, taskID uuid.UUID) (FileIngestTask, error) {
	var t FileIngestTask
	var scope sql.NullString
	var started, completed sql.NullTime
	var res []byte
	ownerType, ownerID := string(resource.OwnerUser), userID
	memberOnly := false
	actorID := userID
	if scope, ok := resource.ScopeFromContext(ctx); ok {
		ownerType, ownerID = string(scope.OwnerType), scope.OwnerID
		memberOnly = scope.OwnerType == resource.OwnerOrganization && scope.Role != "owner" && scope.Role != "admin"
		actorID = scope.ActorID
	}
	err := s.pool.QueryRow(ctx, `
		SELECT t.id, t.user_id, t.owner_type, t.owner_id, COALESCE(t.actor_user_id, t.user_id), COALESCE(actor.email, ''), t.instance_id, m.name, m.memory_type, t.object_key, t.filename, t.mime_type, t.byte_size::bigint,
		       t.scope_user_id, t.status, t.progress, t.stage, COALESCE(t.error_message, ''), t.result, t.created_at, t.started_at, t.completed_at
		FROM memory_file_ingest_tasks t
		INNER JOIN memory_instances m ON m.id = t.instance_id AND m.user_id = t.user_id
		LEFT JOIN users actor ON actor.id = COALESCE(t.actor_user_id, t.user_id)
		JOIN resource_ownership io ON io.resource_type='memory_instance' AND io.resource_id=m.id AND io.service_owner_id=m.user_id AND io.owner_type=t.owner_type AND ((t.owner_type='user' AND io.owner_user_id=t.owner_id) OR (t.owner_type='organization' AND io.owner_organization_id=t.owner_id))
		WHERE t.id = $1 AND ($3 = 'organization' OR t.user_id = $2) AND t.owner_type = $3 AND t.owner_id = $4
		  AND ((t.owner_type='organization' AND t.object_key LIKE 'memory-uploads/organizations/' || t.owner_id::text || '/%') OR (t.owner_type='user' AND t.object_key LIKE 'memory-uploads/' || t.user_id::text || '/%'))
		  AND (NOT $5::boolean OR COALESCE(t.actor_user_id, t.user_id) = $6)`,
		taskID, userID, ownerType, ownerID, memberOnly, actorID).Scan(
		&t.ID, &t.UserID, &t.OwnerType, &t.OwnerID, &t.ActorID, &t.ActorEmail, &t.InstanceID, &t.InstanceName, &t.MemoryType, &t.ObjectKey, &t.Filename, &t.MimeType, &t.ByteSize,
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
	ownerType, ownerID := string(resource.OwnerUser), userID
	memberOnly := false
	actorID := userID
	if scope, ok := resource.ScopeFromContext(ctx); ok {
		ownerType, ownerID = string(scope.OwnerType), scope.OwnerID
		memberOnly = scope.OwnerType == resource.OwnerOrganization && scope.Role != "owner" && scope.Role != "admin"
		actorID = scope.ActorID
	}
	rows, err := s.pool.Query(ctx, `
		SELECT t.id, t.user_id, t.owner_type, t.owner_id, COALESCE(t.actor_user_id, t.user_id), COALESCE(actor.email, ''), t.instance_id, m.name, m.memory_type, t.object_key, t.filename, t.mime_type, t.byte_size::bigint,
		       t.scope_user_id, t.status, t.progress, t.stage, COALESCE(t.error_message, ''), t.result, t.created_at, t.started_at, t.completed_at
		FROM memory_file_ingest_tasks t
		INNER JOIN memory_instances m ON m.id = t.instance_id AND m.user_id = t.user_id
		LEFT JOIN users actor ON actor.id = COALESCE(t.actor_user_id, t.user_id)
		JOIN resource_ownership io ON io.resource_type='memory_instance' AND io.resource_id=m.id AND io.service_owner_id=m.user_id AND io.owner_type=t.owner_type AND ((t.owner_type='user' AND io.owner_user_id=t.owner_id) OR (t.owner_type='organization' AND io.owner_organization_id=t.owner_id))
		WHERE t.owner_type = $6 AND t.owner_id = $7 AND ($6 = 'organization' OR t.user_id = $1)
		  AND ((t.owner_type='organization' AND t.object_key LIKE 'memory-uploads/organizations/' || t.owner_id::text || '/%') OR (t.owner_type='user' AND t.object_key LIKE 'memory-uploads/' || t.user_id::text || '/%'))
		  AND (NOT $8::boolean OR COALESCE(t.actor_user_id, t.user_id) = $9)
		  AND ($2::boolean IS NULL OR (t.status IN ('queued', 'processing')) = $2::boolean)
		  AND ($3::text = '' OR t.status = $3::text)
		  AND ($4::text = '' OR t.filename ILIKE ('%' || $4::text || '%') OR t.object_key ILIKE ('%' || $4::text || '%') OR m.name ILIKE ('%' || $4::text || '%') OR m.memory_type ILIKE ('%' || $4::text || '%') OR COALESCE(t.error_message, '') ILIKE ('%' || $4::text || '%'))
		ORDER BY t.created_at DESC
		LIMIT $5`, userID, active, status, search, limit, ownerType, ownerID, memberOnly, actorID)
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
			&t.ID, &t.UserID, &t.OwnerType, &t.OwnerID, &t.ActorID, &t.ActorEmail, &t.InstanceID, &t.InstanceName, &t.MemoryType, &t.ObjectKey, &t.Filename, &t.MimeType, &t.ByteSize,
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
	queueCtx, cancel := context.WithCancel(context.Background())
	if _, loaded := fileIngestCancel.LoadOrStore(taskID, cancel); loaded {
		cancel()
		return
	}
	fileIngestWg.Add(1)
	go func() {
		defer fileIngestWg.Done()
		defer func() {
			fileIngestCancel.Delete(taskID)
			cancel()
		}()
		select {
		case fileIngestSem <- struct{}{}:
		case <-queueCtx.Done():
			return
		}
		defer func() { <-fileIngestSem }()
		workerCtx, workerCancel := context.WithTimeout(queueCtx, fileIngestWorkerTimeout)
		defer workerCancel()
		s.runFileIngestTask(workerCtx, taskID)
	}()
}

func (s *Service) CancelFileIngestTask(ctx context.Context, userID, taskID uuid.UUID) error {
	ownerType, ownerID := string(resource.OwnerUser), userID
	actorID := userID
	memberRole := false
	if scope, ok := resource.ScopeFromContext(ctx); ok {
		ownerType, ownerID = string(scope.OwnerType), scope.OwnerID
		actorID = scope.ActorID
		memberRole = scope.OwnerType == resource.OwnerOrganization && scope.Role != "owner" && scope.Role != "admin"
	}
	actorFilter := ""
	args := []any{taskID, userID, ownerType, ownerID}
	if memberRole {
		actorFilter = " AND COALESCE(actor_user_id, user_id) = $5"
		args = append(args, actorID)
	}
	taskOwnerExists := `EXISTS (SELECT 1 FROM memory_instances m JOIN resource_ownership io ON io.resource_type='memory_instance' AND io.resource_id=m.id AND io.service_owner_id=m.user_id AND io.owner_type=$3 AND (($3='user' AND io.owner_user_id=$4) OR ($3='organization' AND io.owner_organization_id=$4)) WHERE m.id=memory_file_ingest_tasks.instance_id AND m.user_id=memory_file_ingest_tasks.user_id)`
	ct, err := s.pool.Exec(ctx, `
		UPDATE memory_file_ingest_tasks
		SET status = 'cancelled', stage = 'cancelled', completed_at = now(), error_message = 'cancelled by user'
		WHERE id = $1 AND ($3 = 'organization' OR user_id = $2) AND owner_type = $3 AND owner_id = $4 AND status IN ('queued', 'processing') AND NOT (status = 'processing' AND stage IN ('saving', 'finalizing')) AND `+taskOwnerExists+` AND ((owner_type='organization' AND object_key LIKE 'memory-uploads/organizations/' || owner_id::text || '/%') OR (owner_type='user' AND object_key LIKE 'memory-uploads/' || user_id::text || '/%'))`+actorFilter, args...)
	if err != nil {
		return err
	}
	if ct.RowsAffected() == 0 {
		var status, stage string
		err := s.pool.QueryRow(ctx, `SELECT status, stage FROM memory_file_ingest_tasks WHERE id = $1 AND ($3 = 'organization' OR user_id = $2) AND owner_type = $3 AND owner_id = $4 AND `+taskOwnerExists+` AND ((owner_type='organization' AND object_key LIKE 'memory-uploads/organizations/' || owner_id::text || '/%') OR (owner_type='user' AND object_key LIKE 'memory-uploads/' || user_id::text || '/%'))`+actorFilter, args...).Scan(&status, &stage)
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		if err != nil {
			return err
		}
		if strings.EqualFold(status, "cancelled") {
			return nil
		}
		if strings.EqualFold(status, "processing") && (stage == "saving" || stage == "finalizing") {
			return fmt.Errorf("task cannot be cancelled while saving the completed index")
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
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		if scope.Role != "owner" && scope.Role != "admin" && t.ActorID != scope.ActorID {
			return FileIngestTask{}, ErrNotFound
		}
	}
	st := strings.ToLower(strings.TrimSpace(t.Status))
	if st != "failed" && st != "cancelled" {
		return FileIngestTask{}, fmt.Errorf("task retry is allowed only for failed or cancelled status")
	}
	ownerCtx := ctx
	if t.OwnerType == string(resource.OwnerOrganization) {
		actorID := t.ActorID
		if scope, ok := resource.ScopeFromContext(ctx); ok && scope.ActorID != uuid.Nil {
			actorID = scope.ActorID
		}
		if actorID == uuid.Nil {
			actorID = userID
		}
		role := "admin"
		if scope, ok := resource.ScopeFromContext(ctx); ok {
			role = scope.Role
		}
		var instanceOwner uuid.UUID
		if err := s.pool.QueryRow(ctx, `SELECT service_owner_id FROM resource_ownership WHERE resource_type='memory_instance' AND resource_id=$1 AND owner_type='organization' AND owner_organization_id=$2`, t.InstanceID, t.OwnerID).Scan(&instanceOwner); err != nil {
			return FileIngestTask{}, ErrNotFound
		}
		ownerCtx = resource.WithScope(ctx, resource.Scope{OwnerType: resource.OwnerOrganization, OwnerID: t.OwnerID, ActorID: actorID, ServiceOwnerID: instanceOwner, Role: role})
	}
	newID, err := s.EnqueueFileIngestAfterUpload(ownerCtx, userID, t.InstanceID, t.ObjectKey, t.Filename, t.MimeType, t.ScopeUserID)
	if err != nil {
		return FileIngestTask{}, err
	}
	return s.GetFileIngestTask(ownerCtx, userID, newID)
}

// RecoverFileIngestTasks resets crashed "processing" tasks and restarts all queued workers (call on server startup).
func (s *Service) RecoverFileIngestTasks(ctx context.Context) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE memory_file_ingest_tasks
		SET status = 'queued', stage = 'queued', progress = 0
		WHERE status = 'processing'
		  AND EXISTS (
			SELECT 1
			FROM memory_instances m
			JOIN resource_ownership io ON io.resource_type = 'memory_instance' AND io.resource_id = m.id
			WHERE m.id = memory_file_ingest_tasks.instance_id
			  AND m.user_id = memory_file_ingest_tasks.user_id
			  AND io.service_owner_id = m.user_id
			  AND io.owner_type = memory_file_ingest_tasks.owner_type
			  AND ((io.owner_type = 'organization' AND io.owner_organization_id = memory_file_ingest_tasks.owner_id)
			    OR (io.owner_type = 'user' AND io.owner_user_id = memory_file_ingest_tasks.owner_id))
		  )
		  AND ((owner_type = 'organization' AND object_key LIKE 'memory-uploads/organizations/' || owner_id::text || '/%')
		    OR (owner_type = 'user' AND object_key LIKE 'memory-uploads/' || user_id::text || '/%'))`)
	if err != nil {
		return err
	}
	rows, err := s.pool.Query(ctx, `
		SELECT t.id FROM memory_file_ingest_tasks t
		JOIN memory_instances m ON m.id=t.instance_id AND m.user_id=t.user_id
		JOIN resource_ownership io ON io.resource_type='memory_instance' AND io.resource_id=m.id AND io.service_owner_id=m.user_id AND io.owner_type=t.owner_type
		WHERE t.status='queued'
		  AND ((t.owner_type='organization' AND io.owner_organization_id=t.owner_id)
		    OR (t.owner_type='user' AND io.owner_user_id=t.owner_id))
		  AND EXISTS (
			SELECT 1
			FROM memory_stored_files f
			JOIN resource_ownership fo ON fo.resource_type='stored_file' AND fo.resource_id=f.id
			WHERE f.object_key=t.object_key AND f.user_id=t.user_id AND fo.service_owner_id=f.user_id
			  AND fo.owner_type=t.owner_type
			  AND ((fo.owner_type='organization' AND fo.owner_organization_id=t.owner_id AND f.object_key LIKE 'memory-uploads/organizations/' || t.owner_id::text || '/%')
			    OR (fo.owner_type='user' AND fo.owner_user_id=t.owner_id AND f.object_key LIKE 'memory-uploads/' || t.user_id::text || '/%'))
		  )
		ORDER BY t.created_at ASC`)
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
	if ctx.Err() != nil {
		return
	}
	ct, err := s.pool.Exec(ctx, `
		UPDATE memory_file_ingest_tasks
		SET status = 'processing', started_at = COALESCE(started_at, now()), stage = 'loading', progress = 0, error_message = NULL
		WHERE id=$1 AND status='queued' AND EXISTS (
			SELECT 1 FROM memory_instances m JOIN resource_ownership io ON io.resource_type='memory_instance' AND io.resource_id=m.id
			WHERE m.id=memory_file_ingest_tasks.instance_id AND m.user_id=memory_file_ingest_tasks.user_id AND io.service_owner_id=m.user_id
			  AND io.owner_type=memory_file_ingest_tasks.owner_type AND ((io.owner_type='organization' AND io.owner_organization_id=memory_file_ingest_tasks.owner_id) OR (io.owner_type='user' AND io.owner_user_id=memory_file_ingest_tasks.owner_id))
		) AND ((owner_type='organization' AND object_key LIKE 'memory-uploads/organizations/' || owner_id::text || '/%') OR (owner_type='user' AND object_key LIKE 'memory-uploads/' || user_id::text || '/%'))`, taskID)
	if err != nil {
		slog.Error(memoryFileIngestLogPrefix+" transition", "task_id", taskID, "err", err)
		return
	}
	if ct.RowsAffected() == 0 {
		return
	}
	if ctx.Err() != nil {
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
	var verified bool
	if err := s.pool.QueryRow(ctx, `
		SELECT EXISTS (
			SELECT 1 FROM memory_instances m JOIN resource_ownership io ON io.resource_type='memory_instance' AND io.resource_id=m.id
			WHERE m.id=$1 AND m.user_id=$2 AND io.service_owner_id=m.user_id AND io.owner_type=$3
			  AND (($3='organization' AND io.owner_organization_id=$4) OR ($3='user' AND io.owner_user_id=$4))
		)`, instanceID, userID, ownerType, ownerID).Scan(&verified); err != nil || !verified {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, "ingest task workspace ownership is invalid")
		return
	}
	serviceOwnerID := userID
	if ownerType == string(resource.OwnerOrganization) {
		if err := s.pool.QueryRow(ctx, `SELECT io.service_owner_id FROM memory_instances m JOIN resource_ownership io ON io.resource_type='memory_instance' AND io.resource_id=m.id AND io.owner_type='organization' AND io.owner_organization_id=$2 WHERE m.id=$1 AND m.user_id=io.service_owner_id`, instanceID, ownerID).Scan(&serviceOwnerID); err != nil {
			s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, "organization instance is unavailable")
			return
		}
	}
	if userID != serviceOwnerID || (ownerType == string(resource.OwnerOrganization) && !objectstore.ObjectKeyBelongsToOrganization(ownerID, objectKey)) {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, "ingest task workspace ownership is invalid")
		return
	}
	ownerScope := resource.Scope{OwnerType: resource.OwnerType(ownerType), OwnerID: ownerID, ActorID: actorID, ServiceOwnerID: serviceOwnerID, Role: "admin"}
	if ownerScope.OwnerType == resource.OwnerOrganization {
		ctx = resource.WithScope(ctx, ownerScope)
	}
	ctx = billing.WithIngestTask(ctx, taskID)

	if s.obj == nil || !s.obj.IsActive(ctx) {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, "object storage is not configured")
		return
	}
	if _, err := s.Get(ctx, userID, instanceID); err != nil {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, "instance is not available")
		return
	}
	if !objectKeyAllowedForWorkspace(ctx, userID, instanceID, objectKey) {
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, "invalid object key")
		return
	}
	s.updateIngestTaskStage(ctx, &taskID, "downloading")
	body, err := s.obj.GetObject(ctx, objectKey)
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, err.Error())
		return
	}

	key := objectKey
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
		if ctx.Err() != nil {
			return
		}
		s.failIngestTaskWithMeta(ctx, taskID, userID, instanceID, err.Error())
		return
	}

	s.updateIngestTaskStage(ctx, &taskID, "finalizing")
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
	if ctx.Err() != nil {
		return
	}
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
	if ctx.Err() != nil {
		return
	}
	s.failIngestTask(ctx, taskID, msg)
	if _, ok := resource.ScopeFromContext(ctx); !ok {
		var ownerType string
		var ownerID, actorID uuid.UUID
		if err := s.pool.QueryRow(ctx, `SELECT owner_type, owner_id, COALESCE(actor_user_id, user_id) FROM memory_file_ingest_tasks WHERE id = $1 AND user_id = $2`, taskID, userID).Scan(&ownerType, &ownerID, &actorID); err != nil {
			return
		}
		if ownerType == string(resource.OwnerOrganization) {
			var serviceOwnerID uuid.UUID
			if err := s.pool.QueryRow(ctx, `SELECT service_owner_id FROM resource_ownership WHERE resource_type='memory_instance' AND resource_id=$1 AND owner_type='organization' AND owner_organization_id=$2`, instanceID, ownerID).Scan(&serviceOwnerID); err != nil {
				return
			}
			ctx = resource.WithScope(ctx, resource.Scope{OwnerType: resource.OwnerOrganization, OwnerID: ownerID, ActorID: actorID, ServiceOwnerID: serviceOwnerID, Role: "admin"})
		} else if ownerType != string(resource.OwnerUser) || ownerID != userID {
			return
		}
	}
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
