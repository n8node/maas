package repository

import (
	"testing"

	"github.com/n8node/maas/backend/internal/llm"
)

func TestRouteOperationValidation(t *testing.T) {
	if llm.Operation("unknown").Valid() {
		t.Fatal("unknown operation must be rejected")
	}
	if !llm.OperationEmbeddings.Valid() {
		t.Fatal("embeddings operation should be valid")
	}
}
