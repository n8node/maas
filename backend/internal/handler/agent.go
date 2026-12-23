package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/agent"
	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/memory"
	"github.com/n8node/maas/backend/internal/resource"
)

type Agents struct {
	svc *agent.Service
}

func NewAgents(svc *agent.Service) *Agents {
	return &Agents{svc: svc}
}

// List godoc
// @Summary List agents
// @Tags agents
// @Security BearerAuth
// @Produce json
// @Success 200 {object} AgentsListResponse
// @Failure 401 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /agents [get]
func (h *Agents) List(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	list, err := h.svc.ListAgents(r.Context(), p.UserID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	ids := make([]uuid.UUID, len(list))
	for i := range list {
		ids[i] = list[i].ID
	}
	layersByAgent, err := h.svc.LayersByAgentIDs(r.Context(), p.UserID, ids)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	out := make([]map[string]any, 0, len(list))
	for _, a := range list {
		row := agentRow(a)
		layers := layersByAgent[a.ID]
		layersOut := make([]map[string]any, 0, len(layers))
		for _, d := range layers {
			layersOut = append(layersOut, map[string]any{
				"instance_id": d.InstanceID.String(),
				"memory_type": d.MemoryType,
				"name":        d.Name,
				"role":        d.Role,
				"priority":    d.Priority,
				"enabled":     d.Enabled,
			})
		}
		row["layers"] = layersOut
		out = append(out, row)
	}
	data := map[string]any{"agents": out}
	if scope, ok := resource.ScopeFromContext(r.Context()); ok {
		canManage := scope.OwnerType != resource.OwnerOrganization || scope.Role == "owner" || scope.Role == "admin"
		workspace := map[string]any{
			"type":       string(scope.OwnerType),
			"id":         scope.OwnerID.String(),
			"role":       scope.Role,
			"can_manage": canManage,
			"can_create": canManage,
		}
		if scope.OwnerType == resource.OwnerOrganization {
			plan, planErr := h.svc.WorkspacePlan(r.Context(), p.UserID)
			if planErr != nil {
				workspace["billing_available"] = false
			} else if plan != nil {
				workspace["billing_available"] = true
				workspace["plan"] = map[string]any{
					"name": plan.Name, "max_agents": plan.MaxAgents,
					"max_instances": plan.MaxInstances, "allowed_memory_types": plan.AllowedMemoryTypes,
					"reflective_enabled": plan.ReflectiveEnabled,
				}
				workspace["plan_name"] = plan.Name
				workspace["plan_slug"] = plan.Slug
				workspace["can_create"] = canManage && (plan.MaxAgents >= 100000 || len(list) < plan.MaxAgents)
			}
			if planErr != nil || plan == nil {
				workspace["can_create"] = false
			}
			workspace["billing_available"] = planErr == nil && plan != nil
			if queries, queryErr := h.svc.WorkspaceAgentQueryCount(r.Context(), p.UserID); queryErr == nil {
				workspace["queries_last_24h"] = queries
			}
		}
		data["workspace"] = workspace
	}
	if agentScope, ok := resource.ScopeFromContext(r.Context()); ok && agentScope.OwnerType == resource.OwnerOrganization {
		data["can_manage"] = agentScope.Role == "owner" || agentScope.Role == "admin"
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": data})
}

type createAgentBody struct {
	Name        string `json:"name"`
	Description string `json:"description"`
	Config      any    `json:"config"`
}

// Create godoc
// @Summary Create agent
// @Tags agents
// @Security BearerAuth
// @Accept json
// @Produce json
// @Param request body createAgentBody true "Create agent payload"
// @Success 201 {object} AgentCreateResponse
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Router /agents [post]
func (h *Agents) Create(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body createAgentBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	var cfgJSON []byte
	var err error
	if body.Config != nil {
		cfgJSON, err = json.Marshal(body.Config)
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid config")
			return
		}
	}
	id, err := h.svc.Create(r.Context(), p.UserID, body.Name, body.Description, cfgJSON)
	if errors.Is(err, agent.ErrLimitReached) {
		WriteError(w, http.StatusForbidden, "LIMIT_REACHED", err.Error())
		return
	}
	if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"agent_id": id.String()}})
}

// Get godoc
// @Summary Get agent
// @Tags agents
// @Security BearerAuth
// @Produce json
// @Param id path string true "Agent ID"
// @Success 200 {object} AgentGetResponse
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 404 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /agents/{id} [get]
func (h *Agents) Get(w http.ResponseWriter, r *http.Request) {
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
	a, layers, err := h.svc.GetWithLayers(r.Context(), id, p.UserID)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	layersOut := make([]map[string]any, 0, len(layers))
	for _, d := range layers {
		layersOut = append(layersOut, map[string]any{
			"instance_id": d.InstanceID.String(),
			"memory_type": d.MemoryType,
			"name":        d.Name,
			"role":        d.Role,
			"priority":    d.Priority,
			"enabled":     d.Enabled,
		})
	}
	data := agentRow(*a)
	if scope, ok := resource.ScopeFromContext(r.Context()); ok && scope.OwnerType == resource.OwnerOrganization {
		data["owner_type"] = string(resource.OwnerOrganization)
		data["owner_id"] = scope.OwnerID.String()
		data["can_manage"] = scope.Role == "owner" || scope.Role == "admin"
	}
	data["layers"] = layersOut
	WriteJSON(w, http.StatusOK, map[string]any{"data": data})
}

type patchAgentBody struct {
	Name   *string         `json:"name"`
	Status *string         `json:"status"`
	Config json.RawMessage `json:"config"`
}

// Patch godoc
// @Summary Update agent
// @Tags agents
// @Security BearerAuth
// @Accept json
// @Param id path string true "Agent ID"
// @Param request body patchAgentBodyDoc true "Patch agent payload"
// @Success 204 {string} string "No Content"
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 404 {object} ErrorResponse
// @Router /agents/{id} [patch]
func (h *Agents) Patch(w http.ResponseWriter, r *http.Request) {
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
	var body patchAgentBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	cfg := body.Config
	if len(cfg) == 0 {
		cfg = nil
	}
	if err := h.svc.Patch(r.Context(), id, p.UserID, body.Name, body.Status, cfg); err != nil {
		if errors.Is(err, agent.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
			return
		}
		if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		}
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

// Delete godoc
// @Summary Delete agent
// @Tags agents
// @Security BearerAuth
// @Param id path string true "Agent ID"
// @Success 204 {string} string "No Content"
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 404 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /agents/{id} [delete]
func (h *Agents) Delete(w http.ResponseWriter, r *http.Request) {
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
	if err := h.svc.Delete(r.Context(), id, p.UserID); err != nil {
		if errors.Is(err, agent.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
			return
		}
		if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type addLayerBody struct {
	InstanceID string `json:"instance_id"`
	Role       string `json:"role"`
	Priority   int    `json:"priority"`
}

func (h *Agents) AddLayer(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	var body addLayerBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	iid, err := uuid.Parse(strings.TrimSpace(body.InstanceID))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid instance_id")
		return
	}
	if body.Priority == 0 {
		body.Priority = 1
	}
	if err := h.svc.AddLayer(r.Context(), aid, p.UserID, iid, body.Role, body.Priority); err != nil {
		switch {
		case errors.Is(err, agent.ErrNotFound):
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		case errors.Is(err, agent.ErrDupLayerType):
			WriteError(w, http.StatusConflict, "CONFLICT", err.Error())
		case errors.Is(err, agent.ErrInstanceBusy):
			WriteError(w, http.StatusConflict, "CONFLICT", err.Error())
		case errors.Is(err, memory.ErrOrganizationPermissionDenied):
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
		case errors.Is(err, memory.ErrInvalidType):
			WriteError(w, http.StatusForbidden, "MEMORY_TYPE_NOT_ALLOWED", err.Error())
		default:
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		}
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Agents) RemoveLayer(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	iid, err := uuid.Parse(chi.URLParam(r, "instanceId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid instance id")
		return
	}
	if err := h.svc.RemoveLayer(r.Context(), aid, p.UserID, iid); err != nil {
		if errors.Is(err, agent.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
			return
		}
		if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type patchLayerBody struct {
	Enabled bool `json:"enabled"`
}

func (h *Agents) PatchLayer(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	iid, err := uuid.Parse(chi.URLParam(r, "instanceId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid instance id")
		return
	}
	var body patchLayerBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if err := h.svc.PatchLayer(r.Context(), aid, p.UserID, iid, body.Enabled); err != nil {
		if errors.Is(err, agent.ErrNotFound) {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "layer not found")
			return
		}
		if errors.Is(err, memory.ErrOrganizationPermissionDenied) {
			WriteError(w, http.StatusForbidden, "FORBIDDEN", err.Error())
			return
		}
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type agentQueryBody struct {
	Query        string  `json:"query"`
	TopK         int     `json:"top_k"`
	UserIDScope  *string `json:"user_id"`
	SessionScope *string `json:"session_id"`
}

// Query godoc
// @Summary Unified agent query
// @Tags agents
// @Security BearerAuth
// @Accept json
// @Produce json
// @Param id path string true "Agent ID"
// @Param request body agentQueryBody true "Agent query payload"
// @Success 200 {object} AgentQueryResponse
// @Failure 400 {object} ErrorResponse
// @Failure 401 {object} ErrorResponse
// @Failure 404 {object} ErrorResponse
// @Failure 500 {object} ErrorResponse
// @Router /agents/{id}/query [post]
func (h *Agents) Query(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	var body agentQueryBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	res, err := h.svc.UnifiedQuery(r.Context(), aid, p.UserID, body.Query, body.TopK, body.UserIDScope, body.SessionScope)
	if errors.Is(err, memory.ErrEmptyQuery) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	layers := make([]map[string]any, 0, len(res.Layers))
	for _, l := range res.Layers {
		m := map[string]any{
			"instance_id":       l.InstanceID.String(),
			"memory_type":       l.MemoryType,
			"role":              l.Role,
			"message":           l.Message,
			"tokens_used":       l.TokensUsed,
			"retrieval_score":   l.RetrievalScore,
			"layer_synthesized": l.LayerSynthesized,
		}
		if l.Error != "" {
			m["error"] = l.Error
		}
		layers = append(layers, m)
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"query":              res.Query,
			"message":            res.Message,
			"layers":             layers,
			"layers_used":        res.LayersUsed,
			"layers_skipped":     res.LayersSkip,
			"tokens_used":        res.TotalTokens,
			"merge_strategy":     res.MergeStrategy,
			"synthesized":        res.Synthesized,
			"synthesis_model":    res.SynthesisModel,
			"max_context_tokens": res.MaxContextTokens,
		},
	})
}

// agentContextBody тело запроса для получения контекста
type agentContextBody struct {
	UserIDScope  *string `json:"user_id"`
	SessionScope *string `json:"session_id"`
}

// Context возвращает готовый контекст из всех слоёв памяти агента
func (h *Agents) Context(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	var body agentContextBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		// Пустое тело - допустимо, scope будут nil
		body = agentContextBody{}
	}
	res, err := h.svc.GetContext(r.Context(), aid, p.UserID, body.UserIDScope, body.SessionScope)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if errors.Is(err, agent.ErrScopeUserRequired) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	layers := make([]map[string]any, 0, len(res.Layers))
	for _, l := range res.Layers {
		m := map[string]any{
			"instance_id":   l.InstanceID.String(),
			"memory_type":   l.MemoryType,
			"role":          l.Role,
			"content":       l.Content,
			"priority":      l.Priority,
			"tokens":        l.Tokens,
			"citation_refs": l.CitationRefs,
		}
		layers = append(layers, m)
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"agent_id":           res.AgentID,
			"scope_user_id":      res.ScopeUserID,
			"scope_session_id":   res.ScopeSessionID,
			"layers":             layers,
			"layers_used":        res.LayersUsed,
			"layers_skipped":     res.LayersSkipped,
			"combined_context":   res.CombinedContext,
			"total_tokens":       res.TotalTokens,
			"max_context_tokens": res.MaxContextTokens,
			"truncated":          res.Truncated,
			"why_included":       res.WhyIncluded,
		},
	})
}

func (h *Agents) Health(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	rep, err := h.svc.UnifiedHealth(r.Context(), aid, p.UserID)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	layers := make([]map[string]any, 0, len(rep.Layers))
	for _, l := range rep.Layers {
		row := map[string]any{
			"instance_id": l.InstanceID.String(),
			"memory_type": l.MemoryType,
			"role":        l.Role,
			"enabled":     l.Enabled,
			"priority":    l.Priority,
			"name":        l.Name,
			"ok":          l.OK,
			"score":       l.Score,
			"error":       l.Error,
		}
		if len(l.Detail) > 0 {
			row["detail"] = json.RawMessage(l.Detail)
		}
		layers = append(layers, row)
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"agent_id":         rep.AgentID.String(),
			"summary":          rep.Summary,
			"layers":           layers,
			"queries_last_24h": rep.QueriesLast24h,
			"queries_last_7d":  rep.QueriesLast7d,
		},
	})
}

type createAgentChatBody struct {
	Title       string  `json:"title"`
	ScopeUserID *string `json:"scope_user_id"`
}

func (h *Agents) ListChats(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	list, err := h.svc.ListAgentChats(r.Context(), aid, p.UserID)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	rows := make([]map[string]any, 0, len(list))
	for _, c := range list {
		m := map[string]any{
			"id":            c.ID.String(),
			"agent_id":      c.AgentID.String(),
			"title":         c.Title,
			"created_at":    c.CreatedAt,
			"updated_at":    c.UpdatedAt,
			"message_count": c.MessageCount,
		}
		if c.ScopeUserID != nil {
			m["scope_user_id"] = *c.ScopeUserID
		}
		rows = append(rows, m)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"chats": rows}})
}

func (h *Agents) CreateChat(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	var body createAgentChatBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	id, err := h.svc.CreateAgentChat(r.Context(), aid, p.UserID, body.Title, body.ScopeUserID)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"id": id.String()}})
}

func (h *Agents) DeleteChat(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	cid, err := uuid.Parse(chi.URLParam(r, "chatId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid chat id")
		return
	}
	err = h.svc.DeleteAgentChat(r.Context(), aid, p.UserID, cid)
	if errors.Is(err, agent.ErrChatNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "chat not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Agents) ClearChatMessages(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	cid, err := uuid.Parse(chi.URLParam(r, "chatId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid chat id")
		return
	}
	err = h.svc.ClearAgentChatMessages(r.Context(), aid, p.UserID, cid)
	if errors.Is(err, agent.ErrChatNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "chat not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *Agents) ListChatMessages(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	cid, err := uuid.Parse(chi.URLParam(r, "chatId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid chat id")
		return
	}
	limit := 200
	if v := strings.TrimSpace(r.URL.Query().Get("limit")); v != "" {
		var n int
		_, _ = fmt.Sscanf(v, "%d", &n)
		if n > 0 {
			limit = n
		}
	}
	list, err := h.svc.ListAgentChatMessages(r.Context(), aid, p.UserID, cid, limit)
	if errors.Is(err, agent.ErrChatNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "chat not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	rows := make([]map[string]any, 0, len(list))
	for _, m := range list {
		row := map[string]any{
			"id":         m.ID,
			"role":       m.Role,
			"content":    m.Content,
			"created_at": m.CreatedAt,
		}
		if len(m.Meta) > 0 {
			var raw any
			if json.Unmarshal(m.Meta, &raw) == nil {
				row["meta"] = raw
			}
		}
		rows = append(rows, row)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"messages": rows}})
}

type postAgentChatMessageBody struct {
	Content     string  `json:"content"`
	TopK        int     `json:"top_k"`
	UserScope   *string `json:"user_id"`
	UserStarred bool    `json:"user_starred"`
}

func (h *Agents) PostChatMessage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	cid, err := uuid.Parse(chi.URLParam(r, "chatId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid chat id")
		return
	}
	var body postAgentChatMessageBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	res, err := h.svc.PostAgentChatTurn(r.Context(), aid, p.UserID, cid, body.Content, body.TopK, body.UserScope, body.UserStarred)
	if errors.Is(err, agent.ErrChatNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "chat not found")
		return
	}
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if errors.Is(err, memory.ErrEmptyQuery) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	var meta any
	if len(res.AssistantMeta) > 0 {
		_ = json.Unmarshal(res.AssistantMeta, &meta)
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"user_message_id":      res.UserMessageID,
			"assistant_message_id": res.AssistantMessageID,
			"assistant":            res.Assistant,
			"meta":                 meta,
			"tokens_llm":           res.TokensLLM,
		},
	})
}

type saveChatTurnEpisodeBody struct {
	UserScope *string `json:"user_id"`
}

func (h *Agents) SaveChatTurnEpisode(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	cid, err := uuid.Parse(chi.URLParam(r, "chatId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid chat id")
		return
	}
	var msgID int64
	if _, err := fmt.Sscanf(strings.TrimSpace(chi.URLParam(r, "messageId")), "%d", &msgID); err != nil || msgID <= 0 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid message id")
		return
	}
	var body saveChatTurnEpisodeBody
	if r.Body != nil {
		_ = json.NewDecoder(r.Body).Decode(&body)
	}
	res, err := h.svc.SaveChatTurnToEpisode(r.Context(), aid, p.UserID, cid, msgID, body.UserScope)
	if errors.Is(err, agent.ErrChatNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "chat not found")
		return
	}
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": res})
}

type agentIngestBody struct {
	TargetMemoryType string          `json:"target_memory_type"`
	Text             string          `json:"text"`
	UserScope        *string         `json:"user_id"`
	SessionScope     *string         `json:"session_id"`
	SourceLabel      string          `json:"source_label"`
	WorkingSessionID string          `json:"working_session_id"`
	Key              string          `json:"key"`
	Value            json.RawMessage `json:"value"`
}

func (h *Agents) Ingest(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	var body agentIngestBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	res, iid, err := h.svc.UnifiedIngest(r.Context(), aid, p.UserID, agent.UnifiedIngestInput{
		TargetMemoryType: body.TargetMemoryType,
		Text:             body.Text,
		UserScope:        body.UserScope,
		SessionScope:     body.SessionScope,
		SourceLabel:      body.SourceLabel,
		SessionID:        body.WorkingSessionID,
		Key:              body.Key,
		WorkingValue:     body.Value,
	})
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if errors.Is(err, agent.ErrNoLayerMatch) || errors.Is(err, agent.ErrBadTargetType) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"instance_id":          iid.String(),
			"chunks_added":         res.ChunksAdded,
			"tokens_consumed":      res.TokensConsumed,
			"wiki_concepts_added":  res.WikiConceptsAdded,
			"wiki_extraction_note": res.WikiExtractionNote,
		},
	})
}

func conversationSessionRow(s agent.ConversationSession) map[string]any {
	row := map[string]any{
		"id":                 s.ID.String(),
		"agent_id":           s.AgentID.String(),
		"scope_user_id":      s.ScopeUserID,
		"scope_session_id":   s.ScopeSessionID,
		"channel":            s.Channel,
		"preview":            s.Preview,
		"message_count":      s.MessageCount,
		"tokens_total":       s.TokensTotal,
		"flagged_for_review": s.FlaggedForReview,
		"created_at":         s.CreatedAt,
		"last_message_at":    s.LastMessageAt,
	}
	if s.LatencyMsAvg != nil {
		row["latency_ms_avg"] = *s.LatencyMsAvg
	}
	return row
}

func (h *Agents) ListConversations(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	days := 7
	if d := strings.TrimSpace(r.URL.Query().Get("days")); d != "" {
		if n, e := strconv.Atoi(d); e == nil && n > 0 && n <= 365 {
			days = n
		}
	}
	limit := 100
	if l := strings.TrimSpace(r.URL.Query().Get("limit")); l != "" {
		if n, e := strconv.Atoi(l); e == nil && n > 0 && n <= 200 {
			limit = n
		}
	}
	res, err := h.svc.ListConversationSessions(r.Context(), aid, p.UserID,
		strings.TrimSpace(r.URL.Query().Get("q")),
		strings.TrimSpace(r.URL.Query().Get("channel")),
		days, limit,
	)
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	rows := make([]map[string]any, 0, len(res.Sessions))
	for _, s := range res.Sessions {
		rows = append(rows, conversationSessionRow(s))
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"sessions":    rows,
			"total_count": res.TotalCount,
			"days":        res.Days,
		},
	})
}

func (h *Agents) GetConversation(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	sid, err := uuid.Parse(chi.URLParam(r, "sessionId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid session id")
		return
	}
	detail, err := h.svc.GetConversationSession(r.Context(), aid, p.UserID, sid)
	if errors.Is(err, agent.ErrChatNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "conversation not found")
		return
	}
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	msgs := make([]map[string]any, 0, len(detail.Messages))
	for _, m := range detail.Messages {
		row := map[string]any{
			"id":         m.ID,
			"role":       m.Role,
			"content":    m.Content,
			"created_at": m.CreatedAt,
		}
		if len(m.Meta) > 0 {
			row["meta"] = json.RawMessage(m.Meta)
		}
		msgs = append(msgs, row)
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"session":  conversationSessionRow(detail.Session),
			"messages": msgs,
		},
	})
}

type patchConversationBody struct {
	FlaggedForReview *bool `json:"flagged_for_review"`
}

func (h *Agents) PatchConversation(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	sid, err := uuid.Parse(chi.URLParam(r, "sessionId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid session id")
		return
	}
	var body patchConversationBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if body.FlaggedForReview == nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "flagged_for_review is required")
		return
	}
	err = h.svc.SetConversationFlagged(r.Context(), aid, p.UserID, sid, *body.FlaggedForReview)
	if errors.Is(err, agent.ErrChatNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "conversation not found")
		return
	}
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type postConversationTurnBody struct {
	ScopeUserID    string          `json:"scope_user_id"`
	ScopeSessionID string          `json:"scope_session_id"`
	Channel        string          `json:"channel"`
	UserMessage    string          `json:"user_message"`
	AssistantMsg   string          `json:"assistant_message"`
	TokensLLM      int64           `json:"tokens_llm"`
	LatencyMs      int             `json:"latency_ms"`
	Meta           json.RawMessage `json:"meta"`
}

func (h *Agents) PostConversationTurn(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	aid, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid agent id")
		return
	}
	var body postConversationTurnBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if strings.TrimSpace(body.ScopeUserID) == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "scope_user_id is required")
		return
	}
	var metaMap map[string]any
	if len(body.Meta) > 0 {
		_ = json.Unmarshal(body.Meta, &metaMap)
	}
	err = h.svc.LogConversationTurn(r.Context(), aid, p.UserID, agent.LogConversationTurnInput{
		ScopeUserID:    body.ScopeUserID,
		ScopeSessionID: body.ScopeSessionID,
		Channel:        body.Channel,
		UserMessage:    body.UserMessage,
		AssistantMsg:   body.AssistantMsg,
		TokensLLM:      body.TokensLLM,
		LatencyMs:      body.LatencyMs,
		AssistantMeta:  metaMap,
	})
	if errors.Is(err, agent.ErrNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "agent not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func agentRow(a agent.Agent) map[string]any {
	var cfg any
	_ = json.Unmarshal(a.Config, &cfg)
	if cfg == nil {
		cfg = map[string]any{}
	}
	return map[string]any{
		"id":          a.ID.String(),
		"owner_type":  a.OwnerType,
		"owner_id":    a.OwnerID.String(),
		"name":        a.Name,
		"description": a.Description,
		"config":      cfg,
		"status":      a.Status,
		"created_at":  a.CreatedAt.UTC().Format(timeRFC3339Nano),
		"updated_at":  a.UpdatedAt.UTC().Format(timeRFC3339Nano),
	}
}
