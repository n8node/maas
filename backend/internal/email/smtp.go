package email

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"io"
	"mime"
	"net"
	"net/mail"
	"net/smtp"
	"strconv"
	"strings"
	"time"

	"github.com/n8node/maas/backend/internal/config"
)

type Message struct {
	To       string
	Subject  string
	TextBody string
	HTMLBody string
}

type Sender interface {
	Send(context.Context, Message) error
}

type SMTPSender struct {
	host     string
	port     int
	username string
	password string
	from     mail.Address
	implicit bool
}

func NewSMTPSender(cfg *config.Config) (*SMTPSender, error) {
	if cfg == nil || strings.TrimSpace(cfg.SMTPHost) == "" {
		return nil, nil
	}
	from, err := mail.ParseAddress(strings.TrimSpace(cfg.SMTPFrom))
	if err != nil || from.Address == "" {
		return nil, errors.New("SMTP_FROM must be a valid email address")
	}
	if cfg.SMTPPort < 1 || cfg.SMTPPort > 65535 {
		return nil, errors.New("SMTP_PORT must be between 1 and 65535")
	}
	if (strings.TrimSpace(cfg.SMTPUsername) == "") != (strings.TrimSpace(cfg.SMTPPassword) == "") {
		return nil, errors.New("SMTP_USERNAME and SMTP_PASSWORD must be configured together")
	}
	return &SMTPSender{
		host: strings.TrimSpace(cfg.SMTPHost), port: cfg.SMTPPort,
		username: cfg.SMTPUsername, password: cfg.SMTPPassword,
		from:     mail.Address{Name: strings.TrimSpace(cfg.SMTPFromName), Address: from.Address},
		implicit: cfg.SMTPPort == 465,
	}, nil
}

func (s *SMTPSender) Send(ctx context.Context, message Message) error {
	if s == nil {
		return errors.New("email delivery is not configured")
	}
	to, err := mail.ParseAddress(strings.TrimSpace(message.To))
	if err != nil || to.Address == "" || !strings.EqualFold(to.Address, strings.TrimSpace(message.To)) {
		return errors.New("invalid email recipient")
	}
	if strings.TrimSpace(message.Subject) == "" || strings.ContainsAny(message.Subject, "\r\n") {
		return errors.New("invalid email subject")
	}
	if message.TextBody == "" && message.HTMLBody == "" {
		return errors.New("email message body is empty")
	}

	address := net.JoinHostPort(s.host, strconv.Itoa(s.port))
	dialer := &net.Dialer{Timeout: 15 * time.Second}
	connection, err := dialer.DialContext(ctx, "tcp", address)
	if err != nil {
		return fmt.Errorf("connect to SMTP server: %w", err)
	}
	closeDone := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = connection.Close()
		case <-closeDone:
		}
	}()
	defer close(closeDone)
	deadline := time.Now().Add(30 * time.Second)
	if ctxDeadline, ok := ctx.Deadline(); ok && ctxDeadline.Before(deadline) {
		deadline = ctxDeadline
	}
	if err := connection.SetDeadline(deadline); err != nil {
		_ = connection.Close()
		return err
	}

	if s.implicit {
		tlsConnection := tls.Client(connection, &tls.Config{ServerName: s.host, MinVersion: tls.VersionTLS12})
		if err := tlsConnection.HandshakeContext(ctx); err != nil {
			_ = connection.Close()
			return fmt.Errorf("start SMTP TLS: %w", err)
		}
		connection = tlsConnection
	}
	client, err := smtp.NewClient(connection, s.host)
	if err != nil {
		_ = connection.Close()
		return fmt.Errorf("initialize SMTP client: %w", err)
	}
	defer client.Close()
	if !s.implicit {
		if ok, _ := client.Extension("STARTTLS"); !ok {
			return errors.New("SMTP server does not support required STARTTLS encryption")
		}
		if err := client.StartTLS(&tls.Config{ServerName: s.host, MinVersion: tls.VersionTLS12}); err != nil {
			return fmt.Errorf("start SMTP TLS: %w", err)
		}
	}
	if s.username != "" {
		if ok, _ := client.Extension("AUTH"); !ok {
			return errors.New("SMTP server does not support authentication")
		}
		if err := client.Auth(smtp.PlainAuth("", s.username, s.password, s.host)); err != nil {
			return fmt.Errorf("authenticate with SMTP server: %w", err)
		}
	}
	if err := client.Mail(s.from.Address); err != nil {
		return fmt.Errorf("set SMTP sender: %w", err)
	}
	if err := client.Rcpt(to.Address); err != nil {
		return fmt.Errorf("set SMTP recipient: %w", err)
	}
	writer, err := client.Data()
	if err != nil {
		return fmt.Errorf("start SMTP message: %w", err)
	}
	if _, err := io.WriteString(writer, encodeMessage(s.from, *to, message)); err != nil {
		_ = writer.Close()
		return fmt.Errorf("write SMTP message: %w", err)
	}
	if err := writer.Close(); err != nil {
		return fmt.Errorf("send SMTP message: %w", err)
	}
	return client.Quit()
}

func encodeMessage(from, to mail.Address, message Message) string {
	var builder strings.Builder
	builder.WriteString("From: ")
	builder.WriteString(from.String())
	builder.WriteString("\r\nTo: ")
	builder.WriteString(to.String())
	builder.WriteString("\r\nSubject: ")
	builder.WriteString(mime.QEncoding.Encode("utf-8", message.Subject))
	builder.WriteString("\r\nMIME-Version: 1.0\r\n")
	if message.TextBody != "" && message.HTMLBody != "" {
		boundary := fmt.Sprintf("mnemoniqa-%d", time.Now().UnixNano())
		builder.WriteString("Content-Type: multipart/alternative; boundary=\"")
		builder.WriteString(boundary)
		builder.WriteString("\"\r\n\r\n--")
		builder.WriteString(boundary)
		builder.WriteString("\r\nContent-Type: text/plain; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n")
		builder.WriteString(normalizeLineEndings(message.TextBody))
		builder.WriteString("\r\n--")
		builder.WriteString(boundary)
		builder.WriteString("\r\nContent-Type: text/html; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n")
		builder.WriteString(normalizeLineEndings(message.HTMLBody))
		builder.WriteString("\r\n--")
		builder.WriteString(boundary)
		builder.WriteString("--\r\n")
		return builder.String()
	}
	body, contentType := message.TextBody, "text/plain"
	if message.HTMLBody != "" {
		body, contentType = message.HTMLBody, "text/html"
	}
	builder.WriteString("Content-Type: ")
	builder.WriteString(contentType)
	builder.WriteString("; charset=utf-8\r\nContent-Transfer-Encoding: 8bit\r\n\r\n")
	builder.WriteString(normalizeLineEndings(body))
	builder.WriteString("\r\n")
	return builder.String()
}

func normalizeLineEndings(input string) string {
	input = strings.ReplaceAll(input, "\r\n", "\n")
	input = strings.ReplaceAll(input, "\r", "\n")
	return strings.ReplaceAll(input, "\n", "\r\n")
}
