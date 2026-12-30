package handler

import (
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/agent"
	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/mcpconnect"
	"github.com/n8node/maas/backend/internal/memory"
	"github.com/n8node/maas/backend/internal/resource"
)

type MCPConnect struct {
	svc   *mcpconnect.Service
	mem   *memory.Service
	agent *agent.Service
}

func NewMCPConnect(svc *mcpconnect.Service, mem *memory.Service, agents *agent.Service) *MCPConnect {
	return &MCPConnect{svc: svc, mem: mem, agent: agents}
}

func inferPublicBaseURL(r *http.Request) string {
	scheme := strings.TrimSpace(r.Header.Get("X-Forwarded-Proto"))
	if scheme == "" {
		if r.TLS != nil {
			scheme = "https"
		} else {
			scheme = "http"
		}
	}
	host := strings.TrimSpace(r.Header.Get("X-Forwarded-Host"))
	if host == "" {
		host = strings.TrimSpace(r.Host)
	}
	if host == "" {
		return ""
	}
	return scheme + "://" + host
}

func parseTargetParams(r *http.Request) (string, uuid.UUID, error) {
	targetType := strings.TrimSpace(r.URL.Query().Get("target_type"))
	targetIDRaw := strings.TrimSpace(r.URL.Query().Get("target_id"))
	if targetType == "" || targetIDRaw == "" {
		return "", uuid.Nil, fmt.Errorf("target_type and target_id are required")
	}
	targetID, err := uuid.Parse(targetIDRaw)
	if err != nil {
		return "", uuid.Nil, fmt.Errorf("invalid target_id")
	}
	return targetType, targetID, nil
}

func (h *MCPConnect) Overview(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	targetType, targetID, err := parseTargetParams(r)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}

	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization workspace access denied")
		return
	}
	if workspace.OwnerType == "organization" && p.APIKey && !mcpconnect.KeyAllowsTool(p.APIKeyPermissions, targetType, "tools/list") {
		WriteError(w, http.StatusForbidden, "API_KEY_PERMISSION_DENIED", "API key does not allow this resource")
		return
	}
	baseURL := inferPublicBaseURL(r)
	ov, err := h.svc.Overview(r.Context(), workspace, targetType, targetID, baseURL)
	if errors.Is(err, mcpconnect.ErrTargetNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "target not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": ov})
}

type mcpTestBody struct {
	TargetType string `json:"target_type"`
	TargetID   string `json:"target_id"`
	ClientName string `json:"client_name"`
	Transport  string `json:"transport"`
}

func (h *MCPConnect) Test(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body mcpTestBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	targetID, err := uuid.Parse(strings.TrimSpace(body.TargetID))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid target_id")
		return
	}
	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization workspace access denied")
		return
	}
	if workspace.OwnerType == "organization" && p.APIKey && !mcpconnect.KeyAllowsTool(p.APIKeyPermissions, body.TargetType, "tools/list") {
		WriteError(w, http.StatusForbidden, "API_KEY_PERMISSION_DENIED", "API key does not allow this resource")
		return
	}
	res, err := h.svc.Test(r.Context(), workspace, mcpconnect.TestInput{
		TargetType: body.TargetType,
		TargetID:   targetID,
		ClientName: body.ClientName,
		Transport:  body.Transport,
	})
	if errors.Is(err, mcpconnect.ErrNoAPIKey) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "create an API key with access to this resource first")
		return
	}
	if errors.Is(err, mcpconnect.ErrTargetNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "target not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": res})
}

func (h *MCPConnect) ListConnections(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	targetType := strings.TrimSpace(r.URL.Query().Get("target_type"))
	var targetID *uuid.UUID
	if raw := strings.TrimSpace(r.URL.Query().Get("target_id")); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid target_id")
			return
		}
		targetID = &id
	}
	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization workspace access denied")
		return
	}
	rows, err := h.svc.ListConnections(r.Context(), workspace, targetType, targetID)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": rows})
}

func (h *MCPConnect) RevokeConnection(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	connID, err := uuid.Parse(strings.TrimSpace(chi.URLParam(r, "id")))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid connection id")
		return
	}
	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization workspace access denied")
		return
	}
	if err := h.svc.RevokeConnection(r.Context(), workspace, connID); errors.Is(err, mcpconnect.ErrConnectionGone) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "connection not found")
		return
	} else if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (h *MCPConnect) ListLogs(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	targetType := strings.TrimSpace(r.URL.Query().Get("target_type"))
	var targetID *uuid.UUID
	if raw := strings.TrimSpace(r.URL.Query().Get("target_id")); raw != "" {
		id, err := uuid.Parse(raw)
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid target_id")
			return
		}
		targetID = &id
	}
	tool := strings.TrimSpace(r.URL.Query().Get("tool"))
	limit := 50
	if raw := strings.TrimSpace(r.URL.Query().Get("limit")); raw != "" {
		n, err := strconv.Atoi(raw)
		if err == nil && n > 0 && n <= 200 {
			limit = n
		}
	}
	workspace, err := h.workspaceForRequest(r, p)
	if err != nil {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization workspace access denied")
		return
	}
	rows, err := h.svc.ListLogs(r.Context(), workspace, targetType, targetID, tool, limit)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", err.Error())
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": rows})
}

type mcpCallReq struct {
	Method string `json:"method"`
	Params struct {
		Name      string         `json:"name"`
		Arguments map[string]any `json:"arguments"`
	} `json:"params"`
}

func (h *MCPConnect) PublicTools(w http.ResponseWriter, r *http.Request) {
	access, err := h.resolvePublicAccess(r)
	if err != nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", err.Error())
		return
	}
	if access.OrganizationID != nil && !mcpconnect.KeyAllowsTool(access.Permissions, access.TargetType, "tools/list") {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "API key does not allow resource access")
		return
	}
	tools := mcpconnect.ToolsForAccess(access.TargetType, access.SelfEditing, access.Permissions, access.OrganizationID != nil)
	_ = h.svc.RecordMCPCall(r.Context(), access, "MCP client", "tools/list", 1, 200, "")
	WriteJSON(w, http.StatusOK, map[string]any{"tools": tools})
}

func (h *MCPConnect) PublicSSE(w http.ResponseWriter, r *http.Request) {
	access, err := h.resolvePublicAccess(r)
	if err != nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", err.Error())
		return
	}
	if access.OrganizationID != nil && !mcpconnect.KeyAllowsTool(access.Permissions, access.TargetType, "sse/connect") {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "API key does not allow resource access")
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache, no-transform")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")
	_, _ = fmt.Fprintf(w, "event: ready\ndata: {\"target_type\":%q,\"target_id\":%q}\n\n", access.TargetType, access.TargetID.String())
	if flusher, ok := w.(http.Flusher); ok {
		flusher.Flush()
	}
	_ = h.svc.RecordMCPCall(r.Context(), access, "MCP client", "sse/connect", 1, 200, "")
	ticker := time.NewTicker(15 * time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-r.Context().Done():
			return
		case <-ticker.C:
			if _, err := h.resolvePublicAccess(r); err != nil {
				_, _ = w.Write([]byte("event: authorization_expired\ndata: API key is no longer valid\n\n"))
				if flusher, ok := w.(http.Flusher); ok {
					flusher.Flush()
				}
				return
			}
			_, _ = w.Write([]byte(": keep-alive\n\n"))
			if flusher, ok := w.(http.Flusher); ok {
				flusher.Flush()
			}
		}
	}
}

func (h *MCPConnect) PublicCall(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	access, err := h.resolvePublicAccess(r)
	if err != nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", err.Error())
		return
	}
	start := time.Now()
	var req mcpCallReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	method := strings.TrimSpace(req.Method)
	switch method {
	case "tools/list":
		tools := mcpconnect.ToolsForAccess(access.TargetType, access.SelfEditing, access.Permissions, access.OrganizationID != nil)
		lat := int(time.Since(start).Milliseconds())
		if lat < 1 {
			lat = 1
		}
		_ = h.svc.RecordMCPCall(r.Context(), access, "MCP client", "tools/list", lat, 200, "")
		WriteJSON(w, http.StatusOK, map[string]any{"tools": tools})
		return
	case "tools/call":
		name := strings.TrimSpace(req.Params.Name)
		res, code, callErr := h.publicToolCall(r, access, name, req.Params.Arguments)
		lat := int(time.Since(start).Milliseconds())
		if lat < 1 {
			lat = 1
		}
		if callErr != nil {
			_ = h.svc.RecordMCPCall(r.Context(), access, "MCP client", name, lat, code, "tool execution failed")
			WriteError(w, code, "TOOL_ERROR", callErr.Error())
			return
		}
		_ = h.svc.RecordMCPCall(r.Context(), access, "MCP client", name, lat, code, "")
		WriteJSON(w, code, map[string]any{"result": res})
		return
	default:
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "unsupported MCP method")
		return
	}
}

func (h *MCPConnect) canAccessCoreMemoryUser(r *http.Request, access *mcpconnect.Access, userID string) bool {
	parsed, err := uuid.Parse(strings.TrimSpace(userID))
	if err != nil {
		return false
	}
	if access.OrganizationID != nil {
		return h.svc.OrganizationContainsUser(r.Context(), *access.OrganizationID, parsed)
	}
	return parsed == access.UserID
}

func stringArg(args map[string]any, key string) string {
	value, _ := args[key].(string)
	return strings.TrimSpace(value)
}

func rawJSONArg(args map[string]any, key string) json.RawMessage {
	value, ok := args[key]
	if !ok {
		return nil
	}
	raw, err := json.Marshal(value)
	if err != nil {
		return nil
	}
	return raw
}

func (h *MCPConnect) publicToolCall(r *http.Request, access *mcpconnect.Access, name string, args map[string]any) (map[string]any, int, error) {
	if !mcpconnect.KeyAllowsTool(access.Permissions, access.TargetType, name) {
		return nil, http.StatusForbidden, fmt.Errorf("API key does not allow this operation")
	}
	available := false
	for _, tool := range mcpconnect.ToolsForAccess(access.TargetType, access.SelfEditing, access.Permissions, access.OrganizationID != nil) {
		if tool.Name == name {
			available = true
			break
		}
	}
	if !available {
		return nil, http.StatusBadRequest, fmt.Errorf("tool is not available for this target")
	}
	ctx := r.Context()
	if access.OrganizationID != nil {
		ctx = resource.WithScope(ctx, resource.Scope{OwnerType: resource.OwnerOrganization, OwnerID: *access.OrganizationID, ActorID: access.ActorID, ServiceOwnerID: access.UserID, Role: "admin"})
	}
	r = r.WithContext(ctx)
	switch name {
	case "memory_list_instances":
		items, err := h.svc.ListResourcesForWorkspace(r.Context(), access.Workspace, access.Permissions)
		if err != nil {
			return nil, http.StatusInternalServerError, err
		}
		return map[string]any{"items": items}, http.StatusOK, nil
	case "memory_health":
		if access.TargetType == "agent" {
			if _, _, err := h.agent.GetWithLayers(r.Context(), access.TargetID, access.UserID); err != nil {
				return nil, http.StatusNotFound, err
			}
		} else if _, err := h.mem.Get(r.Context(), access.UserID, access.TargetID); err != nil {
			return nil, http.StatusNotFound, err
		}
		return map[string]any{"target_type": access.TargetType, "target_id": access.TargetID.String(), "status": "ok"}, http.StatusOK, nil
	case "memory_ingest":
		text, _ := args["text"].(string)
		if access.TargetType == "agent" {
			memoryType, _ := args["target_memory_type"].(string)
			result, instanceID, err := h.agent.UnifiedIngest(r.Context(), access.TargetID, access.UserID, agent.UnifiedIngestInput{
				TargetMemoryType: memoryType,
				Text:             text,
				SourceLabel:      stringArg(args, "source_label"),
				SessionID:        stringArg(args, "session_id"),
				Key:              stringArg(args, "key"),
				WorkingValue:     rawJSONArg(args, "value"),
			})
			if err != nil {
				return nil, http.StatusBadRequest, err
			}
			return map[string]any{"instance_id": instanceID.String(), "chunks_added": result.ChunksAdded, "tokens_consumed": result.TokensConsumed}, http.StatusOK, nil
		}
		instance, err := h.mem.Get(r.Context(), access.UserID, access.TargetID)
		if err != nil {
			return nil, http.StatusNotFound, err
		}
		if memoryType := stringArg(args, "target_memory_type"); memoryType != "" && memoryType != instance.MemoryType {
			return nil, http.StatusBadRequest, fmt.Errorf("target_memory_type does not match this memory instance")
		}
		if instance.MemoryType == "working" {
			value := rawJSONArg(args, "value")
			if len(value) == 0 {
				value, _ = json.Marshal(text)
			}
			sessionID, key := stringArg(args, "session_id"), stringArg(args, "key")
			if sessionID == "" || key == "" {
				return nil, http.StatusBadRequest, fmt.Errorf("session_id and key are required for working memory")
			}
			err = h.mem.WorkingPutKey(r.Context(), access.UserID, access.TargetID, sessionID, key, memory.WorkingPutInput{Value: value})
			if err != nil {
				return nil, http.StatusBadRequest, err
			}
			return map[string]any{"stored": true}, http.StatusOK, nil
		}
		result, err := h.mem.Ingest(r.Context(), access.UserID, access.TargetID, memory.IngestInput{Text: text, SourceLabel: stringArg(args, "source_label")})
		if err != nil {
			return nil, http.StatusBadRequest, err
		}
		return map[string]any{"chunks_added": result.ChunksAdded, "tokens_consumed": result.TokensConsumed}, http.StatusOK, nil
	case "recall_memory_search", "archival_memory_search":
		query := stringArg(args, "query")
		instanceID := access.TargetID
		memoryType := "episodic"
		if name == "archival_memory_search" {
			memoryType = "graph"
		}
		if access.TargetType == "agent" {
			_, layers, err := h.agent.GetWithLayers(r.Context(), access.TargetID, access.UserID)
			if err != nil {
				return nil, http.StatusNotFound, err
			}
			found := false
			for _, layer := range layers {
				if layer.Enabled && layer.MemoryType == memoryType {
					instanceID = layer.InstanceID
					found = true
					break
				}
			}
			if !found {
				return map[string]any{"items": []any{}}, http.StatusOK, nil
			}
		}
		result, err := h.mem.Query(r.Context(), access.UserID, instanceID, memory.QueryInput{Query: query, TopK: 5})
		if err != nil {
			return nil, http.StatusBadRequest, err
		}
		return map[string]any{"answer": result.Message, "citations": result.Citations}, http.StatusOK, nil
	case "memory_get_concepts":
		instanceID := access.TargetID
		if access.TargetType == "agent" {
			_, layers, err := h.agent.GetWithLayers(r.Context(), access.TargetID, access.UserID)
			if err != nil {
				return nil, http.StatusNotFound, err
			}
			found := false
			for _, layer := range layers {
				if layer.Enabled && layer.MemoryType == "wiki" {
					instanceID = layer.InstanceID
					found = true
					break
				}
			}
			if !found {
				return map[string]any{"items": []any{}}, http.StatusOK, nil
			}
		}
		instance, err := h.mem.Get(r.Context(), access.UserID, instanceID)
		if err != nil {
			return nil, http.StatusNotFound, err
		}
		if instance.MemoryType != "wiki" {
			return map[string]any{"items": []any{}}, http.StatusOK, nil
		}
		items, err := h.mem.ListWikiConcepts(r.Context(), access.UserID, instanceID, stringArg(args, "query"), 50)
		if err != nil {
			return nil, http.StatusBadRequest, err
		}
		return map[string]any{"items": items}, http.StatusOK, nil
	case "core_memory_read":
		scopeUserID := stringArg(args, "user_id")
		if scopeUserID == "" {
			return nil, http.StatusBadRequest, fmt.Errorf("user_id is required")
		}
		if !h.canAccessCoreMemoryUser(r, access, scopeUserID) {
			return nil, http.StatusForbidden, fmt.Errorf("user_id is outside the authorized workspace")
		}
		result, err := h.agent.CoreMemoryDetail(r.Context(), access.TargetID, access.UserID, scopeUserID)
		if err != nil {
			return nil, http.StatusBadRequest, err
		}
		return map[string]any{"sections": result.Sections, "scope_user_id": result.ScopeUserID}, http.StatusOK, nil
	case "core_memory_update":
		scopeUserID, section := stringArg(args, "user_id"), stringArg(args, "section")
		if scopeUserID == "" || section == "" {
			return nil, http.StatusBadRequest, fmt.Errorf("user_id and section are required")
		}
		if !h.canAccessCoreMemoryUser(r, access, scopeUserID) {
			return nil, http.StatusForbidden, fmt.Errorf("user_id is outside the authorized workspace")
		}
		content, _ := args["content"].(string)
		result, err := h.agent.UpdateCoreMemorySection(r.Context(), access.TargetID, access.UserID, scopeUserID, section, content, stringArg(args, "reason"))
		if err != nil {
			return nil, http.StatusBadRequest, err
		}
		return map[string]any{"sections": result.Sections}, http.StatusOK, nil
	case "core_memory_replace":
		scopeUserID, section := stringArg(args, "user_id"), stringArg(args, "section")
		if scopeUserID == "" || section == "" {
			return nil, http.StatusBadRequest, fmt.Errorf("user_id and section are required")
		}
		if !h.canAccessCoreMemoryUser(r, access, scopeUserID) {
			return nil, http.StatusForbidden, fmt.Errorf("user_id is outside the authorized workspace")
		}
		content, _ := args["content"].(string)
		result, err := h.agent.UpdateCoreMemorySection(r.Context(), access.TargetID, access.UserID, scopeUserID, section, content, stringArg(args, "reason"))
		if err != nil {
			return nil, http.StatusBadRequest, err
		}
		return map[string]any{"sections": result.Sections}, http.StatusOK, nil
	case "recall_memory_insert", "archival_memory_insert":
		text := stringArg(args, "text")
		if text == "" {
			return nil, http.StatusBadRequest, fmt.Errorf("text is required")
		}
		memoryType := "episodic"
		if name == "archival_memory_insert" {
			memoryType = "graph"
		}
		if access.TargetType == "agent" {
			result, instanceID, err := h.agent.UnifiedIngest(r.Context(), access.TargetID, access.UserID, agent.UnifiedIngestInput{
				TargetMemoryType: memoryType,
				Text:             text,
				SourceLabel:      stringArg(args, "source_label"),
				SessionID:        stringArg(args, "session_id"),
				Key:              stringArg(args, "key"),
			})
			if err != nil {
				return nil, http.StatusBadRequest, err
			}
			return map[string]any{"instance_id": instanceID.String(), "chunks_added": result.ChunksAdded}, http.StatusOK, nil
		}
		instance, err := h.mem.Get(r.Context(), access.UserID, access.TargetID)
		if err != nil {
			return nil, http.StatusNotFound, err
		}
		if instance.MemoryType != memoryType {
			return nil, http.StatusBadRequest, fmt.Errorf("target memory type must be %s", memoryType)
		}
		result, err := h.mem.Ingest(r.Context(), access.UserID, access.TargetID, memory.IngestInput{Text: text, SourceLabel: stringArg(args, "source_label")})
		if err != nil {
			return nil, http.StatusBadRequest, err
		}
		return map[string]any{"chunks_added": result.ChunksAdded}, http.StatusOK, nil
	case "archival_memory_update", "archival_memory_delete":
		entityID, err := uuid.Parse(stringArg(args, "entity_id"))
		if err != nil {
			return nil, http.StatusBadRequest, fmt.Errorf("valid entity_id is required")
		}
		instanceID := access.TargetID
		if access.TargetType == "agent" {
			_, layers, err := h.agent.GetWithLayers(r.Context(), access.TargetID, access.UserID)
			if err != nil {
				return nil, http.StatusNotFound, err
			}
			found := false
			for _, layer := range layers {
				if layer.Enabled && layer.MemoryType == "graph" {
					instanceID, found = layer.InstanceID, true
					break
				}
			}
			if !found {
				return nil, http.StatusNotFound, fmt.Errorf("agent has no archival memory")
			}
		} else {
			instance, err := h.mem.Get(r.Context(), access.UserID, access.TargetID)
			if err != nil || instance.MemoryType != "graph" {
				return nil, http.StatusBadRequest, fmt.Errorf("target must be graph memory")
			}
		}
		if name == "archival_memory_update" {
			err = h.mem.GraphPatchEntity(r.Context(), access.UserID, instanceID, entityID, stringArg(args, "description"))
		} else {
			err = h.mem.GraphArchiveEntity(r.Context(), access.UserID, instanceID, entityID)
		}
		if err != nil {
			return nil, http.StatusBadRequest, err
		}
		return map[string]any{"updated": true}, http.StatusOK, nil
	case "memory_query":
		query := stringArg(args, "query")
		if query == "" && stringArg(args, "target_memory_type") != "working" {
			return nil, http.StatusBadRequest, fmt.Errorf("query is required")
		}
		if stringArg(args, "target_memory_type") == "working" {
			instanceID := access.TargetID
			if access.TargetType == "agent" {
				_, layers, err := h.agent.GetWithLayers(r.Context(), access.TargetID, access.UserID)
				if err != nil {
					return nil, http.StatusNotFound, err
				}
				found := false
				for _, layer := range layers {
					if layer.Enabled && layer.MemoryType == "working" {
						instanceID, found = layer.InstanceID, true
						break
					}
				}
				if !found {
					return map[string]any{"items": []any{}}, http.StatusOK, nil
				}
			} else {
				instance, err := h.mem.Get(r.Context(), access.UserID, access.TargetID)
				if err != nil || instance.MemoryType != "working" {
					return nil, http.StatusBadRequest, fmt.Errorf("target is not working memory")
				}
			}
			sessionID := stringArg(args, "session_id")
			if sessionID == "" {
				return nil, http.StatusBadRequest, fmt.Errorf("session_id is required for working memory")
			}
			items, err := h.mem.WorkingListKeys(r.Context(), access.UserID, instanceID, sessionID, stringArg(args, "key_prefix"))
			if err != nil {
				return nil, http.StatusBadRequest, err
			}
			return map[string]any{"items": items}, http.StatusOK, nil
		}
		if access.TargetType == "agent" {
			result, err := h.agent.UnifiedQuery(r.Context(), access.TargetID, access.UserID, query, 5, nil, nil)
			if err != nil {
				return nil, http.StatusInternalServerError, err
			}
			return map[string]any{"answer": result.Message, "layers": result.Layers, "layers_used": result.LayersUsed}, http.StatusOK, nil
		}
		instance, err := h.mem.Get(r.Context(), access.UserID, access.TargetID)
		if err != nil {
			return nil, http.StatusNotFound, err
		}
		if memoryType := stringArg(args, "target_memory_type"); memoryType != "" && memoryType != instance.MemoryType {
			return nil, http.StatusBadRequest, fmt.Errorf("target_memory_type does not match this memory instance")
		}
		if instance.MemoryType == "working" {
			return nil, http.StatusBadRequest, fmt.Errorf("working memory query requires target_memory_type=working and session_id")
		}
		result, err := h.mem.Query(r.Context(), access.UserID, access.TargetID, memory.QueryInput{Query: query, TopK: 5})
		if err != nil {
			return nil, http.StatusInternalServerError, err
		}
		return map[string]any{"answer": result.Message, "citations": result.Citations}, http.StatusOK, nil
	default:
		return nil, http.StatusBadRequest, fmt.Errorf("tool is not implemented for this endpoint")
	}
}

func (h *MCPConnect) workspaceForRequest(r *http.Request, principal *auth.Principal) (mcpconnect.Workspace, error) {
	var organizationID *uuid.UUID
	if rawID := strings.TrimSpace(r.URL.Query().Get("organization_id")); rawID != "" {
		id, err := uuid.Parse(rawID)
		if err != nil {
			return mcpconnect.Workspace{}, err
		}
		organizationID = &id
	}
	if rawID := strings.TrimSpace(r.Header.Get("X-Organization-ID")); rawID != "" {
		id, err := uuid.Parse(rawID)
		if err != nil {
			return mcpconnect.Workspace{}, err
		}
		if organizationID != nil && *organizationID != id {
			return mcpconnect.Workspace{}, fmt.Errorf("workspace mismatch")
		}
		organizationID = &id
	}
	if principal.APIKey && principal.OrganizationID != nil {
		if organizationID != nil && *organizationID != *principal.OrganizationID {
			return mcpconnect.Workspace{}, fmt.Errorf("workspace mismatch")
		}
		organizationID = principal.OrganizationID
	}
	return h.svc.WorkspaceForUser(r.Context(), principal.UserID, organizationID)
}

func mcpAPIKeyFromRequest(r *http.Request) string {
	if fullKey := strings.TrimSpace(r.Header.Get("X-API-Key")); fullKey != "" {
		return fullKey
	}
	authorization := strings.TrimSpace(r.Header.Get("Authorization"))
	if scheme, credential, ok := strings.Cut(authorization, " "); ok && strings.EqualFold(scheme, "Bearer") {
		return strings.TrimSpace(credential)
	}
	return ""
}

func (h *MCPConnect) resolvePublicAccess(r *http.Request) (*mcpconnect.Access, error) {
	keyPrefix := strings.TrimSpace(chi.URLParam(r, "keyPrefix"))
	fullKey := mcpAPIKeyFromRequest(r)
	targetRaw := strings.TrimSpace(chi.URLParam(r, "targetID"))
	targetID, err := uuid.Parse(targetRaw)
	if err != nil {
		return nil, fmt.Errorf("invalid target")
	}
	access, err := h.svc.ResolveAccessByPrefix(r.Context(), keyPrefix, fullKey, targetID)
	if errors.Is(err, mcpconnect.ErrNoAPIKey) || errors.Is(err, mcpconnect.ErrTargetNotFound) {
		return nil, fmt.Errorf("invalid MCP credentials")
	}
	if err != nil {
		return nil, err
	}
	fresh, err := h.svc.ValidateAPIKey(r.Context(), keyPrefix, fullKey)
	if err != nil {
		return nil, fmt.Errorf("invalid MCP credentials")
	}
	access.Workspace = fresh.Workspace
	access.ActorID = fresh.ActorID
	access.UserID = fresh.UserID
	access.OrganizationID = fresh.OrganizationID
	access.Permissions = fresh.Permissions
	ctx := r.Context()
	if fresh.OrganizationID != nil {
		ctx = resource.WithScope(ctx, resource.Scope{OwnerType: resource.OwnerOrganization, OwnerID: *fresh.OrganizationID, ActorID: fresh.ActorID, ServiceOwnerID: fresh.UserID, Role: "admin"})
	}
	if access.TargetType == "agent" {
		if _, _, err := h.agent.GetWithLayers(ctx, targetID, fresh.UserID); err != nil {
			return nil, fmt.Errorf("invalid MCP credentials")
		}
	} else {
		if _, err := h.mem.Get(ctx, fresh.UserID, targetID); err != nil {
			return nil, fmt.Errorf("invalid MCP credentials")
		}
	}
	return access, nil
}
