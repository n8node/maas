package config

import (
	"fmt"
	"strings"

	"github.com/caarlos0/env/v11"
)

type Config struct {
	Environment string `env:"ENVIRONMENT" envDefault:"development"`
	LogLevel    string `env:"LOG_LEVEL" envDefault:"info"`

	PostgresHost     string `env:"POSTGRES_HOST" envDefault:"postgres"`
	PostgresPort     string `env:"POSTGRES_PORT" envDefault:"5432"`
	PostgresDB       string `env:"POSTGRES_DB" envDefault:"mnemoniqa"`
	PostgresUser     string `env:"POSTGRES_USER" envDefault:"mnemoniqa"`
	PostgresPassword string `env:"POSTGRES_PASSWORD" envDefault:""`
	PostgresSSLMode  string `env:"POSTGRES_SSLMODE" envDefault:"disable"`

	ServerPort string `env:"SERVER_PORT" envDefault:"8080"`
	Version    string `env:"VERSION" envDefault:"0.3.0"`

	JWTSecret  string `env:"JWT_SECRET" envDefault:""`
	APIKeySalt string `env:"API_KEY_SALT" envDefault:""`

	SMTPHost     string `env:"SMTP_HOST" envDefault:""`
	SMTPPort     int    `env:"SMTP_PORT" envDefault:"587"`
	SMTPUsername string `env:"SMTP_USERNAME" envDefault:""`
	SMTPPassword string `env:"SMTP_PASSWORD" envDefault:""`
	SMTPFrom     string `env:"SMTP_FROM" envDefault:""`
	SMTPFromName string `env:"SMTP_FROM_NAME" envDefault:"Mnemoniqa"`
	PublicAppURL string `env:"PUBLIC_APP_URL" envDefault:"https://mnemoniqa.com"`

	OpenRouterAPIKey         string `env:"OPENROUTER_API_KEY" envDefault:""`
	OpenRouterBaseURL        string `env:"OPENROUTER_BASE_URL" envDefault:"https://openrouter.ai/api/v1"`
	OpenRouterEmbeddingModel string `env:"OPENROUTER_EMBEDDING_MODEL" envDefault:"openai/text-embedding-3-small"`
	OpenRouterChatModel      string `env:"OPENROUTER_CHAT_MODEL" envDefault:"openai/gpt-4o-mini"`
	// Gardener: Phase 0 triage (cheap) and Phase 1 merge description (smarter; falls back to chat model if empty).
	OpenRouterGardenerTriageModel   string `env:"OPENROUTER_GARDENER_TRIAGE_MODEL" envDefault:""`
	OpenRouterGardenerRefactorModel string `env:"OPENROUTER_GARDENER_REFACTOR_MODEL" envDefault:""`

	// USER_LLM_SECRETS_KEY: optional base64-encoded 32-byte AES-256-GCM key for per-user BYOK API keys.
	// If empty, a key is derived from JWT_SECRET so BYOK remains available (rotating JWT_SECRET invalidates stored keys).
	UserLLMSecretsKey string `env:"USER_LLM_SECRETS_KEY" envDefault:""`
}

func Load() (*Config, error) {
	var c Config
	if err := env.Parse(&c); err != nil {
		return nil, fmt.Errorf("parse env: %w", err)
	}
	if strings.TrimSpace(c.SMTPHost) != "" && (c.SMTPPort < 1 || c.SMTPPort > 65535 || strings.TrimSpace(c.SMTPFrom) == "") {
		return nil, fmt.Errorf("SMTP_HOST requires a valid SMTP_PORT and SMTP_FROM")
	}
	if (strings.TrimSpace(c.SMTPUsername) == "") != (strings.TrimSpace(c.SMTPPassword) == "") {
		return nil, fmt.Errorf("SMTP_USERNAME and SMTP_PASSWORD must be configured together")
	}
	if strings.TrimSpace(c.SMTPHost) == "" && (strings.TrimSpace(c.SMTPUsername) != "" || strings.TrimSpace(c.SMTPFrom) != "") {
		return nil, fmt.Errorf("SMTP_USERNAME, SMTP_PASSWORD, and SMTP_FROM require SMTP_HOST")
	}
	return &c, nil
}

func (c *Config) DatabaseURL() string {
	return fmt.Sprintf(
		"postgres://%s:%s@%s:%s/%s?sslmode=%s",
		c.PostgresUser,
		c.PostgresPassword,
		c.PostgresHost,
		c.PostgresPort,
		c.PostgresDB,
		c.PostgresSSLMode,
	)
}
