-- +goose Up
CREATE TABLE IF NOT EXISTS support_ticket_telegram_topics (
  ticket_id BIGINT PRIMARY KEY REFERENCES support_tickets(id) ON DELETE CASCADE,
  chat_id TEXT NOT NULL,
  message_thread_id BIGINT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  UNIQUE(chat_id, message_thread_id)
);

CREATE TABLE IF NOT EXISTS support_telegram_updates (
  update_id BIGINT PRIMARY KEY,
  received_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- +goose Down
DROP TABLE IF EXISTS support_telegram_updates;
DROP TABLE IF EXISTS support_ticket_telegram_topics;
