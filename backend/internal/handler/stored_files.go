package handler

import (
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/memory"
	"github.com/n8node/maas/backend/internal/objectstore"
	"github.com/n8node/maas/backend/internal/resource"
)

// StoredFiles handles user-scoped file library (memory_stored_files + S3 originals).
type StoredFiles struct {
	svc *memory.Service
}

func NewStoredFiles(svc *memory.Service) *StoredFiles {
	return &StoredFiles{svc: svc}
}

// Overview is GET /files/overview — counts and breakdowns for dashboard.
func (h *StoredFiles) Overview(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	o, err := h.svc.StoredFilesOverview(r.Context(), p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": o})
}

// List is GET /files — paginated list.
func (h *StoredFiles) List(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	sort := strings.TrimSpace(r.URL.Query().Get("sort"))
	if sort == "" {
		sort = "newest"
	}
	limit, _ := strconv.Atoi(r.URL.Query().Get("per_page"))
	if limit < 1 {
		limit = 20
	}
	if limit > 100 {
		limit = 100
	}
	page, _ := strconv.Atoi(r.URL.Query().Get("page"))
	if page < 1 {
		page = 1
	}
	off := (page - 1) * limit

	var inst *uuid.UUID
	if s := strings.TrimSpace(r.URL.Query().Get("instance_id")); s != "" {
		id, err := uuid.Parse(s)
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid instance_id")
			return
		}
		inst = &id
	}

	list, total, err := h.svc.ListStoredFiles(r.Context(), p.UserID, inst, q, sort, strings.TrimSpace(r.URL.Query().Get("category")), limit, off)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, f := range list {
		out = append(out, storedFileToJSON(f))
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"files": out,
			"meta": map[string]any{
				"total":    total,
				"page":     page,
				"per_page": limit,
			},
		},
	})
}

func storedFileToJSON(f memory.StoredFile) map[string]any {
	status := "attached"
	if f.AttachedCount == 0 {
		status = "stored"
	} else if f.RagSourceID != nil || f.WikiSourceID != nil {
		status = "indexed"
	}
	var sourceShort string
	if f.RagSourceID != nil {
		sourceShort = f.RagSourceID.String()
	} else if f.WikiSourceID != nil {
		sourceShort = f.WikiSourceID.String()
	} else {
		sourceShort = f.ID.String()
	}
	tokens := any(nil)
	if f.RagTokensTotal != nil {
		tokens = *f.RagTokensTotal
	}
	attachments := make([]map[string]any, 0, len(f.Attachments))
	for _, a := range f.Attachments {
		attachments = append(attachments, map[string]any{
			"instance_id":    a.InstanceID.String(),
			"instance_name":  a.InstanceName,
			"memory_type":    a.MemoryType,
			"rag_source_id":  nullableUUID(a.RagSourceID),
			"wiki_source_id": nullableUUID(a.WikiSourceID),
		})
	}
	return map[string]any{
		"id":                f.ID.String(),
		"instance_id":       nullableUUID(f.InstanceID),
		"instance_name":     f.InstanceName,
		"memory_type":       f.MemoryType,
		"filename":          f.Filename,
		"mime_type":         f.MimeType,
		"format":            memory.FormatStoredFileKind(f.MimeType, f.Filename),
		"byte_size":         f.ByteSize,
		"object_key":        f.ObjectKey,
		"uploaded_by":       nullableUUID(f.UploadedBy),
		"rag_source_id":     nullableUUID(f.RagSourceID),
		"wiki_source_id":    nullableUUID(f.WikiSourceID),
		"primary_source_id": sourceShort,
		"tokens_rag_total":  tokens,
		"attached_count":    f.AttachedCount,
		"attachments":       attachments,
		"status":            status,
		"converter":         "Built-in extraction",
		"created_at":        f.CreatedAt.UTC().Format(timeRFC3339Milli),
	}
}

func nullableUUID(u *uuid.UUID) any {
	if u == nil {
		return nil
	}
	return u.String()
}

type libraryUploadPresignBody struct {
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	ByteSize    int64  `json:"byte_size"`
}

func mergeUploadHeaders(headers map[string]string, name, value string) map[string]string {
	out := make(map[string]string, len(headers)+1)
	for key, headerValue := range headers {
		out[key] = headerValue
	}
	out[name] = value
	return out
}

// UploadPresign is POST /files/upload/presign for library-only uploads.
func (h *StoredFiles) UploadPresign(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body libraryUploadPresignBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	key, uploadTicket, hdr, err := h.svc.LibraryUploadPresign(r.Context(), p.UserID, body.Filename, body.ContentType, body.ByteSize)
	if errors.Is(err, memory.ErrObjectStorageUnavailable) {
		WriteError(w, http.StatusBadRequest, "STORAGE_NOT_CONFIGURED", "direct browser upload is unavailable; ask the operator to configure object storage")
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"object_key":  key,
		"upload_url":  "/api/v1/files/upload/relay",
		"headers":     mergeUploadHeaders(hdr, "X-Upload-Ticket", uploadTicket),
		"expires_sec": 900,
	}})
}

func (h *StoredFiles) UploadRelay(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	if r.ContentLength < 1 || r.ContentLength > int64(objectstore.MaxIngestFileBytes) {
		WriteError(w, http.StatusRequestEntityTooLarge, "UPLOAD_SIZE_INVALID", "file must be between 1 byte and 32 MiB")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, int64(objectstore.MaxIngestFileBytes))
	err := h.svc.UploadFileWithTicket(r.Context(), p.UserID, r.Header.Get("X-Upload-Ticket"), "library_file", uuid.Nil, r.Body, r.ContentLength)
	if errors.Is(err, memory.ErrInvalidUploadSize) {
		WriteError(w, http.StatusBadRequest, "UPLOAD_SIZE_INVALID", err.Error())
		return
	}
	if errors.Is(err, objectstore.ErrInvalidUploadTicket) {
		WriteError(w, http.StatusForbidden, "UPLOAD_NOT_AUTHORIZED", "upload ticket is invalid, expired, or belongs to another workspace")
		return
	}
	if errors.Is(err, memory.ErrObjectStorageUnavailable) {
		WriteError(w, http.StatusServiceUnavailable, "STORAGE_NOT_CONFIGURED", "object storage is unavailable")
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadGateway, "STORAGE_UPLOAD_FAILED", "could not upload file to object storage")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type libraryUploadCompleteBody struct {
	ObjectKey string `json:"object_key"`
	Filename  string `json:"filename"`
	MimeType  string `json:"mime_type"`
}

// UploadComplete is POST /files/upload/complete for library-only uploads.
func (h *StoredFiles) UploadComplete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body libraryUploadCompleteBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	id, err := h.svc.LibraryUploadComplete(r.Context(), p.UserID, strings.TrimSpace(body.ObjectKey), strings.TrimSpace(body.Filename), strings.TrimSpace(body.MimeType))
	if errors.Is(err, memory.ErrObjectStorageUnavailable) {
		WriteError(w, http.StatusBadRequest, "STORAGE_NOT_CONFIGURED", "direct browser upload is unavailable; ask the operator to configure object storage")
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"file_id": id.String(),
		"status":  "uploaded",
	}})
}

type attachStoredFileBody struct {
	InstanceID string  `json:"instance_id"`
	UserID     *string `json:"user_id"`
}

// Attach is POST /files/{id}/attach — attach a library file to an instance.
func (h *StoredFiles) Attach(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	fileID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var body attachStoredFileBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	instID, err := uuid.Parse(strings.TrimSpace(body.InstanceID))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid instance_id")
		return
	}
	if scope, ok := resource.ScopeFromContext(r.Context()); ok && scope.OwnerType == resource.OwnerOrganization {
		if err := h.svc.AuthorizeOrganizationInstance(r.Context(), p.UserID, instID, false); err != nil {
			if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
				writeOrganizationPermissionError(w, err)
			} else if errors.Is(err, memory.ErrNotFound) {
				WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
			} else {
				WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
			}
			return
		}
	}
	res, reused, err := h.svc.AttachStoredFileToInstance(r.Context(), p.UserID, fileID, instID, body.UserID)
	if errors.Is(err, memory.ErrOrganizationBillingUnavailable) {
		WriteError(w, http.StatusPaymentRequired, "ORGANIZATION_BILLING_UNAVAILABLE", err.Error())
		return
	}
	if writeOrganizationPermissionError(w, err) {
		return
	}
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "file or instance not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"reused_vectors":      reused,
		"source_id":           res.SourceID.String(),
		"chunks_added":        res.ChunksAdded,
		"tokens_consumed":     res.TokensConsumed,
		"embedding_model":     res.EmbeddingModel,
		"wiki_concepts_added": res.WikiConceptsAdded,
	}})
}

const timeRFC3339Milli = "2006-01-02T15:04:05.000Z07:00"

// Delete is DELETE /files/{id}
func (h *StoredFiles) Delete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	if err := h.svc.DeleteStoredFile(r.Context(), p.UserID, id); errors.Is(err, memory.ErrOrganizationPermissionDenied) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	} else if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "file not found")
		return
	} else if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// DownloadURL is GET /files/{id}/download-url
func (h *StoredFiles) DownloadURL(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	url, err := h.svc.PresignStoredFileDownload(r.Context(), p.UserID, id)
	if errors.Is(err, memory.ErrObjectStorageUnavailable) {
		WriteError(w, http.StatusBadRequest, "STORAGE_NOT_CONFIGURED", "download requires configured object storage")
		return
	}
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "file not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"url":         url,
		"expires_sec": 900,
	}})
}

// BulkDelete is POST /files/bulk-delete { "ids": ["..."] }
func (h *StoredFiles) BulkDelete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body struct {
		IDs []string `json:"ids"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	var deleted int
	var firstErr string
	for _, sid := range body.IDs {
		id, err := uuid.Parse(strings.TrimSpace(sid))
		if err != nil {
			continue
		}
		if err := h.svc.DeleteStoredFile(r.Context(), p.UserID, id); err == nil {
			deleted++
		} else if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		} else if firstErr == "" && !errors.Is(err, memory.ErrNotFound) {
			firstErr = err.Error()
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"deleted": deleted,
		"error":   firstErr,
	}})
}

func fileIngestTaskToJSON(t memory.FileIngestTask) map[string]any {
	m := map[string]any{
		"id":            t.ID.String(),
		"owner_type":    t.OwnerType,
		"owner_id":      t.OwnerID.String(),
		"instance_id":   t.InstanceID.String(),
		"instance_name": t.InstanceName,
		"memory_type":   t.MemoryType,
		"object_key":    t.ObjectKey,
		"uploaded_by":   t.ActorID.String(),
		"created_by":    t.ActorID.String(),
		"initiated_by":  t.ActorEmail,
		"created_at":    t.CreatedAt.UTC().Format(timeRFC3339Milli),
		"filename":      t.Filename,
		"mime_type":     t.MimeType,
		"byte_size":     t.ByteSize,
		"status":        t.Status,
		"progress":      t.Progress,
		"stage":         t.Stage,
		"error_message": t.ErrorMessage,
		"started_at":    nil,
		"completed_at":  nil,
		"result":        nil,
		"user_id":       nil,
	}
	if t.ScopeUserID != nil {
		m["user_id"] = *t.ScopeUserID
	}
	if t.StartedAt != nil {
		m["started_at"] = t.StartedAt.UTC().Format(timeRFC3339Milli)
	}
	if t.CompletedAt != nil {
		m["completed_at"] = t.CompletedAt.UTC().Format(timeRFC3339Milli)
	}
	if len(t.Result) > 0 {
		var raw any
		if err := json.Unmarshal(t.Result, &raw); err == nil {
			m["result"] = raw
		}
	}
	return m
}

// IngestTasksList is GET /files/ingest-tasks?active=1 — for dashboard polling.
func (h *StoredFiles) IngestTasksList(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	activeRaw := strings.TrimSpace(r.URL.Query().Get("active"))
	var activeOnly *bool
	switch {
	case activeRaw == "", strings.EqualFold(activeRaw, "all"):
		activeOnly = nil
	case activeRaw == "1", strings.EqualFold(activeRaw, "true"):
		v := true
		activeOnly = &v
	case activeRaw == "0", strings.EqualFold(activeRaw, "false"):
		v := false
		activeOnly = &v
	default:
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "active must be 1, 0, true, false, all, or empty")
		return
	}
	status := strings.ToLower(strings.TrimSpace(r.URL.Query().Get("status")))
	search := strings.TrimSpace(r.URL.Query().Get("search"))
	limit, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("limit")))
	list, err := h.svc.ListFileIngestTasks(r.Context(), p.UserID, memory.FileIngestTaskListFilter{
		Limit:  limit,
		Active: activeOnly,
		Status: status,
		Search: search,
	})
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "invalid status") {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid status")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, t := range list {
		out = append(out, fileIngestTaskToJSON(t))
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"tasks": out}})
}

// IngestTaskGet is GET /files/ingest-tasks/{taskId}.
func (h *StoredFiles) IngestTaskGet(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "taskId")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid task id")
		return
	}
	t, err := h.svc.GetFileIngestTask(r.Context(), p.UserID, id)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "task not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": fileIngestTaskToJSON(t)})
}

// IngestTaskCancel is POST /files/ingest-tasks/{taskId}/cancel.
func (h *StoredFiles) IngestTaskCancel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "taskId")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid task id")
		return
	}
	if err := h.svc.CancelFileIngestTask(r.Context(), p.UserID, id); errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "task not found")
		return
	} else if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "cannot be cancelled") {
			WriteError(w, http.StatusConflict, "INVALID_STATE", err.Error())
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	t, err := h.svc.GetFileIngestTask(r.Context(), p.UserID, id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": fileIngestTaskToJSON(t)})
}

// IngestTaskRetry is POST /files/ingest-tasks/{taskId}/retry.
func (h *StoredFiles) IngestTaskRetry(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	id, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "taskId")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid task id")
		return
	}
	t, err := h.svc.RetryFileIngestTask(r.Context(), p.UserID, id)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "task not found")
		return
	}
	if err != nil {
		if strings.Contains(strings.ToLower(err.Error()), "allowed only for failed or cancelled") {
			WriteError(w, http.StatusConflict, "INVALID_STATE", err.Error())
			return
		}
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": fileIngestTaskToJSON(t)})
}
