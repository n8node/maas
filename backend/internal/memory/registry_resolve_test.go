package memory

import (
	"testing"

	"github.com/n8node/maas/backend/internal/openrouter"
)

func TestRegistryEmbeddingOutputDimensionUsesDatabaseVectorWidth(t *testing.T) {
	defaultDimension := openrouter.DefaultEmbedDim()
	otherDimension := defaultDimension * 2

	tests := []struct {
		name     string
		modelDim *int
		want     int
	}{
		{name: "unknown model dimension", want: defaultDimension},
		{name: "matching model dimension", modelDim: &defaultDimension, want: defaultDimension},
		{name: "provider metadata does not match vector column", modelDim: &otherDimension, want: defaultDimension},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := registryEmbeddingOutputDimension(test.modelDim); got != test.want {
				t.Fatalf("registryEmbeddingOutputDimension() = %d, want %d", got, test.want)
			}
		})
	}
}
