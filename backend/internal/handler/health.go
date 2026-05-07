package handler

import (
	"context"
	"encoding/json"
	"net/http"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
)

type Health struct {
	Version string
	Pool    *pgxpool.Pool
}

func NewHealth(version string, pool *pgxpool.Pool) *Health {
	return &Health{Version: version, Pool: pool}
}

func (h *Health) ServeHTTP(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		http.Error(w, http.StatusText(http.StatusMethodNotAllowed), http.StatusMethodNotAllowed)
		return
	}
	w.Header().Set("Content-Type", "application/json")
	pg := "ok"
	if h.Pool != nil {
		c, cancel := context.WithTimeout(r.Context(), 2*time.Second)
		defer cancel()
		if err := h.Pool.Ping(c); err != nil {
			pg = "error"
		}
	}
	_ = json.NewEncoder(w).Encode(map[string]string{
		"status":     "ok",
		"version":    h.Version,
		"postgres":   pg,
	})
}
