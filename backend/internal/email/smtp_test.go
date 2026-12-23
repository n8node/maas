package email

import (
	"net"
	"net/mail"
	"strings"
	"testing"
)

func TestNewSMTPSenderFromSettings(t *testing.T) {
	tests := []struct {
		name     string
		settings SMTPSettings
		wantErr  bool
	}{
		{name: "unauthenticated STARTTLS", settings: SMTPSettings{Host: "smtp.example.test", Port: 587, Encryption: "starttls", FromName: "Mnemoniqa", FromEmail: "mail@example.test"}},
		{name: "authenticated TLS", settings: SMTPSettings{Host: "smtp.example.test", Port: 465, Username: "sender", Password: "secret", Encryption: "tls", FromName: "Mnemoniqa", FromEmail: "mail@example.test"}},
		{name: "missing password", settings: SMTPSettings{Host: "smtp.example.test", Port: 587, Username: "sender", Encryption: "starttls", FromName: "Mnemoniqa", FromEmail: "mail@example.test"}, wantErr: true},
		{name: "invalid encryption", settings: SMTPSettings{Host: "smtp.example.test", Port: 587, Encryption: "none", FromName: "Mnemoniqa", FromEmail: "mail@example.test"}, wantErr: true},
		{name: "invalid from email", settings: SMTPSettings{Host: "smtp.example.test", Port: 587, Encryption: "tls", FromName: "Mnemoniqa", FromEmail: "not-an-email"}, wantErr: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			_, err := NewSMTPSenderFromSettings(test.settings)
			if (err != nil) != test.wantErr {
				t.Fatalf("NewSMTPSenderFromSettings() error = %v, wantErr %v", err, test.wantErr)
			}
		})
	}
}

func TestEncodeMessageIncludesReplyToAndSafeAddressHeaders(t *testing.T) {
	from := mail.Address{Name: "Mnemoniqa", Address: "mail@example.test"}
	to := mail.Address{Address: "person@example.test"}
	message := encodeMessage(from, to, "help@example.test", Message{Subject: "Test", TextBody: "Body"})
	for _, want := range []string{"From:", "mail@example.test", "To:", "person@example.test", "Reply-To: help@example.test", "Subject: Test"} {
		if !strings.Contains(message, want) {
			t.Errorf("encoded message does not contain %q", want)
		}
	}
}

func TestDynamicSenderWithoutConfigurationReturnsError(t *testing.T) {
	sender := NewDynamicSender(nil, nil, nil)
	if err := sender.Send(t.Context(), Message{To: "person@example.test", Subject: "Test", TextBody: "Body"}); err == nil {
		t.Fatal("expected missing SMTP configuration error")
	}
}

func TestVerificationLinkUsesDashboardBasePath(t *testing.T) {
	token := strings.Repeat("a", 64)
	tests := []struct {
		appURL string
		want   string
	}{
		{appURL: "https://mnemoniqa.com", want: "https://mnemoniqa.com/dashboard/verify-email#token=" + token},
		{appURL: "https://mnemoniqa.com/dashboard/", want: "https://mnemoniqa.com/dashboard/verify-email#token=" + token},
	}
	for _, test := range tests {
		if got := verificationLink(test.appURL, token); got != test.want {
			t.Errorf("verificationLink(%q) = %q, want %q", test.appURL, got, test.want)
		}
	}
}

func TestExplainSMTPDialTimeoutIdentifiesNetworkStage(t *testing.T) {
	err := explainSMTPDialError("smtp.yandex.ru", 465, timeoutError{})
	for _, want := range []string{"timed out", "before TLS or authentication", "outbound firewall", "465 with TLS"} {
		if !strings.Contains(err.Error(), want) {
			t.Errorf("timeout diagnostic %q does not contain %q", err, want)
		}
	}
}

type timeoutError struct{}

func (timeoutError) Error() string   { return "i/o timeout" }
func (timeoutError) Timeout() bool   { return true }
func (timeoutError) Temporary() bool { return true }

var _ net.Error = timeoutError{}
