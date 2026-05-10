package handler

import (
	"encoding/json"
	"net/http"

	"github.com/n8node/maas/backend/internal/objectstore"
)

// StorageS3Get returns masked S3 settings for superadmin UI.
func (a *Admin) StorageS3Get(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	if a.s3store == nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "object storage client not initialized")
		return
	}
	dto, err := a.s3store.GetAdminDTO(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to load storage settings")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": dto})
}

// StorageS3Patch updates S3 settings (secret optional — omit or empty keeps previous).
func (a *Admin) StorageS3Patch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	if a.s3store == nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "object storage client not initialized")
		return
	}
	var patch objectstore.AdminPatchDTO
	if err := json.NewDecoder(r.Body).Decode(&patch); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	if err := a.s3store.PatchAdmin(r.Context(), patch); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	adminID := adminFromReq(r)
	_ = a.audit.Log(r.Context(), adminID, "storage.s3.patch", nil, map[string]any{"updated": true})
	dto, err := a.s3store.GetAdminDTO(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to load storage settings")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": dto})
}

// StorageS3Test runs HeadBucket with saved credentials.
func (a *Admin) StorageS3Test(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	if a.s3store == nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "object storage client not initialized")
		return
	}
	if err := a.s3store.HeadBucket(r.Context()); err != nil {
		WriteError(w, http.StatusBadRequest, "STORAGE_TEST_FAILED", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}

// StorageS3CorsHints returns example CORS XML origins for dashboard uploads.
func (a *Admin) StorageS3CorsHints(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	origins := []string{
		"https://mnemoniqa.com",
		"https://www.mnemoniqa.com",
		"http://localhost:3000",
		"http://127.0.0.1:3000",
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"allowed_origins": origins,
			"cors_xml": `<CORSConfiguration>
  <CORSRule>
    <AllowedOrigin>https://mnemoniqa.com</AllowedOrigin>
    <AllowedOrigin>https://www.mnemoniqa.com</AllowedOrigin>
    <AllowedOrigin>http://localhost:3000</AllowedOrigin>
    <AllowedOrigin>http://127.0.0.1:3000</AllowedOrigin>
    <AllowedMethod>GET</AllowedMethod>
    <AllowedMethod>PUT</AllowedMethod>
    <AllowedMethod>POST</AllowedMethod>
    <AllowedMethod>DELETE</AllowedMethod>
    <AllowedMethod>HEAD</AllowedMethod>
    <AllowedHeader>*</AllowedHeader>
    <ExposeHeader>ETag</ExposeHeader>
  </CORSRule>
</CORSConfiguration>`,
		},
	})
}
