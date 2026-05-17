package support

import (
	"bytes"
	"context"
	"crypto/rand"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"net/url"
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
	ID                    int64          `json:"id"`
	UserID                uuid.UUID      `json:"user_id"`
	UserEmail             string         `json:"user_email,omitempty"`
	Subject               string         `json:"subject"`
	Category              TicketCategory `json:"category"`
	Priority              TicketPriority `json:"priority"`
	Status                TicketStatus   `json:"status"`
	CreatedAt             time.Time      `json:"created_at"`
	UpdatedAt             time.Time      `json:"updated_at"`
	LastMessageAt         time.Time      `json:"last_message_at"`
	LastMessageText       string         `json:"last_message_text,omitempty"`
	LastMessageSenderType string         `json:"last_message_sender_type,omitempty"`
}

type TicketThread struct {
	Ticket   Ticket          `json:"ticket"`
	Messages []TicketMessage `json:"messages"`
	Events   []TicketEvent   `json:"events"`
}

type TicketEvent struct {
	ID        int64     `json:"id"`
	TicketID  int64     `json:"ticket_id"`
	EventType string    `json:"event_type"`
	ActorType string    `json:"actor_type"`
	ActorName string    `json:"actor_name"`
	Details   string    `json:"details"`
	CreatedAt time.Time `json:"created_at"`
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
	Enabled                bool   `json:"enabled"`
	BotToken               string `json:"bot_token"`
	ChatID                 string `json:"chat_id"`
	WebhookSecret          string `json:"webhook_secret"`
	MessageTemplate        string `json:"message_template"`
	CreateNewTopicOnReopen bool   `json:"create_new_topic_on_reopen"`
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

type telegramUpdate struct {
	UpdateID int64 `json:"update_id"`
	Message  *struct {
		MessageID       int64  `json:"message_id"`
		MessageThreadID int64  `json:"message_thread_id"`
		Text            string `json:"text"`
		Chat            struct {
			ID int64 `json:"id"`
		} `json:"chat"`
		From struct {
			IsBot     bool   `json:"is_bot"`
			Username  string `json:"username"`
			FirstName string `json:"first_name"`
			LastName  string `json:"last_name"`
		} `json:"from"`
	} `json:"message"`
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
  COALESCE(last_msg.body, '') AS last_message_text,
  COALESCE(last_msg.sender_type, '') AS last_message_sender_type
FROM support_tickets t
JOIN users u ON u.id = t.user_id
LEFT JOIN LATERAL (
  SELECT m.body, m.sender_type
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
			&t.LastMessageSenderType,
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
	events, err := s.listEvents(ctx, ticketID)
	if err != nil {
		return nil, err
	}
	return &TicketThread{Ticket: ticket, Messages: messages, Events: events}, nil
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

func (s *Service) listEvents(ctx context.Context, ticketID int64) ([]TicketEvent, error) {
	rows, err := s.pool.Query(ctx, `
SELECT id, ticket_id, event_type, actor_type, actor_name, details::text, created_at
FROM support_ticket_events
WHERE ticket_id = $1
ORDER BY created_at ASC, id ASC`, ticketID)
	if err != nil {
		return nil, fmt.Errorf("list support events: %w", err)
	}
	defer rows.Close()

	out := make([]TicketEvent, 0, 16)
	for rows.Next() {
		var ev TicketEvent
		if err := rows.Scan(&ev.ID, &ev.TicketID, &ev.EventType, &ev.ActorType, &ev.ActorName, &ev.Details, &ev.CreatedAt); err != nil {
			return nil, fmt.Errorf("scan support event: %w", err)
		}
		out = append(out, ev)
	}
	if err := rows.Err(); err != nil {
		return nil, fmt.Errorf("iterate support events: %w", err)
	}
	return out, nil
}

func (s *Service) appendEvent(ctx context.Context, ticketID int64, eventType, actorType, actorName string, details map[string]any) error {
	if ticketID <= 0 || strings.TrimSpace(eventType) == "" {
		return nil
	}
	if details == nil {
		details = map[string]any{}
	}
	raw, err := json.Marshal(details)
	if err != nil {
		return fmt.Errorf("marshal support event details: %w", err)
	}
	_, err = s.pool.Exec(ctx, `
INSERT INTO support_ticket_events (ticket_id, event_type, actor_type, actor_name, details, created_at)
VALUES ($1, $2, $3, $4, $5::jsonb, now())`,
		ticketID,
		strings.TrimSpace(eventType),
		strings.TrimSpace(actorType),
		strings.TrimSpace(actorName),
		string(raw),
	)
	if err != nil {
		return fmt.Errorf("insert support event: %w", err)
	}
	return nil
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
	_ = s.appendEvent(ctx, ticketID, "ticket_created", "user", in.UserEmail, map[string]any{
		"subject":  subject,
		"category": category,
		"priority": priority,
	})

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
	_ = s.appendEvent(ctx, ticketID, "message_from_user", "user", userEmail, map[string]any{
		"length": len(strings.TrimSpace(body)),
	})
	go func() {
		_ = s.sendTicketMessageToTelegram(context.Background(), thread.Ticket, "user", userEmail, body)
	}()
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
	_ = s.appendEvent(ctx, ticketID, "message_from_admin", "admin", adminEmail, map[string]any{
		"length": len(strings.TrimSpace(body)),
	})
	go func() {
		_ = s.sendTicketMessageToTelegram(context.Background(), thread.Ticket, "admin", adminEmail, body)
	}()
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
	if TicketStatus(currentStatus) != nextStatus {
		_ = s.appendEvent(ctx, in.TicketID, "status_changed", "system", "system", map[string]any{
			"from": currentStatus,
			"to":   string(nextStatus),
		})
	}
	if (currentStatus == string(StatusResolved) || currentStatus == string(StatusClosed)) && nextStatus == StatusOpen {
		if ticket, err := s.loadTicketForTelegram(ctx, in.TicketID); err == nil {
			go func(t Ticket) {
				_ = s.syncTelegramTopicForStatusChange(context.Background(), t, TicketStatus(currentStatus), nextStatus)
			}(ticket)
		}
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
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return fmt.Errorf("begin status update tx: %w", err)
	}
	defer tx.Rollback(ctx)

	var ticket Ticket
	var prevStatus string
	var category string
	var priority string
	err = tx.QueryRow(ctx, `
SELECT t.id, t.user_id, COALESCE(u.email, ''), t.subject, t.category, t.priority, t.status
FROM support_tickets t
JOIN users u ON u.id = t.user_id
WHERE t.id = $1
FOR UPDATE`, ticketID).Scan(
		&ticket.ID,
		&ticket.UserID,
		&ticket.UserEmail,
		&ticket.Subject,
		&category,
		&priority,
		&prevStatus,
	)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return ErrNotFound
		}
		return fmt.Errorf("load ticket before status update: %w", err)
	}
	ticket.Category = TicketCategory(category)
	ticket.Priority = TicketPriority(priority)

	err = tx.QueryRow(ctx, `
UPDATE support_tickets
SET status = $2, updated_at = now()
WHERE id = $1
RETURNING updated_at`, ticketID, next).Scan(&ticket.UpdatedAt)
	if err != nil {
		return fmt.Errorf("update support status: %w", err)
	}
	ticket.Status = next

	if err := tx.Commit(ctx); err != nil {
		return fmt.Errorf("commit status update: %w", err)
	}

	s.publishEvent(StreamEvent{
		Type:      "status_changed",
		TicketID:  ticketID,
		UserID:    ticket.UserID.String(),
		Status:    string(next),
		UpdatedAt: ticket.UpdatedAt,
	})
	_ = s.appendEvent(ctx, ticketID, "status_changed", "admin", "admin", map[string]any{
		"from": prevStatus,
		"to":   string(next),
	})
	go func() {
		_ = s.syncTelegramTopicForStatusChange(context.Background(), ticket, TicketStatus(prevStatus), next)
	}()
	return nil
}

func (s *Service) loadTicketForTelegram(ctx context.Context, ticketID int64) (Ticket, error) {
	var ticket Ticket
	var category string
	var priority string
	var statusValue string
	err := s.pool.QueryRow(ctx, `
SELECT t.id, t.user_id, COALESCE(u.email, ''), t.subject, t.category, t.priority, t.status, t.updated_at
FROM support_tickets t
JOIN users u ON u.id = t.user_id
WHERE t.id = $1`, ticketID).Scan(
		&ticket.ID,
		&ticket.UserID,
		&ticket.UserEmail,
		&ticket.Subject,
		&category,
		&priority,
		&statusValue,
		&ticket.UpdatedAt,
	)
	if err != nil {
		return Ticket{}, err
	}
	ticket.Category = TicketCategory(category)
	ticket.Priority = TicketPriority(priority)
	ticket.Status = TicketStatus(statusValue)
	return ticket, nil
}

func (s *Service) GetTelegramSettings(ctx context.Context) (TelegramSettings, error) {
	cfg := TelegramSettings{
		Enabled:                false,
		BotToken:               "",
		ChatID:                 "",
		WebhookSecret:          "",
		MessageTemplate:        defaultTelegramTemplate(),
		CreateNewTopicOnReopen: false,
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
	prev, _ := s.GetTelegramSettings(ctx)
	cfg := TelegramSettings{
		Enabled:                in.Enabled,
		BotToken:               strings.TrimSpace(in.BotToken),
		ChatID:                 strings.TrimSpace(in.ChatID),
		WebhookSecret:          strings.TrimSpace(in.WebhookSecret),
		MessageTemplate:        strings.TrimSpace(in.MessageTemplate),
		CreateNewTopicOnReopen: in.CreateNewTopicOnReopen,
	}
	if isMaskedValue(cfg.BotToken) {
		cfg.BotToken = prev.BotToken
	}
	if isMaskedValue(cfg.WebhookSecret) {
		cfg.WebhookSecret = prev.WebhookSecret
	}
	if cfg.MessageTemplate == "" {
		cfg.MessageTemplate = defaultTelegramTemplate()
	}
	if cfg.WebhookSecret == "" {
		if strings.TrimSpace(prev.WebhookSecret) != "" {
			cfg.WebhookSecret = prev.WebhookSecret
		} else {
			secret, err := generateWebhookSecret()
			if err != nil {
				return cfg, fmt.Errorf("generate webhook secret: %w", err)
			}
			cfg.WebhookSecret = secret
		}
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
	return sendTelegramMessage(ctx, cfg.BotToken, cfg.ChatID, 0, msg)
}

func (s *Service) sendTicketCreatedTelegram(ctx context.Context, ticket Ticket, firstMessage string) error {
	cfg, err := s.GetTelegramSettings(ctx)
	if err != nil {
		return err
	}
	if !cfg.Enabled || strings.TrimSpace(cfg.BotToken) == "" || strings.TrimSpace(cfg.ChatID) == "" {
		return nil
	}
	threadID, err := s.ensureTelegramTopic(ctx, cfg, ticket)
	if err != nil {
		return err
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
	return sendTelegramMessage(ctx, cfg.BotToken, cfg.ChatID, threadID, text)
}

func (s *Service) sendTicketMessageToTelegram(ctx context.Context, ticket Ticket, senderType, senderName, body string) error {
	cfg, err := s.GetTelegramSettings(ctx)
	if err != nil {
		return err
	}
	if !cfg.Enabled || strings.TrimSpace(cfg.BotToken) == "" || strings.TrimSpace(cfg.ChatID) == "" {
		return nil
	}
	threadID, err := s.ensureTelegramTopic(ctx, cfg, ticket)
	if err != nil {
		return err
	}
	label := "User"
	if senderType == "admin" {
		label = "Admin"
	}
	text := fmt.Sprintf("[%s] %s\n%s", label, strings.TrimSpace(senderName), strings.TrimSpace(body))
	return sendTelegramMessage(ctx, cfg.BotToken, cfg.ChatID, threadID, text)
}

func sendTelegramMessage(ctx context.Context, botToken string, chatID string, messageThreadID int64, text string) error {
	payload := map[string]any{
		"chat_id": chatID,
		"text":    text,
	}
	if messageThreadID > 0 {
		payload["message_thread_id"] = messageThreadID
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
		respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 2000))
		if len(respBody) > 0 {
			return fmt.Errorf("telegram send failed: status %d body=%s", resp.StatusCode, string(respBody))
		}
		return fmt.Errorf("telegram send failed: status %d", resp.StatusCode)
	}
	return nil
}

func (s *Service) ensureTelegramTopic(ctx context.Context, cfg TelegramSettings, ticket Ticket) (int64, error) {
	var threadID int64
	err := s.pool.QueryRow(ctx, `
SELECT message_thread_id
FROM support_ticket_telegram_topics
WHERE ticket_id = $1`, ticket.ID).Scan(&threadID)
	if err == nil {
		return threadID, nil
	}
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return 0, fmt.Errorf("load telegram topic mapping: %w", err)
	}

	name := formatTopicName(ticket)
	createdThreadID, err := createForumTopic(ctx, cfg.BotToken, cfg.ChatID, name)
	if err != nil {
		return 0, err
	}

	_, err = s.pool.Exec(ctx, `
INSERT INTO support_ticket_telegram_topics (ticket_id, chat_id, message_thread_id, updated_at)
VALUES ($1, $2, $3, now())
ON CONFLICT (ticket_id)
DO UPDATE SET chat_id = EXCLUDED.chat_id, message_thread_id = EXCLUDED.message_thread_id, updated_at = now()`,
		ticket.ID, cfg.ChatID, createdThreadID)
	if err != nil {
		return 0, fmt.Errorf("store telegram topic mapping: %w", err)
	}
	_ = s.appendEvent(ctx, ticket.ID, "telegram_topic_created", "system", "telegram_bridge", map[string]any{
		"chat_id":           cfg.ChatID,
		"message_thread_id": createdThreadID,
	})
	return createdThreadID, nil
}

func (s *Service) syncTelegramTopicForStatusChange(ctx context.Context, ticket Ticket, prevStatus, nextStatus TicketStatus) error {
	cfg, err := s.GetTelegramSettings(ctx)
	if err != nil {
		return err
	}
	if !cfg.Enabled || strings.TrimSpace(cfg.BotToken) == "" || strings.TrimSpace(cfg.ChatID) == "" {
		return nil
	}

	mapping, ok, err := s.getTelegramTopicMapping(ctx, ticket.ID)
	if err != nil {
		return err
	}
	closing := nextStatus == StatusResolved || nextStatus == StatusClosed
	reopening := (prevStatus == StatusResolved || prevStatus == StatusClosed) && nextStatus == StatusOpen

	if closing {
		if !ok {
			return nil
		}
		if err := closeForumTopic(ctx, cfg.BotToken, mapping.ChatID, mapping.MessageThreadID); err != nil {
			return err
		}
		_ = s.appendEvent(ctx, ticket.ID, "telegram_topic_closed", "system", "telegram_bridge", map[string]any{
			"chat_id":           mapping.ChatID,
			"message_thread_id": mapping.MessageThreadID,
			"status":            string(nextStatus),
		})
		return nil
	}
	if !reopening {
		return nil
	}
	if cfg.CreateNewTopicOnReopen {
		_, err := s.ensureTelegramTopicForReopen(ctx, cfg, ticket)
		return err
	}
	if !ok {
		_, err := s.ensureTelegramTopicForReopen(ctx, cfg, ticket)
		return err
	}
	if err := reopenForumTopic(ctx, cfg.BotToken, mapping.ChatID, mapping.MessageThreadID); err != nil {
		if isTelegramTopicNotFound(err) {
			_, createErr := s.ensureTelegramTopicForReopen(ctx, cfg, ticket)
			if createErr == nil {
				_ = s.appendEvent(ctx, ticket.ID, "telegram_topic_reopen_fallback_created", "system", "telegram_bridge", map[string]any{
					"chat_id": mapping.ChatID,
				})
			}
			return createErr
		}
		return err
	}
	_ = s.appendEvent(ctx, ticket.ID, "telegram_topic_reopened", "system", "telegram_bridge", map[string]any{
		"chat_id":           mapping.ChatID,
		"message_thread_id": mapping.MessageThreadID,
	})
	return nil
}

type telegramTopicMapping struct {
	ChatID          string
	MessageThreadID int64
}

func (s *Service) getTelegramTopicMapping(ctx context.Context, ticketID int64) (telegramTopicMapping, bool, error) {
	var mapping telegramTopicMapping
	err := s.pool.QueryRow(ctx, `
SELECT chat_id, message_thread_id
FROM support_ticket_telegram_topics
WHERE ticket_id = $1`, ticketID).Scan(&mapping.ChatID, &mapping.MessageThreadID)
	if err == nil {
		return mapping, true, nil
	}
	if errors.Is(err, pgx.ErrNoRows) {
		return telegramTopicMapping{}, false, nil
	}
	return telegramTopicMapping{}, false, fmt.Errorf("load telegram topic mapping: %w", err)
}

func (s *Service) ensureTelegramTopicForReopen(ctx context.Context, cfg TelegramSettings, ticket Ticket) (int64, error) {
	name := formatTopicName(ticket) + " (reopened)"
	createdThreadID, err := createForumTopic(ctx, cfg.BotToken, cfg.ChatID, name)
	if err != nil {
		return 0, err
	}
	_, err = s.pool.Exec(ctx, `
INSERT INTO support_ticket_telegram_topics (ticket_id, chat_id, message_thread_id, updated_at)
VALUES ($1, $2, $3, now())
ON CONFLICT (ticket_id)
DO UPDATE SET chat_id = EXCLUDED.chat_id, message_thread_id = EXCLUDED.message_thread_id, updated_at = now()`,
		ticket.ID, cfg.ChatID, createdThreadID)
	if err != nil {
		return 0, fmt.Errorf("store telegram topic mapping on reopen: %w", err)
	}
	_ = s.appendEvent(ctx, ticket.ID, "telegram_topic_recreated", "system", "telegram_bridge", map[string]any{
		"chat_id":           cfg.ChatID,
		"message_thread_id": createdThreadID,
	})
	return createdThreadID, nil
}

func createForumTopic(ctx context.Context, botToken string, chatID string, name string) (int64, error) {
	payload := map[string]any{
		"chat_id": chatID,
		"name":    name,
	}
	body, err := json.Marshal(payload)
	if err != nil {
		return 0, fmt.Errorf("marshal createForumTopic payload: %w", err)
	}
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		fmt.Sprintf("https://api.telegram.org/bot%s/createForumTopic", botToken),
		bytes.NewReader(body),
	)
	if err != nil {
		return 0, fmt.Errorf("build createForumTopic request: %w", err)
	}
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return 0, fmt.Errorf("createForumTopic request failed: %w", err)
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 4000))
	if resp.StatusCode < 200 || resp.StatusCode >= 300 {
		return 0, fmt.Errorf("createForumTopic failed: status %d body=%s", resp.StatusCode, string(respBody))
	}
	var parsed struct {
		OK     bool `json:"ok"`
		Result struct {
			MessageThreadID int64 `json:"message_thread_id"`
		} `json:"result"`
	}
	if err := json.Unmarshal(respBody, &parsed); err != nil {
		return 0, fmt.Errorf("decode createForumTopic response: %w", err)
	}
	if !parsed.OK || parsed.Result.MessageThreadID <= 0 {
		return 0, fmt.Errorf("invalid createForumTopic response")
	}
	return parsed.Result.MessageThreadID, nil
}

func closeForumTopic(ctx context.Context, botToken string, chatID string, messageThreadID int64) error {
	_, err := telegramAPICall(ctx, botToken, "closeForumTopic", map[string]any{
		"chat_id":           chatID,
		"message_thread_id": messageThreadID,
	})
	return err
}

func reopenForumTopic(ctx context.Context, botToken string, chatID string, messageThreadID int64) error {
	_, err := telegramAPICall(ctx, botToken, "reopenForumTopic", map[string]any{
		"chat_id":           chatID,
		"message_thread_id": messageThreadID,
	})
	return err
}

type telegramAPIResp struct {
	OK          bool            `json:"ok"`
	Result      json.RawMessage `json:"result"`
	Description string          `json:"description"`
	ErrorCode   int             `json:"error_code"`
}

type telegramAPIError struct {
	Method      string
	StatusCode  int
	Description string
}

func (e *telegramAPIError) Error() string {
	return fmt.Sprintf("telegram %s failed: status %d description=%s", e.Method, e.StatusCode, e.Description)
}

func telegramAPICall(ctx context.Context, botToken string, method string, payload map[string]any) (telegramAPIResp, error) {
	var out telegramAPIResp
	body, err := json.Marshal(payload)
	if err != nil {
		return out, fmt.Errorf("marshal %s payload: %w", method, err)
	}
	req, err := http.NewRequestWithContext(
		ctx,
		http.MethodPost,
		fmt.Sprintf("https://api.telegram.org/bot%s/%s", botToken, method),
		bytes.NewReader(body),
	)
	if err != nil {
		return out, fmt.Errorf("build %s request: %w", method, err)
	}
	req.Header.Set("Content-Type", "application/json")
	client := &http.Client{Timeout: 10 * time.Second}
	resp, err := client.Do(req)
	if err != nil {
		return out, fmt.Errorf("%s request failed: %w", method, err)
	}
	defer resp.Body.Close()
	respBody, _ := io.ReadAll(io.LimitReader(resp.Body, 4000))
	_ = json.Unmarshal(respBody, &out)
	if resp.StatusCode < 200 || resp.StatusCode >= 300 || !out.OK {
		desc := strings.TrimSpace(out.Description)
		if desc == "" {
			desc = strings.TrimSpace(string(respBody))
		}
		return out, &telegramAPIError{
			Method:      method,
			StatusCode:  resp.StatusCode,
			Description: desc,
		}
	}
	return out, nil
}

func isTelegramTopicNotFound(err error) bool {
	var apiErr *telegramAPIError
	if !errors.As(err, &apiErr) {
		return false
	}
	msg := strings.ToLower(apiErr.Description)
	return strings.Contains(msg, "message thread not found") ||
		strings.Contains(msg, "topic not found") ||
		strings.Contains(msg, "thread not found")
}

func formatTopicName(ticket Ticket) string {
	subj := strings.TrimSpace(ticket.Subject)
	if len(subj) > 60 {
		subj = subj[:60] + "..."
	}
	return fmt.Sprintf("#%d %s", ticket.ID, subj)
}

func generateWebhookSecret() (string, error) {
	buf := make([]byte, 16)
	if _, err := rand.Read(buf); err != nil {
		return "", err
	}
	return hex.EncodeToString(buf), nil
}

func isMaskedValue(v string) bool {
	trimmed := strings.TrimSpace(v)
	if trimmed == "" {
		return false
	}
	if strings.Contains(trimmed, "*") {
		return true
	}
	if strings.Contains(trimmed, "%2A") {
		if decoded, err := url.QueryUnescape(trimmed); err == nil && strings.Contains(decoded, "*") {
			return true
		}
	}
	return false
}

func (s *Service) ProcessTelegramUpdate(ctx context.Context, raw []byte) error {
	var upd telegramUpdate
	if err := json.Unmarshal(raw, &upd); err != nil {
		return ErrInvalidInput
	}
	if upd.UpdateID == 0 {
		return nil
	}

	tag, err := s.pool.Exec(ctx, `
INSERT INTO support_telegram_updates (update_id, received_at)
VALUES ($1, now())
ON CONFLICT (update_id) DO NOTHING`, upd.UpdateID)
	if err != nil {
		return fmt.Errorf("store telegram update marker: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return nil
	}

	if upd.Message == nil {
		return nil
	}
	if upd.Message.From.IsBot {
		return nil
	}
	text := strings.TrimSpace(upd.Message.Text)
	if text == "" {
		return nil
	}
	if upd.Message.MessageThreadID <= 0 {
		return nil
	}

	cfg, err := s.GetTelegramSettings(ctx)
	if err != nil {
		return err
	}
	if strings.TrimSpace(cfg.ChatID) == "" {
		return nil
	}
	if strconv.FormatInt(upd.Message.Chat.ID, 10) != strings.TrimSpace(cfg.ChatID) {
		return nil
	}

	var ticketID int64
	err = s.pool.QueryRow(ctx, `
SELECT ticket_id
FROM support_ticket_telegram_topics
WHERE chat_id = $1 AND message_thread_id = $2`,
		cfg.ChatID,
		upd.Message.MessageThreadID,
	).Scan(&ticketID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return fmt.Errorf("resolve topic mapping: %w", err)
	}

	senderName := strings.TrimSpace(upd.Message.From.Username)
	if senderName != "" {
		senderName = "@" + senderName
	} else {
		senderName = strings.TrimSpace(strings.TrimSpace(upd.Message.From.FirstName + " " + upd.Message.From.LastName))
	}
	if senderName == "" {
		senderName = "Telegram admin"
	}

	if err := s.addMessage(ctx, AddMessageInput{
		TicketID:      ticketID,
		SenderType:    "admin",
		SenderUserID:  nil,
		SenderName:    senderName,
		Body:          text,
		ReopenIfDone:  true,
		StatusOnReply: ptrStatus(StatusPending),
	}); err != nil {
		return err
	}
	_ = s.appendEvent(ctx, ticketID, "message_from_telegram", "telegram", senderName, map[string]any{
		"message_thread_id": upd.Message.MessageThreadID,
		"message_id":        upd.Message.MessageID,
		"chat_id":           cfg.ChatID,
	})
	thread, err := s.GetAdminTicket(ctx, ticketID)
	if err != nil {
		return err
	}
	s.publishEvent(StreamEvent{
		Type:      "message_created",
		TicketID:  thread.Ticket.ID,
		UserID:    thread.Ticket.UserID.String(),
		Status:    string(thread.Ticket.Status),
		UpdatedAt: thread.Ticket.UpdatedAt,
	})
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
