package middleware

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"

	"github.com/n8node/maas/backend/internal/auth"
)

func TestParseImpersonatorID(t *testing.T) {
	tests := []struct {
		name   string
		claim  string
		wantID *uuid.UUID
		wantOK bool
	}{
		{name: "ordinary user token", wantOK: true},
		{name: "valid impersonator", claim: "0e0b3bd6-e186-48e5-b42a-3c37e910f98a", wantID: uuidPtr(uuid.MustParse("0e0b3bd6-e186-48e5-b42a-3c37e910f98a")), wantOK: true},
		{name: "malformed impersonator", claim: "not-a-user-id", wantOK: false},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			gotID, gotOK := parseImpersonatorID(tt.claim)
			if gotOK != tt.wantOK {
				t.Fatalf("parseImpersonatorID(%q) ok = %t, want %t", tt.claim, gotOK, tt.wantOK)
			}
			if tt.wantID == nil {
				if gotID != nil {
					t.Fatalf("parseImpersonatorID(%q) id = %s, want nil", tt.claim, gotID)
				}
				return
			}
			if gotID == nil || *gotID != *tt.wantID {
				t.Fatalf("parseImpersonatorID(%q) id = %v, want %s", tt.claim, gotID, tt.wantID)
			}
		})
	}
}

func TestTryBearerRejectsMalformedImpersonatorBeforeLoadingUser(t *testing.T) {
	const secret = "synthetic-test-secret-only"
	token := jwt.NewWithClaims(jwt.SigningMethodHS256, auth.Claims{
		Email:        "target@example.invalid",
		Role:         "user",
		Impersonator: "not-a-user-id",
		RegisteredClaims: jwt.RegisteredClaims{
			Issuer:    "mnemoniqa",
			Subject:   uuid.NewString(),
			ExpiresAt: jwt.NewNumericDate(time.Now().Add(time.Hour)),
		},
	})
	encoded, err := token.SignedString([]byte(secret))
	if err != nil {
		t.Fatal(err)
	}
	request := httptest.NewRequest(http.MethodGet, "/api/v1/files", nil)
	request.Header.Set("Authorization", "Bearer "+encoded)

	if principal, ok := tryBearer(request, []byte(secret), nil); ok || principal != nil {
		t.Fatalf("malformed impersonation token authenticated: principal=%+v ok=%t", principal, ok)
	}
}

func TestAuditImpersonatedRequestFailsClosedWithoutAuditRepository(t *testing.T) {
	actorID := uuid.MustParse("ee5a7835-2fa0-47d5-a64f-b9359be3a255")
	principal := &auth.Principal{
		UserID:             uuid.MustParse("3361076f-49a1-407b-bfb4-0c83162ebf73"),
		ImpersonatorUserID: &actorID,
	}
	response := httptest.NewRecorder()
	ok := auditImpersonatedRequest(response, httptest.NewRequest(http.MethodGet, "/api/v1/files/private?token=synthetic", nil), nil, principal)

	if ok {
		t.Fatal("auditImpersonatedRequest succeeded without an audit repository")
	}
	if response.Code != http.StatusServiceUnavailable {
		t.Fatalf("audit failure status = %d, want %d", response.Code, http.StatusServiceUnavailable)
	}
	if strings.Contains(response.Body.String(), "private") || strings.Contains(response.Body.String(), "synthetic") {
		t.Fatalf("audit failure response leaked request details: %s", response.Body.String())
	}
}

func TestAuditImpersonatedRequestAllowsRegularUserWithoutAuditRepository(t *testing.T) {
	response := httptest.NewRecorder()
	principal := &auth.Principal{UserID: uuid.New()}
	if !auditImpersonatedRequest(response, httptest.NewRequest(http.MethodGet, "/api/v1/files", nil), nil, principal) {
		t.Fatal("regular authenticated request unexpectedly required an audit repository")
	}
	if response.Code != http.StatusOK {
		t.Fatalf("regular request wrote status %d, want no error response", response.Code)
	}
}

func uuidPtr(id uuid.UUID) *uuid.UUID { return &id }
