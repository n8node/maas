package objectstore

import (
	"errors"
	"time"

	"github.com/golang-jwt/jwt/v5"
	"github.com/google/uuid"
)

const uploadTicketIssuer = "mnemoniqa-file-upload"

var ErrInvalidUploadTicket = errors.New("invalid or expired upload ticket")

// UploadTicket binds a short-lived browser upload to its authenticated actor,
// workspace, object key, and declared file metadata.
type UploadTicket struct {
	UserID       string `json:"uid"`
	ActorID      string `json:"actor"`
	OwnerType    string `json:"owner_type"`
	OwnerID      string `json:"owner_id"`
	ServiceOwner string `json:"service_owner"`
	InstanceID   string `json:"instance_id,omitempty"`
	ObjectKey    string `json:"object_key"`
	Filename     string `json:"filename"`
	ContentType  string `json:"content_type"`
	ByteSize     int64  `json:"byte_size"`
	Purpose      string `json:"purpose"`
	jwt.RegisteredClaims
}

func (c *Client) SignUploadTicket(ticket UploadTicket) (string, error) {
	if c == nil || len(c.jwtSecret) < 16 || ticket.ByteSize < 1 || ticket.ByteSize > MaxIngestFileBytes || ticket.ObjectKey == "" ||
		(ticket.Purpose != "instance_file" && ticket.Purpose != "library_file") {
		return "", ErrInvalidUploadTicket
	}
	now := time.Now()
	ticket.RegisteredClaims = jwt.RegisteredClaims{
		Issuer:    uploadTicketIssuer,
		ID:        uuid.NewString(),
		IssuedAt:  jwt.NewNumericDate(now),
		ExpiresAt: jwt.NewNumericDate(now.Add(15 * time.Minute)),
	}
	return jwt.NewWithClaims(jwt.SigningMethodHS256, ticket).SignedString([]byte(c.jwtSecret))
}

func (c *Client) ParseUploadTicket(raw string) (UploadTicket, error) {
	var ticket UploadTicket
	if c == nil || len(c.jwtSecret) < 16 || raw == "" {
		return ticket, ErrInvalidUploadTicket
	}
	parsed, err := jwt.ParseWithClaims(raw, &ticket, func(token *jwt.Token) (any, error) {
		if token.Method != jwt.SigningMethodHS256 {
			return nil, ErrInvalidUploadTicket
		}
		return []byte(c.jwtSecret), nil
	}, jwt.WithIssuer(uploadTicketIssuer))
	if err != nil || parsed == nil || !parsed.Valid || (ticket.Purpose != "instance_file" && ticket.Purpose != "library_file") ||
		ticket.UserID == "" || ticket.ActorID == "" || ticket.OwnerType == "" || ticket.OwnerID == "" ||
		ticket.ServiceOwner == "" || ticket.ObjectKey == "" || ticket.Filename == "" || ticket.ContentType == "" ||
		ticket.ByteSize < 1 || ticket.ByteSize > MaxIngestFileBytes {
		return UploadTicket{}, ErrInvalidUploadTicket
	}
	return ticket, nil
}
