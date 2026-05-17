package handler

import (
	"crypto/subtle"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/config"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/support"
)

type Support struct {
	svc   *support.Service
	audit *repository.AdminAuditRepo
	cfg   *config.Config
	users *repository.UserRepo
}

func NewSupport(svc *support.Service, audit *repository.AdminAuditRepo, cfg *config.Config, users *repository.UserRepo) *Support {
	return &Support{svc: svc, audit: audit, cfg: cfg, users: users}
}

type createSupportTicketReq struct {
	Subject     string `json:"subject"`
	Category    string `json:"category"`
	Priority    string `json:"priority"`
	Description string `json:"description"`
}

type addSupportMessageReq struct {
	Body string `json:"body"`
}

type patchSupportStatusReq struct {
	Status string `json:"status"`
}

type patchSupportTelegramReq struct {
	Enabled         bool   `json:"enabled"`
	BotToken        string `json:"bot_token"`
	ChatID          string `json:"chat_id"`
	WebhookSecret   string `json:"webhook_secret"`
	MessageTemplate string `json:"message_template"`
}

type testSupportTelegramReq struct {
	Text string `json:"text"`
}

func (h *Support) UserListTickets(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok || p == nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	status := support.TicketStatus(strings.TrimSpace(r.URL.Query().Get("status")))
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	limit, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("limit")))
	offset, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("offset")))

	list, err := h.svc.ListUserTickets(r.Context(), p.UserID, support.ListTicketsFilter{
		Status: status,
		Query:  query,
		Limit:  limit,
		Offset: offset,
	})
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to list tickets")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"tickets": list}})
}

func (h *Support) UserGetTicket(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok || p == nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	ticketID, err := parseTicketID(chi.URLParam(r, "ticketId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid ticket id")
		return
	}
	thread, err := h.svc.GetUserTicket(r.Context(), p.UserID, ticketID)
	if err != nil {
		handleSupportErr(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": thread})
}

func (h *Support) UserCreateTicket(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok || p == nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var req createSupportTicketReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	thread, err := h.svc.CreateTicket(r.Context(), support.CreateTicketInput{
		UserID:      p.UserID,
		UserEmail:   p.Email,
		Subject:     req.Subject,
		Category:    support.TicketCategory(req.Category),
		Priority:    support.TicketPriority(req.Priority),
		Description: req.Description,
	})
	if err != nil {
		handleSupportErr(w, err)
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": thread})
}

func (h *Support) UserAddMessage(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok || p == nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	ticketID, err := parseTicketID(chi.URLParam(r, "ticketId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid ticket id")
		return
	}
	var req addSupportMessageReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	thread, err := h.svc.AddUserMessage(r.Context(), p.UserID, p.Email, ticketID, req.Body)
	if err != nil {
		handleSupportErr(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": thread})
}

func (h *Support) UserPatchStatus(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok || p == nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	ticketID, err := parseTicketID(chi.URLParam(r, "ticketId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid ticket id")
		return
	}
	var req patchSupportStatusReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	if err := h.svc.UpdateUserTicketStatus(r.Context(), p.UserID, ticketID, support.TicketStatus(req.Status)); err != nil {
		handleSupportErr(w, err)
		return
	}
	thread, err := h.svc.GetUserTicket(r.Context(), p.UserID, ticketID)
	if err != nil {
		handleSupportErr(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": thread})
}

func (h *Support) UserStream(w http.ResponseWriter, r *http.Request) {
	p, ok := h.principalFromStreamRequest(r)
	if !ok || p == nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	h.serveStream(w, r, &p.UserID, false)
}

func (h *Support) AdminListTickets(w http.ResponseWriter, r *http.Request) {
	status := support.TicketStatus(strings.TrimSpace(r.URL.Query().Get("status")))
	query := strings.TrimSpace(r.URL.Query().Get("q"))
	limit, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("limit")))
	offset, _ := strconv.Atoi(strings.TrimSpace(r.URL.Query().Get("offset")))

	list, err := h.svc.ListAdminTickets(r.Context(), support.ListTicketsFilter{
		Status: status,
		Query:  query,
		Limit:  limit,
		Offset: offset,
	})
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to list tickets")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"tickets": list}})
}

func (h *Support) AdminStream(w http.ResponseWriter, r *http.Request) {
	p, ok := h.principalFromStreamRequest(r)
	if !ok || p == nil || p.Role != "superadmin" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "superadmin only")
		return
	}
	h.serveStream(w, r, nil, true)
}

func (h *Support) AdminGetTicket(w http.ResponseWriter, r *http.Request) {
	ticketID, err := parseTicketID(chi.URLParam(r, "ticketId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid ticket id")
		return
	}
	thread, err := h.svc.GetAdminTicket(r.Context(), ticketID)
	if err != nil {
		handleSupportErr(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": thread})
}

func (h *Support) AdminAddMessage(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok || p == nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	ticketID, err := parseTicketID(chi.URLParam(r, "ticketId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid ticket id")
		return
	}
	var req addSupportMessageReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	thread, err := h.svc.AddAdminMessage(r.Context(), p.UserID, p.Email, ticketID, req.Body)
	if err != nil {
		handleSupportErr(w, err)
		return
	}
	_ = h.audit.Log(r.Context(), &p.UserID, "support.admin_reply", nil, map[string]any{"ticket_id": ticketID})
	WriteJSON(w, http.StatusOK, map[string]any{"data": thread})
}

func (h *Support) AdminPatchStatus(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok || p == nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	ticketID, err := parseTicketID(chi.URLParam(r, "ticketId"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid ticket id")
		return
	}
	var req patchSupportStatusReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	if err := h.svc.UpdateAdminTicketStatus(r.Context(), ticketID, support.TicketStatus(req.Status)); err != nil {
		handleSupportErr(w, err)
		return
	}
	_ = h.audit.Log(r.Context(), &p.UserID, "support.status_change", nil, map[string]any{"ticket_id": ticketID, "status": req.Status})
	thread, err := h.svc.GetAdminTicket(r.Context(), ticketID)
	if err != nil {
		handleSupportErr(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": thread})
}

func (h *Support) AdminGetTelegram(w http.ResponseWriter, r *http.Request) {
	cfg, err := h.svc.GetTelegramSettings(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to load telegram settings")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": cfg})
}

func (h *Support) AdminPatchTelegram(w http.ResponseWriter, r *http.Request) {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok || p == nil {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var req patchSupportTelegramReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	cfg, err := h.svc.UpdateTelegramSettings(r.Context(), support.TelegramSettings{
		Enabled:         req.Enabled,
		BotToken:        req.BotToken,
		ChatID:          req.ChatID,
		WebhookSecret:   req.WebhookSecret,
		MessageTemplate: req.MessageTemplate,
	})
	if err != nil {
		handleSupportErr(w, err)
		return
	}
	_ = h.audit.Log(r.Context(), &p.UserID, "support.telegram_settings", nil, map[string]any{"enabled": cfg.Enabled})
	WriteJSON(w, http.StatusOK, map[string]any{"data": cfg})
}

func (h *Support) AdminTestTelegram(w http.ResponseWriter, r *http.Request) {
	var req testSupportTelegramReq
	_ = json.NewDecoder(r.Body).Decode(&req)
	if err := h.svc.SendTelegramTest(r.Context(), req.Text); err != nil {
		handleSupportErr(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}

func (h *Support) TelegramWebhook(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", "method not allowed")
		return
	}
	cfg, err := h.svc.GetTelegramSettings(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "telegram config failed")
		return
	}
	secret := strings.TrimSpace(chi.URLParam(r, "secret"))
	if secret == "" || strings.TrimSpace(cfg.WebhookSecret) == "" {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "webhook forbidden")
		return
	}
	if subtle.ConstantTimeCompare([]byte(secret), []byte(cfg.WebhookSecret)) != 1 {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "webhook forbidden")
		return
	}
	raw, err := io.ReadAll(io.LimitReader(r.Body, 1<<20))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid payload")
		return
	}
	if err := h.svc.ProcessTelegramUpdate(r.Context(), raw); err != nil {
		handleSupportErr(w, err)
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"ok": true})
}

func parseTicketID(raw string) (int64, error) {
	id, err := strconv.ParseInt(strings.TrimSpace(raw), 10, 64)
	if err != nil || id <= 0 {
		return 0, errors.New("invalid id")
	}
	return id, nil
}

func handleSupportErr(w http.ResponseWriter, err error) {
	switch {
	case errors.Is(err, support.ErrNotFound):
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "support ticket not found")
	case errors.Is(err, support.ErrForbidden):
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "forbidden")
	case errors.Is(err, support.ErrInvalidInput),
		errors.Is(err, support.ErrInvalidStatus),
		errors.Is(err, support.ErrInvalidType),
		errors.Is(err, support.ErrInvalidTicket),
		errors.Is(err, support.ErrInvalidMessage):
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid support payload")
	default:
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "support request failed")
	}
}

func (h *Support) serveStream(w http.ResponseWriter, r *http.Request, userID *uuid.UUID, admin bool) {
	flusher, ok := w.(http.Flusher)
	if !ok {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "streaming not supported")
		return
	}

	w.Header().Set("Content-Type", "text/event-stream")
	w.Header().Set("Cache-Control", "no-cache")
	w.Header().Set("Connection", "keep-alive")
	w.Header().Set("X-Accel-Buffering", "no")

	ch, unsubscribe := h.svc.Subscribe(userID, admin)
	defer unsubscribe()

	_, _ = fmt.Fprintf(w, "event: ready\ndata: {\"ok\":true}\n\n")
	flusher.Flush()

	heartbeat := time.NewTicker(20 * time.Second)
	defer heartbeat.Stop()

	ctx := r.Context()
	for {
		select {
		case <-ctx.Done():
			return
		case <-heartbeat.C:
			_, _ = fmt.Fprintf(w, ": ping\n\n")
			flusher.Flush()
		case ev, ok := <-ch:
			if !ok {
				return
			}
			raw, _ := json.Marshal(ev)
			_, _ = fmt.Fprintf(w, "event: support.ticket\ndata: %s\n\n", string(raw))
			flusher.Flush()
		}
	}
}

func (h *Support) principalFromStreamRequest(r *http.Request) (*auth.Principal, bool) {
	if p, ok := auth.PrincipalFromContext(r.Context()); ok && p != nil {
		return p, true
	}
	raw := strings.TrimSpace(r.URL.Query().Get("access_token"))
	if raw == "" {
		return nil, false
	}
	claims, err := auth.ParseJWT([]byte(h.cfg.JWTSecret), raw)
	if err != nil {
		return nil, false
	}
	uid, err := uuid.Parse(claims.Subject)
	if err != nil {
		return nil, false
	}
	u, err := h.users.GetByID(r.Context(), uid)
	if err != nil || u.Status == "blocked" {
		return nil, false
	}
	pr := &auth.Principal{UserID: u.ID, Email: u.Email, Role: u.Role}
	if claims.Impersonator != "" {
		if impID, err := uuid.Parse(claims.Impersonator); err == nil {
			pr.ImpersonatorUserID = &impID
		}
	}
	return pr, true
}
