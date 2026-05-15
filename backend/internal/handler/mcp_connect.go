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

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/mcpconnect"
)

type MCPConnect struct {
	svc *mcpconnect.Service
}

func NewMCPConnect(svc *mcpconnect.Service) *MCPConnect {
	return &MCPConnect{svc: svc}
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

	baseURL := inferPublicBaseURL(r)
	ov, err := h.svc.Overview(r.Context(), p.UserID, targetType, targetID, baseURL)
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
	res, err := h.svc.Test(r.Context(), p.UserID, mcpconnect.TestInput{
		TargetType: body.TargetType,
		TargetID:   targetID,
		ClientName: body.ClientName,
		Transport:  body.Transport,
	})
	if errors.Is(err, mcpconnect.ErrNoAPIKey) {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "create an API key first")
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
	rows, err := h.svc.ListConnections(r.Context(), p.UserID, targetType, targetID)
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
	if err := h.svc.RevokeConnection(r.Context(), p.UserID, connID); errors.Is(err, mcpconnect.ErrConnectionGone) {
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
	rows, err := h.svc.ListLogs(r.Context(), p.UserID, targetType, targetID, tool, limit)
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
	tools := mcpconnect.ToolsForPublic(access.TargetType, access.SelfEditing)
	_ = h.svc.RecordMCPCall(r.Context(), access, "MCP client", "tools/list", 1, 200, "")
	WriteJSON(w, http.StatusOK, map[string]any{"tools": tools})
}

func (h *MCPConnect) PublicSSE(w http.ResponseWriter, r *http.Request) {
	access, err := h.resolvePublicAccess(r)
	if err != nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", err.Error())
		return
	}
	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	_, _ = w.Write([]byte("event: ready\n"))
	_, _ = w.Write([]byte(fmt.Sprintf("data: {\"target_type\":\"%s\",\"target_id\":\"%s\"}\n\n", access.TargetType, access.TargetID.String())))
	_ = h.svc.RecordMCPCall(r.Context(), access, "MCP client", "sse/connect", 1, 200, "")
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
		tools := mcpconnect.ToolsForPublic(access.TargetType, access.SelfEditing)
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
			_ = h.svc.RecordMCPCall(r.Context(), access, "MCP client", name, lat, code, callErr.Error())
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

func (h *MCPConnect) publicToolCall(r *http.Request, access *mcpconnect.Access, name string, args map[string]any) (map[string]any, int, error) {
	switch name {
	case "memory_list_instances":
		items, err := h.svc.ListResourcesForUser(r.Context(), access.UserID)
		if err != nil {
			return nil, http.StatusInternalServerError, err
		}
		return map[string]any{"items": items}, http.StatusOK, nil
	case "memory_health":
		return map[string]any{
			"target_type": access.TargetType,
			"target_id":   access.TargetID.String(),
			"status":      "ok",
		}, http.StatusOK, nil
	case "memory_query":
		query := ""
		if v, ok := args["query"].(string); ok {
			query = strings.TrimSpace(v)
		}
		if query == "" {
			return nil, http.StatusBadRequest, fmt.Errorf("query is required")
		}
		return map[string]any{
			"answer": fmt.Sprintf("MCP connection is active for %s. Received query: %s", access.TargetName, query),
		}, http.StatusOK, nil
	default:
		return nil, http.StatusBadRequest, fmt.Errorf("tool is not implemented for this endpoint")
	}
}

func (h *MCPConnect) resolvePublicAccess(r *http.Request) (*mcpconnect.Access, error) {
	keyPrefix := strings.TrimSpace(chi.URLParam(r, "keyPrefix"))
	targetRaw := strings.TrimSpace(chi.URLParam(r, "targetID"))
	targetID, err := uuid.Parse(targetRaw)
	if err != nil {
		return nil, fmt.Errorf("invalid target")
	}
	access, err := h.svc.ResolveAccessByPrefix(r.Context(), keyPrefix, targetID)
	if errors.Is(err, mcpconnect.ErrNoAPIKey) || errors.Is(err, mcpconnect.ErrTargetNotFound) {
		return nil, fmt.Errorf("invalid MCP credentials")
	}
	if err != nil {
		return nil, err
	}
	return access, nil
}
