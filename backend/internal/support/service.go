package support

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/repository"
)

var (
	ErrNotFound       = errors.New("support ticket not found")
	ErrForbidden      = errors.New("forbidden")
	ErrInvalidInput   = errors.New("invalid support input")
	ErrInvalidStatus  = errors.New("invalid ticket status")
	ErrInvalidType    = errors.New("invalid ticket type")
	ErrInvalidTicket  = errors.New("invalid ticket")
	ErrInvalidMessage = errors.New("invalid message")
)

type TicketStatus string

const (
	StatusOpen     TicketStatus = "open"
	StatusPending  TicketStatus = "pending"
	StatusResolved TicketStatus = "resolved"
	StatusClosed   TicketStatus = "closed"
)

type TicketCategory string

const (
	CategoryBilling   TicketCategory = "billing"
	CategoryTechnical TicketCategory = "technical"
	CategoryFeature   TicketCategory = "feature"
	CategoryGeneral   TicketCategory = "general"
)

type TicketPriority string

const (
	PriorityNormal TicketPriority = "normal"
	PriorityHigh   TicketPriority = "high"
	PriorityUrgent TicketPriority = "urgent"
)

type TicketMessage struct {
	ID           int64      `json:"id"`
	TicketID     int64      `json:"ticket_id"`
	SenderType   string     `json:"sender_type"`
	SenderUserID *uuid.UUID `json:"sender_user_id,omitempty"`
	SenderName   string     `json:"sender_name"`
	Body         string     `json:"body"`
	CreatedAt    time.Time  `json:"created_at"`
}

type Ticket struct {
	ID              int64          `json:"id"`
	UserID          uuid.UUID      `json:"user_id"`
	UserEmail       string         `json:"user_email,omitempty"`
	Subject         string         `json:"subject"`
	Category        TicketCategory `json:"category"`
	Priority        TicketPriority `json:"priority"`
	Status          TicketStatus   `json:"status"`
	CreatedAt       time.Time      `json:"created_at"`
	UpdatedAt       time.Time      `json:"updated_at"`
	LastMessageAt   time.Time      `json:"last_message_at"`
	LastMessageText string         `json:"last_message_text,omitempty"`
}

type TicketThread struct {
	Ticket   Ticket          `json:"ticket"`
	Messages []TicketMessage `json:"messages"`
}

type ListTicketsFilter struct {
	Status TicketStatus
	Query  string
	Limit  int
	Offset int
}

type CreateTicketInput struct {
	UserID      uuid.UUID
	UserEmail   string
	Subject     string
	Category    TicketCategory
	Priority    TicketPriority
	Description string
}

type AddMessageInput struct {
	TicketID      int64
	SenderType    string
	SenderUserID  *uuid.UUID
	SenderName    string
	Body          string
	ReopenIfDone  bool
	StatusOnReply *TicketStatus
}

type TelegramSettings struct {
	Enabled         bool   `json:"enabled"`
	BotToken        string `json:"bot_token"`
	ChatID          string `json:"chat_id"`
	MessageTemplate string `json:"message_template"`
}

type Service struct {
	pool     *pgxpool.Pool
	platform *repository.PlatformSettingsRepo

	subsMu  sync.Mutex
	nextSub uint64
	streams map[uint64]streamSubscriber
}

func NewService(pool *pgxpool.Pool, platform *repository.PlatformSettingsRepo) *Service {
	return &Service{
		pool:     pool,
		platform: platform,
		streams:  make(map[uint64]streamSubscriber),
	}
}

type StreamEvent struct {
	Type      string    `json:"type"`
	TicketID  int64     `json:"ticket_id"`
	UserID    string    `json:"user_id"`
	Status    string    `json:"status"`
	UpdatedAt time.Time `json:"updated_at"`
}

type streamSubscriber struct {
	userID *uuid.UUID
	admin  bool
	ch     chan StreamEvent
}

func (s *Service) Subscribe(userID *uuid.UUID, admin bool) (<-chan StreamEvent, func()) {
	s.subsMu.Lock()
	defer s.subsMu.Unlock()
	s.nextSub++
	id := s.nextSub
	ch := make(chan StreamEvent, 32)
	s.streams[id] = streamSubscriber{
		userID: userID,
		admin:  admin,
		ch:     ch,
	}
	return ch, func() {
		s.subsMu.Lock()
		sub, ok := s.streams[id]
		if ok {
			delete(s.streams, id)
			close(sub.ch)
		}
		s.subsMu.Unlock()
	}
}

func (s *Service) publishEvent(ev StreamEvent) {
	s.subsMu.Lock()
	defer s.subsMu.Unlock()
	for _, sub := range s.streams {
		if sub.admin {
			select {
			case sub.ch <- ev:
			default:
			}
			continue
		}
		if sub.userID == nil || sub.userID.String() != ev.UserID {
			continue
		}
		select {
		case sub.ch <- ev:
		default:
		}
	}
}

func (s *Service) ListUserTickets(ctx context.Context, userID uuid.UUID, f ListTicketsFilter) ([]Ticket, error) {
	return s.listTickets(ctx, &userID, f)
}

func (s *Service) ListAdminTickets(ctx context.Context, f ListTicketsFilter) ([]Ticket, error) {
	return s.listTickets(ctx, nil, f)
}

func (s *Service) listTickets(ctx context.Context, userID *uuid.UUID, f ListTicketsFilter) ([]Ticket, error) {
	status := normalizeStatus(f.Status)
	query := strings.TrimSpace(strings.ToLower(f.Query))
	limit := f.Limit
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	if f.Offset < 0 {
		f.Offset = 0
	}

	sql := `
SELECT
  t.id,
  t.user_id,
  COALESCE(u.email, '') AS user_email,
  t.subject,
  t.category,
  t.priority,
  t.status,
  t.created_at,
  t.updated_at,
  t.last_message_at,
  COALESCE(last_msg.body, '') AS last_message_text
FROM support_tickets t
JOIN users u ON u.id = t.user_id
LEFT JOIN LATERAL (
  SELECT m.body
  FROM support_ticket_messages m
  WHERE m.ticket_id = t.id
  ORDER BY m.created_at DESC, m.id DESC
  LIMIT 1
) last_msg ON true
WHERE ($1::uuid IS NULL OR t.user_id = $1)
  AND ($2::text = '' OR t.status = $2)
  AND (
    $3::text = '' OR
    lower(t.subject) LIKE '%' || $3 || '%' OR
    CAST(t.id AS text) LIKE '%' || $3 || '%' OR
    lower(COALESCE(last_msg.body, '')) LIKE '%' || $3 || '%' OR
    lower(u.email) LIKE '%' || $3 || '%'
  )
ORDER BY t.last_message_at DESC, t.id DESC
LIMIT $4 OFFSET $5`

	var uid any = nil
	if userID != nil {
		uid = *userID
	}
	rows, err := s.pool.Query(ctx, sql, uid, status, query, limit, f.Offset)
	if err != nil {
		return nil, fmt.Errorf("list support tickets: %w", err)
	}
	defer rows.Close()

	out := make([]Ticket, 0, limit)
	for rows.Next() {
		var t Ticket
		var category string
		var priority string
		var statusValue string
		if err := rows.Scan(
			&t.ID,
			&t.UserID,
			&t.UserEmail,
			&t.Subject,
			&category,
			&priority,
			&statusValue,
			&t.CreatedAt,
			&t.UpdatedAt,
			&t.LastMessageAt,
			&t.LastMessageText,
		); err != nil {
			return nil, fmt.Errorf("scan support ticket: %w", err)
		}
		t.Category = TicketCategory(category)
		t.Priority = TicketPriority(priority)
		t.Status = TicketStatus(statusValue)
		out = append(out, t)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate support tickets: %w", err)
	}
	return out, nil
}

func (s *Service) GetUserTicket(ctx context.Context, userID uuid.UUID, ticketID int64) (*TicketThread, error) {
	return s.getTicket(ctx, &userID, ticketID)
}

func (s *Service) GetAdminTicket(ctx context.Context, ticketID int64) (*TicketThread, error) {
	return s.getTicket(ctx, nil, ticketID)
}

func (s *Service) getTicket(ctx context.Context, userID *uuid.UUID, ticketID int64) (*TicketThread, error) {
	if ticketID <= 0 {
		return nil, ErrInvalidTicket
	}
	where := "t.id = $1"
	args := []any{ticketID}
	if userID != nil {
		where += " AND t.user_id = $2"
		args = append(args, *userID)
	}
	row := s.pool.QueryRow(ctx, `
SELECT
  t.id,
  t.user_id,
  COALESCE(u.email, '') AS user_email,
  t.subject,
  t.category,
  t.priority,
  t.status,
  t.created_at,
  t.updated_at,
  t.last_message_at
FROM support_tickets t
JOIN users u ON u.id = t.user_id
WHERE `+where, args...)

	var ticket Ticket
	var category string
	var priority string
	var statusValue string
	if err := row.Scan(
		&ticket.ID,
		&ticket.UserID,
		&ticket.UserEmail,
		&ticket.Subject,
		&category,
		&priority,
		&statusValue,
		&ticket.CreatedAt,
		&ticket.UpdatedAt,
		&ticket.LastMessageAt,
	); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, ErrNotFound
		}
		return nil, fmt.Errorf("get support ticket: %w", err)
	}
	ticket.Category = TicketCategory(category)
	ticket.Priority = TicketPriority(priority)
	ticket.Status = TicketStatus(statusValue)

	messages, err := s.listMessages(ctx, ticketID)
	if err != nil {
		return nil, err
	}
	return &TicketThread{Ticket: ticket, Messages: messages}, nil
}

func (s *Service) listMessages(ctx context.Context, ticketID int64) ([]TicketMessage, error) {
	rows, err := s.pool.Query(ctx, `
SELECT id, ticket_id, sender_type, sender_user_id, sender_name, body, created_at
FROM support_ticket_messages
WHERE ticket_id = $1
ORDER BY created_at ASC, id ASC`, ticketID)
	if err != nil {
		return nil, fmt.Errorf("list support messages: %w", err)
	}
	defer rows.Close()

	out := make([]TicketMessage, 0, 16)
	for rows.Next() {
		var m TicketMessage
		if err := rows.Scan(&m.ID, &m.TicketID, &m.SenderType, &m.SenderUserID, &m.SenderName, &m.Body, &m.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan support message: %w", err)
		}
		out = append(out, m)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate support messages: %w", err)
	}
	return out, nil
}

func (s *Service) CreateTicket(ctx context.Context, in CreateTicketInput) (*TicketThread, error) {
	subject := strings.TrimSpace(in.Subject)
	description := strings.TrimSpace(in.Description)
	if in.UserID == uuid.Nil || strings.TrimSpace(in.UserEmail) == "" || subject == "" || description == "" {
		return nil, ErrInvalidInput
	}
	category := normalizeCategory(in.Category)
	priority := normalizePriority(in.Priority)
	if category == "" || priority == "" {
		return nil, ErrInvalidType
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return nil, fmt.Errorf("begin create support ticket tx: %w", err)
	}
	defer tx.Rollback(ctx)

	var ticketID int64
	var createdAt time.Time
	var updatedAt time.Time
	var lastMessageAt time.Time
	err = tx.QueryRow(ctx, `
INSERT INTO support_tickets (
  user_id, subject, category, priority, status, created_at, updated_at, last_message_at
) VALUES ($1, $2, $3, $4, 'open', now(), now(), now())
RETURNING id, created_at, updated_at, last_message_at`,
		in.UserID,
		subject,
		string(category),
		string(priority),
	).Scan(&ticketID, &createdAt, &updatedAt, &lastMessageAt)
	if err != nil {
		return nil, fmt.Errorf("insert support ticket: %w", err)
	}

	_, err = tx.Exec(ctx, `
INSERT INTO support_ticket_messages (
  ticket_id, sender_type, sender_user_id, sender_name, body, created_at
) VALUES ($1, 'user', $2, $3, $4, now())`,
		ticketID,
		in.UserID,
		in.UserEmail,
		description,
	)
	if err != nil {
		return nil, fmt.Errorf("insert support message: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return nil, fmt.Errorf("commit support ticket: %w", err)
	}

	thread, err := s.GetUserTicket(ctx, in.UserID, ticketID)
	if err != nil {
		return nil, err
	}

	go func() {
		_ = s.sendTicketCreatedTelegram(context.Background(), thread.Ticket, description)
	}()
	s.publishEvent(StreamEvent{
		Type:      "ticket_created",
		TicketID:  thread.Ticket.ID,
		UserID:    thread.Ticket.UserID.String(),
		Status:    string(thread.Ticket.Status),
		UpdatedAt: thread.Ticket.UpdatedAt,
	})

	return thread, nil
}

func (s *Service) AddUserMessage(ctx context.Context, userID uuid.UUID, userEmail string, ticketID int64, body string) (*TicketThread, error) {
	thread, err := s.GetUserTicket(ctx, userID, ticketID)
	if err != nil {
		return nil, err
	}
	if thread.Ticket.UserID != userID {
		return nil, ErrForbidden
	}
	if err := s.addMessage(ctx, AddMessageInput{
		TicketID:      ticketID,
		SenderType:    "user",
		SenderUserID:  &userID,
		SenderName:    userEmail,
		Body:          body,
		ReopenIfDone:  true,
		StatusOnReply: ptrStatus(StatusOpen),
	}); err != nil {
		return nil, err
	}
	thread, err = s.GetUserTicket(ctx, userID, ticketID)
	if err != nil {
		return nil, err
	}
	s.publishEvent(StreamEvent{
		Type:      "message_created",
		TicketID:  thread.Ticket.ID,
		UserID:    thread.Ticket.UserID.String(),
		Status:    string(thread.Ticket.Status),
		UpdatedAt: thread.Ticket.UpdatedAt,
	})
	return thread, nil
}

func (s *Service) AddAdminMessage(ctx context.Context, adminID uuid.UUID, adminEmail string, ticketID int64, body string) (*TicketThread, error) {
	if adminID == uuid.Nil || strings.TrimSpace(adminEmail) == "" {
		return nil, ErrInvalidInput
	}
	if _, err := s.GetAdminTicket(ctx, ticketID); err != nil {
		return nil, err
	}
	if err := s.addMessage(ctx, AddMessageInput{
		TicketID:      ticketID,
		SenderType:    "admin",
		SenderUserID:  &adminID,
		SenderName:    adminEmail,
		Body:          body,
		ReopenIfDone:  true,
		StatusOnReply: ptrStatus(StatusPending),
	}); err != nil {
		return nil, err
	}
	thread, err := s.GetAdminTicket(ctx, ticketID)
	if err != nil {
		return nil, err
	}
	s.publishEvent(StreamEvent{
		Type:      "message_created",
		TicketID:  thread.Ticket.ID,
		UserID:    thread.Ticket.UserID.String(),
		Status:    string(thread.Ticket.Status),
		UpdatedAt: thread.Ticket.UpdatedAt,
	})
	return thread, nil
}

func (s *Service) addMessage(ctx context.Context, in AddMessageInput) error {
	body := strings.TrimSpace(in.Body)
	if in.TicketID <= 0 || body == "" {
		return ErrInvalidMessage
	}
	if in.SenderType != "user" && in.SenderType != "admin" {
		return ErrInvalidType
	}
	name := strings.TrimSpace(in.SenderName)
	if name == "" {
		return ErrInvalidInput
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin support message tx: %w", err)
	}
	defer tx.Rollback(ctx)

	var currentStatus string
	err = tx.QueryRow(ctx, `SELECT status FROM support_tickets WHERE id = $1 FOR UPDATE`, in.TicketID).Scan(&currentStatus)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("load ticket for message: %w", err)
	}

	_, err = tx.Exec(ctx, `
INSERT INTO support_ticket_messages (
  ticket_id, sender_type, sender_user_id, sender_name, body, created_at
) VALUES ($1, $2, $3, $4, $5, now())`,
		in.TicketID,
		in.SenderType,
		in.SenderUserID,
		name,
		body,
	)
	if err != nil {
		return fmt.Errorf("insert ticket message: %w", err)
	}

	nextStatus := TicketStatus(currentStatus)
	if in.StatusOnReply != nil {
		nextStatus = *in.StatusOnReply
	}
	if in.ReopenIfDone && (currentStatus == string(StatusResolved) || currentStatus == string(StatusClosed)) {
		nextStatus = StatusOpen
	}

	_, err = tx.Exec(ctx, `
UPDATE support_tickets
SET status = $2, updated_at = now(), last_message_at = now()
WHERE id = $1`,
		in.TicketID,
		string(nextStatus),
	)
	if err != nil {
		return fmt.Errorf("update ticket after message: %w", err)
	}

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit ticket message: %w", err)
	}
	return nil
}

func (s *Service) UpdateUserTicketStatus(ctx context.Context, userID uuid.UUID, ticketID int64, status TicketStatus) error {
	thread, err := s.GetUserTicket(ctx, userID, ticketID)
	if err != nil {
		return err
	}
	if thread.Ticket.UserID != userID {
		return ErrForbidden
	}
	return s.updateTicketStatus(ctx, ticketID, status)
}

func (s *Service) UpdateAdminTicketStatus(ctx context.Context, ticketID int64, status TicketStatus) error {
	if _, err := s.GetAdminTicket(ctx, ticketID); err != nil {
		return err
	}
	return s.updateTicketStatus(ctx, ticketID, status)
}

func (s *Service) updateTicketStatus(ctx context.Context, ticketID int64, status TicketStatus) error {
	next := normalizeStatus(status)
	if next == "" {
		return ErrInvalidStatus
	}
	var uid uuid.UUID
	var updatedAt time.Time
	tag, err := s.pool.Exec(ctx, `
UPDATE support_tickets
SET status = $2, updated_at = now()
WHERE id = $1`, ticketID, next)
	if err != nil {
		return fmt.Errorf("update support status: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrNotFound
	}
	if err := s.pool.QueryRow(ctx, `SELECT user_id, updated_at FROM support_tickets WHERE id = $1`, ticketID).Scan(&uid, &updatedAt); err == nil {
		s.publishEvent(StreamEvent{
			Type:      "status_changed",
			TicketID:  ticketID,
			UserID:    uid.String(),
			Status:    string(next),
			UpdatedAt: updatedAt,
		})
	}
	return nil
}

func (s *Service) GetTelegramSettings(ctx context.Context) (TelegramSettings, error) {
	cfg := TelegramSettings{
		Enabled:         false,
		BotToken:        "",
		ChatID:          "",
		MessageTemplate: defaultTelegramTemplate(),
	}
	raw, ok, err := s.platform.Get(ctx, "support_telegram_settings")
	if err != nil {
		return cfg, fmt.Errorf("load telegram settings: %w", err)
	}
	if !ok || strings.TrimSpace(raw) == "" {
		return cfg, nil
	}
	if err := json.Unmarshal([]byte(raw), &cfg); err != nil {
		return cfg, fmt.Errorf("parse telegram settings: %w", err)
	}
	if strings.TrimSpace(cfg.MessageTemplate) == "" {
		cfg.MessageTemplate = defaultTelegramTemplate()
	}
	return cfg, nil
}

func (s *Service) UpdateTelegramSettings(ctx context.Context, in TelegramSettings) (TelegramSettings, error) {
	cfg := TelegramSettings{
		Enabled:         in.Enabled,
		BotToken:        strings.TrimSpace(in.BotToken),
		ChatID:          strings.TrimSpace(in.ChatID),
		MessageTemplate: strings.TrimSpace(in.MessageTemplate),
	}
	if cfg.MessageTemplate == "" {
		cfg.MessageTemplate = defaultTelegramTemplate()
	}
	if cfg.Enabled && (cfg.BotToken == "" || cfg.ChatID == "") {
		return cfg, ErrInvalidInput
	}
	raw, err := json.Marshal(cfg)
	if err != nil {
		return cfg, fmt.Errorf("marshal telegram settings: %w", err)
	}
	if err := s.platform.Upsert(ctx, "support_telegram_settings", string(raw)); err != nil {
		return cfg, fmt.Errorf("save telegram settings: %w", err)
	}
	return cfg, nil
}

func (s *Service) SendTelegramTest(ctx context.Context, text string) error {
	cfg, err := s.GetTelegramSettings(ctx)
	if err != nil {
		return err
	}
	if strings.TrimSpace(cfg.BotToken) == "" || strings.TrimSpace(cfg.ChatID) == "" {
		return ErrInvalidInput
	}
	msg := strings.TrimSpace(text)
	if msg == "" {
		msg = "Test notification from Mnemoniqa support module."
	}
	return sendTelegramMessage(ctx, cfg.BotToken, cfg.ChatID, msg)
}

func (s *Service) sendTicketCreatedTelegram(ctx context.Context, ticket Ticket, firstMessage string) error {
	cfg, err := s.GetTelegramSettings(ctx)
	if err != nil {
		return err
	}
	if !cfg.Enabled || strings.TrimSpace(cfg.BotToken) == "" || strings.TrimSpace(cfg.ChatID) == "" {
		return nil
	}
	text := renderTemplate(cfg.MessageTemplate, map[string]string{
		"ticket_id":  strconv.FormatInt(ticket.ID, 10),
		"user_email": ticket.UserEmail,
		"subject":    ticket.Subject,
		"category":   string(ticket.Category),
		"priority":   string(ticket.Priority),
		"status":     string(ticket.Status),
		"message":    firstMessage,
	})
	return sendTelegramMessage(ctx, cfg.BotToken, cfg.ChatID, text)
}

func sendTelegramMessage(ctx context.Context, botToken string, chatID string, text string) error {
	payload := map[string]any{
		"chat_id": chatID,
		"text":    text,
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return fmt.Errorf("marshal telegram payload: %w", err)
	}

	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		fmt.Sprintf("https://api.telegram.org/bot%s/sendMessage", botToken),
		bytes.NewReader(body),
	)
	if err != nil {
		return fmt.Errorf("build telegram request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return fmt.Errorf("telegram request failed: %w", err)
	}
	defer resp.Body.Close()

	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return fmt.Errorf("telegram send failed: status %d", resp.StatusCode)
	}
	return nil
}

func renderTemplate(tpl string, values map[string]string) string {
	msg := tpl
	for key, value := range values {
		msg = strings.ReplaceAll(msg, "{{"+key+"}}", value)
	}
	return msg
}

func defaultTelegramTemplate() string {
	return "New support ticket #{{ticket_id}}\nFrom: {{user_email}}\nCategory: {{category}}\nPriority: {{priority}}\nSubject: {{subject}}\nMessage:\n{{message}}"
}

func normalizeCategory(v TicketCategory) TicketCategory {
	switch strings.ToLower(strings.TrimSpace(string(v))) {
	case string(CategoryBilling):
		return CategoryBilling
	case string(CategoryTechnical):
		return CategoryTechnical
	case string(CategoryFeature):
		return CategoryFeature
	case string(CategoryGeneral):
		return CategoryGeneral
	default:
		return ""
	}
}

func normalizePriority(v TicketPriority) TicketPriority {
	switch strings.ToLower(strings.TrimSpace(string(v))) {
	case string(PriorityNormal):
		return PriorityNormal
	case string(PriorityHigh):
		return PriorityHigh
	case string(PriorityUrgent):
		return PriorityUrgent
	default:
		return ""
	}
}

func normalizeStatus(v TicketStatus) TicketStatus {
	switch strings.ToLower(strings.TrimSpace(string(v))) {
	case "", "all":
		return ""
	case string(StatusOpen):
		return StatusOpen
	case string(StatusPending):
		return StatusPending
	case string(StatusResolved):
		return StatusResolved
	case string(StatusClosed):
		return StatusClosed
	default:
		return ""
	}
}

func ptrStatus(v TicketStatus) *TicketStatus {
	return &v
}
