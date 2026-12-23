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
	ReplyTo  string
}

type SMTPSettings struct {
	Host                string
	Port                int
	Username            string
	Password            string
	Encryption          string
	FromName            string
	FromEmail           string
	ReplyToEmail        string
	UseSavedCredentials bool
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
	replyTo  string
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
	encryption := "starttls"
	if cfg.SMTPPort == 465 {
		encryption = "tls"
	}
	fromName := strings.TrimSpace(cfg.SMTPFromName)
	if fromName == "" {
		fromName = "Mnemoniqa"
	}
	return NewSMTPSenderFromSettings(SMTPSettings{
		Host: strings.TrimSpace(cfg.SMTPHost), Port: cfg.SMTPPort,
		Username: cfg.SMTPUsername, Password: cfg.SMTPPassword,
		Encryption: encryption, FromName: fromName, FromEmail: from.Address,
	})
}

func NewSMTPSenderFromSettings(settings SMTPSettings) (*SMTPSender, error) {
	settings.Host = strings.TrimSpace(settings.Host)
	settings.Username = strings.TrimSpace(settings.Username)
	settings.FromName = strings.TrimSpace(settings.FromName)
	settings.FromEmail = strings.TrimSpace(settings.FromEmail)
	settings.ReplyToEmail = strings.TrimSpace(settings.ReplyToEmail)
	settings.Encryption = strings.ToLower(strings.TrimSpace(settings.Encryption))
	if settings.Host == "" || strings.ContainsAny(settings.Host, " \t\r\n/@") {
		return nil, errors.New("SMTP host is required and must be a hostname or IP address")
	}
	if settings.Port < 1 || settings.Port > 65535 {
		return nil, errors.New("SMTP port must be between 1 and 65535")
	}
	if settings.Encryption != "tls" && settings.Encryption != "starttls" {
		return nil, errors.New("SMTP encryption must be TLS or STARTTLS")
	}
	if (settings.Username == "") != (settings.Password == "") {
		return nil, errors.New("SMTP username and password must both be provided for authentication")
	}
	from, err := mail.ParseAddress(settings.FromEmail)
	if err != nil || from.Address == "" || !strings.EqualFold(from.Address, settings.FromEmail) {
		return nil, errors.New("From email must be a valid email address")
	}
	if strings.ContainsAny(settings.FromName, "\r\n") || settings.FromName == "" {
		return nil, errors.New("From name is required")
	}
	if settings.ReplyToEmail != "" {
		replyTo, err := mail.ParseAddress(settings.ReplyToEmail)
		if err != nil || replyTo.Address == "" || !strings.EqualFold(replyTo.Address, settings.ReplyToEmail) {
			return nil, errors.New("Reply-to email must be a valid email address")
		}
	}
	return &SMTPSender{
		host: settings.Host, port: settings.Port, username: settings.Username, password: settings.Password,
		from: mail.Address{Name: settings.FromName, Address: from.Address}, replyTo: settings.ReplyToEmail,
		implicit: settings.Encryption == "tls",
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
	replyTo := s.replyTo
	if strings.TrimSpace(message.ReplyTo) != "" {
		replyTo = strings.TrimSpace(message.ReplyTo)
	}
	if replyTo != "" {
		parsed, err := mail.ParseAddress(replyTo)
		if err != nil || !strings.EqualFold(parsed.Address, replyTo) {
			return errors.New("invalid reply-to email")
		}
	}

	client, stop, err := s.connect(ctx)
	if err != nil {
		return err
	}
	defer stop()
	defer client.Close()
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
	if _, err := io.WriteString(writer, encodeMessage(s.from, *to, replyTo, message)); err != nil {
		_ = writer.Close()
		return fmt.Errorf("write SMTP message: %w", err)
	}
	if err := writer.Close(); err != nil {
		return fmt.Errorf("send SMTP message: %w", err)
	}
	return client.Quit()
}

// TestConnection verifies TCP/TLS, SMTP protocol negotiation, and optional AUTH without sending a message.
func (s *SMTPSender) TestConnection(ctx context.Context) error {
	if s == nil {
		return errors.New("email delivery is not configured")
	}
	client, stop, err := s.connect(ctx)
	if err != nil {
		return err
	}
	defer stop()
	defer client.Close()
	if err := client.Noop(); err != nil {
		return fmt.Errorf("SMTP connection check failed: %w", err)
	}
	return client.Quit()
}

func (s *SMTPSender) connect(ctx context.Context) (*smtp.Client, func(), error) {
	address := net.JoinHostPort(s.host, strconv.Itoa(s.port))
	dialer := &net.Dialer{Timeout: 15 * time.Second}
	connection, err := dialer.DialContext(ctx, "tcp", address)
	if err != nil {
		return nil, func() {}, explainSMTPDialError(s.host, s.port, err)
	}
	closeDone := make(chan struct{})
	go func() {
		select {
		case <-ctx.Done():
			_ = connection.Close()
		case <-closeDone:
		}
	}()
	stop := func() { close(closeDone) }
	deadline := time.Now().Add(30 * time.Second)
	if ctxDeadline, ok := ctx.Deadline(); ok && ctxDeadline.Before(deadline) {
		deadline = ctxDeadline
	}
	if err := connection.SetDeadline(deadline); err != nil {
		_ = connection.Close()
		stop()
		return nil, func() {}, err
	}

	if s.implicit {
		tlsConnection := tls.Client(connection, &tls.Config{ServerName: s.host, MinVersion: tls.VersionTLS12})
		if err := tlsConnection.HandshakeContext(ctx); err != nil {
			_ = connection.Close()
			stop()
			return nil, func() {}, fmt.Errorf("start SMTP TLS: %w", err)
		}
		connection = tlsConnection
	}
	client, err := smtp.NewClient(connection, s.host)
	if err != nil {
		_ = connection.Close()
		stop()
		return nil, func() {}, fmt.Errorf("initialize SMTP client: %w", err)
	}
	if !s.implicit {
		if ok, _ := client.Extension("STARTTLS"); !ok {
			_ = client.Close()
			stop()
			return nil, func() {}, errors.New("SMTP server does not support required STARTTLS encryption")
		}
		if err := client.StartTLS(&tls.Config{ServerName: s.host, MinVersion: tls.VersionTLS12}); err != nil {
			_ = client.Close()
			stop()
			return nil, func() {}, fmt.Errorf("start SMTP TLS: %w", err)
		}
	}
	if s.username != "" {
		if ok, _ := client.Extension("AUTH"); !ok {
			_ = client.Close()
			stop()
			return nil, func() {}, errors.New("SMTP server does not support authentication")
		}
		if err := client.Auth(smtp.PlainAuth("", s.username, s.password, s.host)); err != nil {
			_ = client.Close()
			stop()
			return nil, func() {}, errors.New("SMTP authentication failed: the server rejected the credentials")
		}
	}
	return client, stop, nil
}

func explainSMTPDialError(host string, port int, err error) error {
	var networkErr net.Error
	if errors.As(err, &networkErr) && networkErr.Timeout() {
		return fmt.Errorf("could not reach SMTP server %s:%d: connection timed out before TLS or authentication; check outbound firewall/network access from the application server. For Yandex, use port 465 with TLS or port 587 with STARTTLS: %w", host, port, err)
	}
	return fmt.Errorf("could not establish TCP connection to SMTP server %s:%d before TLS or authentication; check the host, port, and outbound network access from the application server: %w", host, port, err)
}

func encodeMessage(from, to mail.Address, replyTo string, message Message) string {
	var builder strings.Builder
	builder.WriteString("From: ")
	builder.WriteString(from.String())
	builder.WriteString("\r\nTo: ")
	builder.WriteString(to.String())
	if replyTo != "" {
		builder.WriteString("\r\nReply-To: ")
		builder.WriteString(replyTo)
	}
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
