package usersecrets

import (
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"fmt"
	"io"
)

var (
	ErrKeySize   = errors.New("usersecrets: key must be 32 bytes (AES-256)")
	ErrDecrypt   = errors.New("usersecrets: decryption failed")
	ErrNotSealed = errors.New("usersecrets: BYOK encryption key not configured on server")
)

// Cipher encrypts small secrets (API keys) at rest using AES-256-GCM.
type Cipher struct {
	key []byte
}

// KeyFromBase64 decodes a standard base64 key; must decode to 32 bytes.
func KeyFromBase64(s string) ([]byte, error) {
	s = trimB64(s)
	if s == "" {
		return nil, ErrNotSealed
	}
	raw, err := base64.StdEncoding.DecodeString(s)
	if err != nil {
		return nil, fmt.Errorf("usersecrets: decode USER_LLM_SECRETS_KEY: %w", err)
	}
	if len(raw) != 32 {
		return nil, ErrKeySize
	}
	return raw, nil
}

func trimB64(s string) string {
	for len(s) > 0 && (s[0] == ' ' || s[0] == '\t' || s[0] == '\n' || s[0] == '\r') {
		s = s[1:]
	}
	for len(s) > 0 && (s[len(s)-1] == ' ' || s[len(s)-1] == '\t' || s[len(s)-1] == '\n' || s[len(s)-1] == '\r') {
		s = s[:len(s)-1]
	}
	return s
}

// NewCipher returns a Cipher or nil if key is nil/empty (BYOK persistence disabled).
func NewCipher(key []byte) (*Cipher, error) {
	if len(key) == 0 {
		return nil, nil
	}
	if len(key) != 32 {
		return nil, ErrKeySize
	}
	k := make([]byte, 32)
	copy(k, key)
	return &Cipher{key: k}, nil
}

// Encrypt returns nonce || ciphertext (including GCM tag).
func (c *Cipher) Encrypt(plaintext []byte) ([]byte, error) {
	if c == nil {
		return nil, ErrNotSealed
	}
	block, err := aes.NewCipher(c.key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	nonce := make([]byte, gcm.NonceSize())
	if _, err := io.ReadFull(rand.Reader, nonce); err != nil {
		return nil, err
	}
	return gcm.Seal(nonce, nonce, plaintext, nil), nil
}

// Decrypt reverses Encrypt.
func (c *Cipher) Decrypt(blob []byte) ([]byte, error) {
	if c == nil {
		return nil, ErrNotSealed
	}
	if len(blob) < 2 {
		return nil, ErrDecrypt
	}
	block, err := aes.NewCipher(c.key)
	if err != nil {
		return nil, err
	}
	gcm, err := cipher.NewGCM(block)
	if err != nil {
		return nil, err
	}
	ns := gcm.NonceSize()
	if len(blob) < ns {
		return nil, ErrDecrypt
	}
	nonce, ct := blob[:ns], blob[ns:]
	return gcm.Open(nil, nonce, ct, nil)
}
