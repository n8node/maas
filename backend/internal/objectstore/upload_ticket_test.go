package objectstore

import (
	"errors"
	"testing"

	"github.com/google/uuid"
)

func TestUploadTicketIsSignedAndBoundToPurpose(t *testing.T) {
	client := NewClient(nil, "synthetic-upload-ticket-secret")
	ticket := UploadTicket{
		UserID: uuid.NewString(), ActorID: uuid.NewString(), OwnerType: "user", OwnerID: uuid.NewString(),
		ServiceOwner: uuid.NewString(), ObjectKey: "memory-uploads/user/instance/filename.txt",
		Filename: "filename.txt", ContentType: "text/plain", ByteSize: 12, Purpose: "instance_file",
	}
	raw, err := client.SignUploadTicket(ticket)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := client.ParseUploadTicket(raw)
	if err != nil {
		t.Fatal(err)
	}
	if parsed.ObjectKey != ticket.ObjectKey || parsed.Purpose != ticket.Purpose || parsed.ByteSize != ticket.ByteSize {
		t.Fatalf("parsed ticket does not match signed upload: %+v", parsed)
	}

	otherClient := NewClient(nil, "another-upload-ticket-secret")
	if _, err := otherClient.ParseUploadTicket(raw); !errors.Is(err, ErrInvalidUploadTicket) {
		t.Fatalf("ticket signed with another secret error = %v, want ErrInvalidUploadTicket", err)
	}
}
