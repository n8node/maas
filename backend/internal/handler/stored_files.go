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
	status := "indexed"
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
	return map[string]any{
		"id":                 f.ID.String(),
		"instance_id":        f.InstanceID.String(),
		"instance_name":      f.InstanceName,
		"memory_type":        f.MemoryType,
		"filename":           f.Filename,
		"mime_type":          f.MimeType,
		"format":             memory.FormatStoredFileKind(f.MimeType, f.Filename),
		"byte_size":          f.ByteSize,
		"object_key":         f.ObjectKey,
		"rag_source_id":      nullableUUID(f.RagSourceID),
		"wiki_source_id":     nullableUUID(f.WikiSourceID),
		"primary_source_id":  sourceShort,
		"tokens_rag_total":   tokens,
		"status":             status,
		"converter":          "Built-in extraction",
		"created_at":         f.CreatedAt.UTC().Format(timeRFC3339Milli),
	}
}

func nullableUUID(u *uuid.UUID) any {
	if u == nil {
		return nil
	}
	return u.String()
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
	if err := h.svc.DeleteStoredFile(r.Context(), p.UserID, id); errors.Is(err, memory.ErrNotFound) {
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
		} else if firstErr == "" && !errors.Is(err, memory.ErrNotFound) {
			firstErr = err.Error()
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"deleted": deleted,
		"error":   firstErr,
	}})
}
