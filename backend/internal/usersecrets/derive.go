package usersecrets

import (
	"crypto/sha256"
	"errors"
	"io"
	"strings"

	"golang.org/x/crypto/hkdf"
)

// StorageKeyFromJWTSecret derives a 32-byte AES-256 key from JWT_SECRET when USER_LLM_SECRETS_KEY is not set.
// Rotating JWT_SECRET invalidates existing BYOK ciphertext — users must re-enter their API keys.
func StorageKeyFromJWTSecret(jwtSecret string) ([]byte, error) {
	s := strings.TrimSpace(jwtSecret)
	if len(s) < 16 {
		return nil, errors.New("usersecrets: JWT_SECRET too short for BYOK encryption (min 16 characters)")
	}
	hk := hkdf.New(sha256.New, []byte(s), nil, []byte("mnemoniqa:v1:user-llm-byok-storage"))
	out := make([]byte, 32)
	if _, err := io.ReadFull(hk, out); err != nil {
		return nil, err
	}
	return out, nil
}
