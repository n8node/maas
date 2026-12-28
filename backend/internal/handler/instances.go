package handler

import (
	"encoding/json"
	"errors"
	"io"
	"mime"
	"net/http"
	"path/filepath"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/memory"
	"github.com/n8node/maas/backend/internal/models"
	"github.com/n8node/maas/backend/internal/objectstore"
	"github.com/n8node/maas/backend/internal/resource"
)

type Instances struct {
	svc *memory.Service
}

func NewInstances(svc *memory.Service) *Instances {
	return &Instances{svc: svc}
}

func writeOrganizationPermissionError(w http.ResponseWriter, err error) bool {
	if !errors.Is(err, memory.ErrOrganizationPermissionDenied) {
		return false
	}
	WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
	return true
}

// List godoc
// @Summary List memory instances
// @Tags instances
// @Security BearerAuth
// @Produce json
// @Success 200 {object} InstancesListResponse
// @Failure 401 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /instances [get]
func (h *Instances) List(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	list, err := h.svc.List(r.Context(), p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, m := range list {
		out = append(out, memory.InstanceToJSON(m))
	}
	scope, _ := resource.ScopeFromContext(r.Context())
	canManage := scope.OwnerType != resource.OwnerOrganization || scope.Role == "owner" || scope.Role == "admin"
	workspace := map[string]any{
		"type":              string(scope.OwnerType),
		"id":                scope.OwnerID.String(),
		"role":              scope.Role,
		"can_manage":        canManage,
		"can_create":        canManage,
		"billing_available": scope.OwnerType != resource.OwnerOrganization,
	}
	if scope.OwnerType == resource.OwnerOrganization {
		plan, planErr := h.svc.WorkspacePlan(r.Context(), scope.ServiceOwnerID)
		if planErr != nil && !errors.Is(planErr, billing.ErrOrganizationBillingUnavailable) {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load organization plan entitlements")
			return
		}
		if planErr == nil && plan != nil {
			workspace["billing_available"] = true
		}
		if errors.Is(planErr, billing.ErrOrganizationBillingUnavailable) {
			workspace["billing_available"] = false
			workspace["can_create"] = false
		}
		if plan != nil {
			workspace["plan"] = map[string]any{
				"name": plan.Name, "max_instances": plan.MaxInstances,
				"max_storage_mb":       plan.MaxStorageMB,
				"allowed_memory_types": plan.AllowedMemoryTypes,
				"gardener_enabled":     plan.GardenerEnabled,
				"reflective_enabled":   plan.ReflectiveEnabled,
				"bi_temporal_enabled":  plan.BiTemporalEnabled,
			}
			workspace["plan_name"] = plan.Name
			workspace["plan_slug"] = plan.Slug
			if summary, summaryErr := h.svc.WorkspaceBillingSummary(r.Context(), scope.ServiceOwnerID); summaryErr == nil && summary.Subscription != nil {
				workspace["current_period_end"] = summary.Subscription.CurrentPeriodEnd.UTC().Format(time.RFC3339Nano)
			}
			active := 0
			for _, instance := range list {
				if instance.Status == "active" {
					active++
				}
			}
			if plan.MaxInstances < 100000 && active >= plan.MaxInstances {
				workspace["can_create"] = false
			}
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"instances": out, "workspace": workspace}})
}

type createBody struct {
	Name       string         `json:"name"`
	MemoryType string         `json:"memory_type"`
	Config     map[string]any `json:"config"`
}

// Create godoc
// @Summary Create memory instance
// @Tags instances
// @Security BearerAuth
// @Accept json
// @Produce json
// @Param request body createBody true "Create instance payload"
// @Success 201 {object} InstanceCreateResponse
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 403 {object} ErrorResponse
// @Router /instances [post]
func (h *Instances) Create(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body createBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	id, err := h.svc.Create(r.Context(), p.UserID, memory.CreateInput{
		Name: body.Name, MemoryType: body.MemoryType, Config: body.Config,
	})
	if errors.Is(err, memory.ErrLimitReached) {
		WriteError(w, http.StatusForbidden, "LIMIT_REACHED", err.Error())
		return
	}
	if errors.Is(err, memory.ErrInvalidType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if writeOrganizationPermissionError(w, err) {
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"id": id.String()}})
}

// Get godoc
// @Summary Get memory instance
// @Tags instances
// @Security BearerAuth
// @Produce json
// @Param id path string true "Instance ID"
// @Success 200 {object} InstanceGetResponse
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 404 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /instances/{id} [get]
func (h *Instances) Get(w http.ResponseWriter, r *http.Request) {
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
	m, err := h.svc.Get(r.Context(), p.UserID, id)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"instance": memory.InstanceToJSON(*m)}})
}

type patchBody struct {
	Name   *string        `json:"name"`
	Status *string        `json:"status"`
	Config map[string]any `json:"config"`
}

// Patch godoc
// @Summary Update memory instance
// @Tags instances
// @Security BearerAuth
// @Accept json
// @Param id path string true "Instance ID"
// @Param request body patchBody true "Patch instance payload"
// @Success 204 {string} string "No Content"
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 404 {object} ErrorResponse
// @Router /instances/{id} [patch]
func (h *Instances) Patch(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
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
	var body patchBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	err = h.svc.Patch(r.Context(), p.UserID, id, memory.PatchInput{
		Name: body.Name, Status: body.Status, Config: body.Config,
	})
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if writeOrganizationPermissionError(w, err) {
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// GraphPlatformExtractPrompt returns the platform graph ingest system prompt for read-only display in the dashboard.
func (h *Instances) GraphPlatformExtractPrompt(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	if _, ok := auth.PrincipalFromContext(r.Context()); !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	effective, def := h.svc.PlatformGraphExtractPrompt(r.Context())
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"system_prompt":         effective,
			"default_system_prompt": def,
		},
	})
}

// Delete godoc
// @Summary Delete memory instance
// @Tags instances
// @Security BearerAuth
// @Param id path string true "Instance ID"
// @Success 204 {string} string "No Content"
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 404 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /instances/{id} [delete]
func (h *Instances) Delete(w http.ResponseWriter, r *http.Request) {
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
	err = h.svc.Delete(r.Context(), p.UserID, id)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if writeOrganizationPermissionError(w, err) {
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type ingestBody struct {
	Text          string   `json:"text"`
	UserID        *string  `json:"user_id"`
	SessionID     *string  `json:"session_id"`
	ValidFrom     *string  `json:"valid_from"`
	ValidUntil    *string  `json:"valid_until"`
	SourceLabel   string   `json:"source_label"`
	SourceTitle   string   `json:"source_title"`
	Consent       *bool    `json:"consent"`
	ReactionState *string  `json:"reaction_state"`
	Epistemic     *string  `json:"epistemic"`
	Intensity     *float64 `json:"intensity"`
	Valence       *string  `json:"valence"`
	Concepts      []struct {
		Title       string `json:"title"`
		Description string `json:"description"`
	} `json:"concepts"`
}

// Ingest godoc
// @Summary Ingest text into memory instance
// @Tags instances
// @Security BearerAuth
// @Accept json
// @Produce json
// @Param id path string true "Instance ID"
// @Param request body ingestBody true "Ingest payload"
// @Success 200 {object} IngestResponse
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 402 {object} ErrorResponse
// @Failure 404 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /instances/{id}/ingest [post]
func (h *Instances) Ingest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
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
	var body ingestBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	concepts := make([]memory.WikiConceptInput, 0, len(body.Concepts))
	for _, c := range body.Concepts {
		concepts = append(concepts, memory.WikiConceptInput{Title: c.Title, Description: c.Description})
	}
	validFrom, err := parseOptionalTimestamp(body.ValidFrom)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid valid_from timestamp")
		return
	}
	validUntil, err := parseOptionalTimestamp(body.ValidUntil)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid valid_until timestamp")
		return
	}
	res, err := h.svc.Ingest(r.Context(), p.UserID, id, memory.IngestInput{
		Text:          body.Text,
		UserScope:     body.UserID,
		SessionScope:  body.SessionID,
		ValidFrom:     validFrom,
		ValidUntil:    validUntil,
		SourceLabel:   body.SourceLabel,
		SourceTitle:   body.SourceTitle,
		Concepts:      concepts,
		Consent:       body.Consent,
		ReactionState: body.ReactionState,
		Epistemic:     body.Epistemic,
		Intensity:     body.Intensity,
		Valence:       body.Valence,
	})
	if errors.Is(err, billing.ErrTokensExhausted) {
		WriteError(w, http.StatusPaymentRequired, "TOKENS_EXHAUSTED", "insufficient tokens")
		return
	}
	if writeOrganizationPermissionError(w, err) {
		return
	}
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if errors.Is(err, memory.ErrEmptyContent) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if errors.Is(err, memory.ErrInvalidType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		em := strings.ToLower(err.Error())
		if strings.Contains(em, "consent required") || strings.Contains(em, "invalid reaction_state") {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"chunks_added":          res.ChunksAdded,
			"tokens_consumed":       res.TokensConsumed,
			"wiki_concepts_added":   res.WikiConceptsAdded,
			"wiki_extraction_note":  res.WikiExtractionNote,
			"graph_entities_added":  res.GraphEntitiesAdded,
			"graph_relations_added": res.GraphRelationsAdded,
			"graph_extraction_note": res.GraphExtractionNote,
		},
	})
}

type queryBody struct {
	Query      string  `json:"query"`
	TopK       int     `json:"top_k"`
	UserID     *string `json:"user_id"`
	SessionID  *string `json:"session_id"`
	AsOf       *string `json:"as_of"`
	Synthesize *bool   `json:"synthesize"` // omit or true = LLM answer when configured; false = citations only
}

// Query godoc
// @Summary Query memory instance
// @Tags instances
// @Security BearerAuth
// @Accept json
// @Produce json
// @Param id path string true "Instance ID"
// @Param request body queryBody true "Query payload"
// @Success 200 {object} QueryResponse
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 402 {object} ErrorResponse
// @Failure 404 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /instances/{id}/query [post]
func (h *Instances) Query(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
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
	var body queryBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	asOf, err := parseOptionalTimestamp(body.AsOf)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid as_of timestamp")
		return
	}
	res, err := h.svc.Query(r.Context(), p.UserID, id, memory.QueryInput{
		Query:        body.Query,
		TopK:         body.TopK,
		UserScope:    body.UserID,
		SessionScope: body.SessionID,
		AsOf:         asOf,
		Synthesize:   body.Synthesize,
	})
	if errors.Is(err, billing.ErrTokensExhausted) {
		WriteError(w, http.StatusPaymentRequired, "TOKENS_EXHAUSTED", "insufficient tokens")
		return
	}
	if writeOrganizationPermissionError(w, err) {
		return
	}
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if errors.Is(err, memory.ErrEmptyQuery) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if errors.Is(err, memory.ErrInvalidType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	data := map[string]any{
		"message":     res.Message,
		"citations":   res.Citations,
		"tokens_used": res.TokensUsed,
		"synthesized": res.Synthesized,
	}
	if len(res.WikiRelatedConcepts) > 0 {
		data["wiki_related_concepts"] = res.WikiRelatedConcepts
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": data})
}

func (h *Instances) EpisodicStats(w http.ResponseWriter, r *http.Request) {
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
	inst, err := h.svc.Get(r.Context(), p.UserID, id)
	if err != nil {
		if errors.Is(err, memory.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	if inst.MemoryType != "episodic" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "operation requires episodic memory instance")
		return
	}
	stats, err := h.svc.EpisodicStats(r.Context(), p.UserID, id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": stats})
}

func (h *Instances) ReflectiveStats(w http.ResponseWriter, r *http.Request) {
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
	inst, err := h.svc.Get(r.Context(), p.UserID, id)
	if err != nil {
		if errors.Is(err, memory.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	if inst.MemoryType != "reflective" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "operation requires reflective memory instance")
		return
	}
	stats, err := h.svc.ReflectiveStats(r.Context(), p.UserID, id)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": stats})
}

func (h *Instances) ListReflectiveReactions(w http.ResponseWriter, r *http.Request) {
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
	var userScope *string
	if v := strings.TrimSpace(r.URL.Query().Get("user_id")); v != "" {
		userScope = &v
	}
	limit := 100
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = n
		}
	}
	inst, err := h.svc.Get(r.Context(), p.UserID, id)
	if err != nil {
		if errors.Is(err, memory.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	if inst.MemoryType != "reflective" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "operation requires reflective memory instance")
		return
	}
	list, err := h.svc.ListReflectiveReactions(r.Context(), p.UserID, id, userScope, limit)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"reactions": list}})
}

func (h *Instances) ListReflectivePatterns(w http.ResponseWriter, r *http.Request) {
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
	limit := 50
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = n
		}
	}
	inst, err := h.svc.Get(r.Context(), p.UserID, id)
	if err != nil {
		if errors.Is(err, memory.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	if inst.MemoryType != "reflective" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "operation requires reflective memory instance")
		return
	}
	list, err := h.svc.ListReflectivePatterns(r.Context(), p.UserID, id, limit)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"patterns": list}})
}

func (h *Instances) ListReflectiveTensions(w http.ResponseWriter, r *http.Request) {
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
	limit := 50
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = n
		}
	}
	inst, err := h.svc.Get(r.Context(), p.UserID, id)
	if err != nil {
		if errors.Is(err, memory.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	if inst.MemoryType != "reflective" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "operation requires reflective memory instance")
		return
	}
	list, err := h.svc.ListReflectiveTensions(r.Context(), p.UserID, id, limit)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"tensions": list}})
}

func (h *Instances) ListReflectiveActionLog(w http.ResponseWriter, r *http.Request) {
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
	limit := 100
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = n
		}
	}
	inst, err := h.svc.Get(r.Context(), p.UserID, id)
	if err != nil {
		if errors.Is(err, memory.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	if inst.MemoryType != "reflective" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "operation requires reflective memory instance")
		return
	}
	list, err := h.svc.ListReflectiveActionLog(r.Context(), p.UserID, id, limit)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"entries": list}})
}

func (h *Instances) ListEpisodicEpisodes(w http.ResponseWriter, r *http.Request) {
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
	var userScope *string
	if v := strings.TrimSpace(r.URL.Query().Get("user_id")); v != "" {
		userScope = &v
	}
	limit := 100
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = n
		}
	}
	inst, err := h.svc.Get(r.Context(), p.UserID, id)
	if err != nil {
		if errors.Is(err, memory.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	if inst.MemoryType != "episodic" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "operation requires episodic memory instance")
		return
	}
	list, err := h.svc.ListEpisodicEpisodes(r.Context(), p.UserID, id, userScope, limit)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"episodes": list}})
}

func (h *Instances) IngestFile(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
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
	if err := r.ParseMultipartForm(32 << 20); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_FORM", "multipart form required")
		return
	}
	fh, hdr, err := r.FormFile("file")
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "missing file field")
		return
	}
	defer fh.Close()
	body, err := io.ReadAll(fh)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "could not read file")
		return
	}
	filename := filepath.Base(hdr.Filename)
	if filename == "" || filename == "." {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid filename")
		return
	}
	mt := hdr.Header.Get("Content-Type")
	if s, _, err := mime.ParseMediaType(mt); err == nil && s != "" {
		mt = s
	}
	var userScope *string
	if v := r.FormValue("user_id"); v != "" {
		userScope = &v
	}
	res, err := h.svc.IngestFile(r.Context(), p.UserID, id, memory.FileIngestInput{
		Filename:  filename,
		MimeType:  mt,
		Body:      body,
		UserScope: userScope,
	})
	if errors.Is(err, memory.ErrEmbeddingsDisabled) {
		WriteError(w, http.StatusServiceUnavailable, "EMBEDDINGS_DISABLED", "configure embeddings and LLM API access on the server to ingest files with vectors")
		return
	}
	if errors.Is(err, billing.ErrTokensExhausted) {
		WriteError(w, http.StatusPaymentRequired, "TOKENS_EXHAUSTED", "insufficient tokens")
		return
	}
	if errors.Is(err, memory.ErrOrganizationBillingUnavailable) {
		WriteError(w, http.StatusPaymentRequired, "ORGANIZATION_BILLING_UNAVAILABLE", err.Error())
		return
	}
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if errors.Is(err, memory.ErrEmptyContent) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": fileIngestResultToJSON(res)})
}

type ingestFilePresignBody struct {
	Filename    string `json:"filename"`
	ContentType string `json:"content_type"`
	ByteSize    int64  `json:"byte_size"`
}

func (h *Instances) IngestFilePresign(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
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
	var body ingestFilePresignBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	key, uploadTicket, hdr, err := h.svc.IngestFilePresign(r.Context(), p.UserID, id, body.Filename, body.ContentType, body.ByteSize)
	if errors.Is(err, memory.ErrOrganizationBillingUnavailable) {
		WriteError(w, http.StatusPaymentRequired, "ORGANIZATION_BILLING_UNAVAILABLE", err.Error())
		return
	}
	if errors.Is(err, memory.ErrObjectStorageUnavailable) {
		WriteError(w, http.StatusBadRequest, "STORAGE_NOT_CONFIGURED", "direct browser upload is unavailable; use multipart ingest or ask the operator to configure object storage")
		return
	}
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"object_key":  key,
		"upload_url":  "/api/v1/instances/" + id.String() + "/ingest-file/upload",
		"headers":     mergeUploadHeaders(hdr, "X-Upload-Ticket", uploadTicket),
		"expires_sec": 900,
	}})
}

func (h *Instances) IngestFileUpload(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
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
	if r.ContentLength < 1 || r.ContentLength > int64(objectstore.MaxIngestFileBytes) {
		WriteError(w, http.StatusRequestEntityTooLarge, "UPLOAD_SIZE_INVALID", "file must be between 1 byte and 32 MiB")
		return
	}
	r.Body = http.MaxBytesReader(w, r.Body, int64(objectstore.MaxIngestFileBytes))
	err = h.svc.UploadFileWithTicket(r.Context(), p.UserID, r.Header.Get("X-Upload-Ticket"), "instance_file", id, r.Body, r.ContentLength)
	if errors.Is(err, memory.ErrInvalidUploadSize) {
		WriteError(w, http.StatusBadRequest, "UPLOAD_SIZE_INVALID", err.Error())
		return
	}
	if errors.Is(err, objectstore.ErrInvalidUploadTicket) || errors.Is(err, memory.ErrNotFound) {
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

type ingestFileCompleteBody struct {
	ObjectKey string  `json:"object_key"`
	Filename  string  `json:"filename"`
	MimeType  string  `json:"mime_type"`
	UserID    *string `json:"user_id"`
}

func (h *Instances) IngestFileComplete(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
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
	var body ingestFileCompleteBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	async := strings.TrimSpace(r.URL.Query().Get("async")) == "1" || strings.EqualFold(strings.TrimSpace(r.URL.Query().Get("async")), "true")
	if async {
		taskID, err := h.svc.EnqueueFileIngestAfterUpload(r.Context(), p.UserID, id, strings.TrimSpace(body.ObjectKey), strings.TrimSpace(body.Filename), strings.TrimSpace(body.MimeType), body.UserID)
		if errors.Is(err, memory.ErrOrganizationBillingUnavailable) {
			WriteError(w, http.StatusPaymentRequired, "ORGANIZATION_BILLING_UNAVAILABLE", err.Error())
			return
		}
		if errors.Is(err, memory.ErrObjectStorageUnavailable) {
			WriteError(w, http.StatusBadRequest, "STORAGE_NOT_CONFIGURED", "direct browser upload is unavailable; use multipart ingest or ask the operator to configure object storage")
			return
		}
		if errors.Is(err, memory.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
			return
		}
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
			return
		}
		WriteJSON(w, http.StatusAccepted, map[string]any{"data": map[string]any{
			"task_id": taskID.String(),
			"status":  "queued",
		}})
		return
	}
	res, err := h.svc.IngestFileComplete(r.Context(), p.UserID, id, strings.TrimSpace(body.ObjectKey), strings.TrimSpace(body.Filename), strings.TrimSpace(body.MimeType), body.UserID)
	if errors.Is(err, memory.ErrOrganizationBillingUnavailable) {
		WriteError(w, http.StatusPaymentRequired, "ORGANIZATION_BILLING_UNAVAILABLE", err.Error())
		return
	}
	if errors.Is(err, memory.ErrObjectStorageUnavailable) {
		WriteError(w, http.StatusBadRequest, "STORAGE_NOT_CONFIGURED", "direct browser upload is unavailable; use multipart ingest or ask the operator to configure object storage")
		return
	}
	if errors.Is(err, memory.ErrEmbeddingsDisabled) {
		WriteError(w, http.StatusServiceUnavailable, "EMBEDDINGS_DISABLED", "configure embeddings and LLM API access on the server to ingest files with vectors")
		return
	}
	if errors.Is(err, billing.ErrTokensExhausted) {
		WriteError(w, http.StatusPaymentRequired, "TOKENS_EXHAUSTED", "insufficient tokens")
		return
	}
	if errors.Is(err, memory.ErrOrganizationBillingUnavailable) {
		WriteError(w, http.StatusPaymentRequired, "ORGANIZATION_BILLING_UNAVAILABLE", err.Error())
		return
	}
	if writeOrganizationPermissionError(w, err) {
		return
	}
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if errors.Is(err, memory.ErrEmptyContent) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": fileIngestResultToJSON(res)})
}

func (h *Instances) ListSources(w http.ResponseWriter, r *http.Request) {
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
	list, err := h.svc.ListSources(r.Context(), p.UserID, id)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, s := range list {
		out = append(out, ragSourceToJSON(s))
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"sources": out}})
}

func (h *Instances) DeleteSource(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	iid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	sid, err := uuid.Parse(chi.URLParam(r, "sourceId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid source id")
		return
	}
	inst, err := h.svc.Get(r.Context(), p.UserID, iid)
	if err != nil {
		if errors.Is(err, memory.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
			return
		}
		if writeOrganizationPermissionError(w, err) {
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	switch strings.ToLower(strings.TrimSpace(inst.MemoryType)) {
	case "rag":
		err = h.svc.DeleteSource(r.Context(), p.UserID, iid, sid)
	case "wiki":
		err = h.svc.DeleteWikiSource(r.Context(), p.UserID, iid, sid)
	default:
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "sources can only be deleted for rag or wiki instances")
		return
	}
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "source not found")
		return
	}
	if errors.Is(err, memory.ErrInvalidType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if writeOrganizationPermissionError(w, err) {
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func ragSourceToJSON(s models.RAGSource) map[string]any {
	out := map[string]any{
		"id":              s.ID.String(),
		"instance_id":     s.InstanceID.String(),
		"filename":        s.Filename,
		"byte_size":       s.ByteSize,
		"mime_type":       s.MimeType,
		"embedding_model": s.EmbeddingModel,
		"tokens_total":    s.TokensTotal,
		"chunk_count":     s.ChunkCount,
		"created_at":      s.CreatedAt.UTC().Format(time.RFC3339Nano),
		"sync_status":     s.SyncStatus,
	}
	if s.ContentHash != nil {
		out["content_hash"] = *s.ContentHash
	}
	if s.ExternalKey != nil {
		out["external_key"] = *s.ExternalKey
	}
	if s.IndexedAt != nil {
		out["indexed_at"] = s.IndexedAt.UTC().Format(time.RFC3339Nano)
	}
	if s.ContentUpdatedAt != nil {
		out["content_updated_at"] = s.ContentUpdatedAt.UTC().Format(time.RFC3339Nano)
	}
	return out
}

type ragSyncSourceBody struct {
	ExternalKey string `json:"external_key"`
	Filename    string `json:"filename"`
	Content     string `json:"content"`
}

type ragSyncBody struct {
	Sources            []ragSyncSourceBody `json:"sources"`
	UserID             *string             `json:"user_id"`
	ReplaceMissing     bool                `json:"replace_missing"`
	DeleteExternalKeys []string            `json:"delete_external_keys"`
}

func (h *Instances) SyncSources(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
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
	var body ragSyncBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	items := make([]memory.RAGSyncSourceItem, 0, len(body.Sources))
	for _, s := range body.Sources {
		items = append(items, memory.RAGSyncSourceItem{
			ExternalKey: s.ExternalKey,
			Filename:    s.Filename,
			Content:     s.Content,
		})
	}
	out, err := h.svc.SyncRAGSources(r.Context(), p.UserID, id, memory.RAGSyncInput{
		Sources:            items,
		UserScope:          body.UserID,
		ReplaceMissing:     body.ReplaceMissing,
		DeleteExternalKeys: body.DeleteExternalKeys,
	})
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if errors.Is(err, memory.ErrInvalidType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "source sync is only available for RAG instances")
		return
	}
	if errors.Is(err, billing.ErrTokensExhausted) {
		WriteError(w, http.StatusPaymentRequired, "TOKENS_EXHAUSTED", "insufficient tokens")
		return
	}
	if errors.Is(err, memory.ErrOrganizationBillingUnavailable) {
		WriteError(w, http.StatusPaymentRequired, "ORGANIZATION_BILLING_UNAVAILABLE", err.Error())
		return
	}
	if writeOrganizationPermissionError(w, err) {
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	results := make([]map[string]any, 0, len(out.Results))
	for _, row := range out.Results {
		m := map[string]any{
			"external_key":    row.ExternalKey,
			"action":          row.Action,
			"chunks_added":    row.ChunksAdded,
			"tokens_consumed": row.TokensConsumed,
		}
		if row.SourceID != "" {
			m["source_id"] = row.SourceID
		}
		if row.Error != "" {
			m["error"] = row.Error
		}
		results = append(results, m)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{
		"results": results,
		"summary": map[string]any{
			"created":         out.Summary.Created,
			"updated":         out.Summary.Updated,
			"skipped":         out.Summary.Skipped,
			"deleted":         out.Summary.Deleted,
			"tokens_consumed": out.Summary.TokensConsumed,
		},
	}})
}

func fileIngestResultToJSON(res *memory.FileIngestResult) map[string]any {
	data := map[string]any{
		"source_id":            res.SourceID.String(),
		"chunks_added":         res.ChunksAdded,
		"tokens_consumed":      res.TokensConsumed,
		"embedding_model":      res.EmbeddingModel,
		"wiki_concepts_added":  res.WikiConceptsAdded,
		"wiki_extraction_note": res.WikiExtractionNote,
	}
	if res.SyncAction != "" {
		data["sync_action"] = res.SyncAction
	}
	if res.ExtractTokens > 0 {
		data["extract_tokens"] = res.ExtractTokens
	}
	return data
}

func (h *Instances) ListSourceChunks(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	iid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	sid, err := uuid.Parse(chi.URLParam(r, "sourceId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid source id")
		return
	}
	if _, err := h.svc.Get(r.Context(), p.UserID, iid); errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	} else if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	limit := 20
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n > 0 {
			limit = n
		}
	}
	offset := 0
	if v := r.URL.Query().Get("offset"); v != "" {
		if n, err := strconv.Atoi(v); err == nil && n >= 0 {
			offset = n
		}
	}
	rows, total, err := h.svc.ListChunksBySource(r.Context(), p.UserID, iid, sid, limit, offset)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "source not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	out := make([]map[string]any, 0, len(rows))
	for _, c := range rows {
		m := map[string]any{
			"id":             c.ID.String(),
			"content":        c.Content,
			"token_estimate": c.TokenEstimate,
			"created_at":     c.CreatedAt.UTC().Format(time.RFC3339Nano),
			"ordinal":        c.Ordinal,
		}
		if len(c.Embedding) > 0 {
			m["embedding"] = c.Embedding
		} else {
			m["embedding"] = nil
		}
		out = append(out, m)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"chunks": out, "total": total}})
}

func (h *Instances) DeleteChunk(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	iid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	cid, err := uuid.Parse(chi.URLParam(r, "chunkId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid chunk id")
		return
	}
	if _, err := h.svc.Get(r.Context(), p.UserID, iid); errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	} else if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	err = h.svc.DeleteChunk(r.Context(), p.UserID, iid, cid)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "chunk not found")
		return
	}
	if writeOrganizationPermissionError(w, err) {
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Instances) GraphStats(w http.ResponseWriter, r *http.Request) {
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
	st, err := h.svc.GraphStats(r.Context(), p.UserID, id)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if errors.Is(err, memory.ErrInvalidType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": st})
}

func (h *Instances) GraphEntities(w http.ResponseWriter, r *http.Request) {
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
	limit := 100
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			limit = n
		}
	}
	rows, err := h.svc.GraphListEntities(r.Context(), p.UserID, id, limit)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if errors.Is(err, memory.ErrInvalidType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"entities": rows}})
}

func (h *Instances) GraphRelations(w http.ResponseWriter, r *http.Request) {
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
	limit := 200
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			limit = n
		}
	}
	rows, err := h.svc.GraphListRelations(r.Context(), p.UserID, id, limit)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if errors.Is(err, memory.ErrInvalidType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"relations": rows}})
}

func (h *Instances) GraphRepairQueue(w http.ResponseWriter, r *http.Request) {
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
	limit := 50
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			limit = n
		}
	}
	rows, err := h.svc.GraphListRepair(r.Context(), p.UserID, id, limit)
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if errors.Is(err, memory.ErrInvalidType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"items": rows}})
}

type graphTraverseBody struct {
	StartEntityID *string `json:"start_entity_id"`
	StartName     string  `json:"start_name"`
	Depth         int     `json:"depth"`
	UserID        *string `json:"user_id"`
}

func (h *Instances) GraphTraverse(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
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
	var body graphTraverseBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	in := memory.GraphTraverseInput{
		StartName: strings.TrimSpace(body.StartName),
		Depth:     body.Depth,
		UserScope: body.UserID,
	}
	if body.StartEntityID != nil && strings.TrimSpace(*body.StartEntityID) != "" {
		eid, err := uuid.Parse(strings.TrimSpace(*body.StartEntityID))
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid start_entity_id")
			return
		}
		in.StartEntityID = &eid
	}
	res, err := h.svc.GraphTraverse(r.Context(), p.UserID, id, in)
	if errors.Is(err, memory.ErrOrganizationBillingUnavailable) {
		WriteError(w, http.StatusPaymentRequired, "ORGANIZATION_BILLING_UNAVAILABLE", err.Error())
		return
	}
	if errors.Is(err, billing.ErrTokensExhausted) {
		WriteError(w, http.StatusPaymentRequired, "TOKENS_EXHAUSTED", "insufficient tokens")
		return
	}
	if errors.Is(err, memory.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	if errors.Is(err, memory.ErrInvalidType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": res})
}

func parseOptionalTimestamp(raw *string) (*time.Time, error) {
	if raw == nil {
		return nil, nil
	}
	v := strings.TrimSpace(*raw)
	if v == "" {
		return nil, nil
	}
	if t, err := time.Parse(time.RFC3339, v); err == nil {
		tt := t.UTC()
		return &tt, nil
	}
	if t, err := time.Parse("2006-01-02", v); err == nil {
		tt := t.UTC()
		return &tt, nil
	}
	return nil, errors.New("invalid timestamp")
}
