package handler

import (
	"encoding/json"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/config"
	"github.com/n8node/maas/backend/internal/objectstore"
	"github.com/n8node/maas/backend/internal/repository"
)

// Admin exposes operator APIs backed by the database.
type Admin struct {
	cfg      *config.Config
	pool     *pgxpool.Pool
	users    *repository.UserRepo
	bill     *billing.Service
	audit    *repository.AdminAuditRepo
	promos   *repository.PromocodeRepo
	platform *repository.PlatformSettingsRepo
	s3store  *objectstore.Client
	jwtTTL   time.Duration
}

func NewAdmin(cfg *config.Config, pool *pgxpool.Pool, users *repository.UserRepo, bill *billing.Service, audit *repository.AdminAuditRepo, promos *repository.PromocodeRepo, platform *repository.PlatformSettingsRepo, s3store *objectstore.Client) *Admin {
	return &Admin{
		cfg:      cfg,
		pool:     pool,
		users:    users,
		bill:     bill,
		audit:    audit,
		promos:   promos,
		platform: platform,
		s3store:  s3store,
		jwtTTL:   7 * 24 * time.Hour,
	}
}

func (a *Admin) Overview(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	totalUsers, _ := a.users.AdminCountUsers(ctx)
	mrr, _ := a.bill.AdminMRRUSD(ctx)
	paying, _ := a.bill.AdminCountPayingSubs(ctx)
	since30 := time.Now().UTC().AddDate(0, 0, -30)
	tokSum, evtCnt, _ := a.bill.UsageTotalsSince(ctx, since30)
	byMem, _ := a.bill.UsageByMemoryTypeSince(ctx, since30)

	var instCnt, agentCnt int64
	_ = a.pool.QueryRow(ctx, `SELECT COUNT(*) FROM memory_instances WHERE status <> 'archived'`).Scan(&instCnt)
	_ = a.pool.QueryRow(ctx, `SELECT COUNT(*) FROM agents`).Scan(&agentCnt)

	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"users_total":          totalUsers,
			"paying_subscribers":   paying,
			"mrr_usd":              mrr,
			"instances_total":      instCnt,
			"agents_total":         agentCnt,
			"usage_tokens_30d":     tokSum,
			"usage_events_30d":     evtCnt,
			"usage_by_memory_type": byMem,
		},
	})
}

func (a *Admin) UsersList(w http.ResponseWriter, r *http.Request) {
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	plan := strings.TrimSpace(r.URL.Query().Get("plan"))
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	off, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	rows, err := a.users.AdminListUsers(r.Context(), repository.AdminUserListParams{
		Search: q, PlanSlug: plan, Status: status, Limit: limit, Offset: off,
	})
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed to list users")
		return
	}
	out := make([]map[string]any, 0, len(rows))
	for _, u := range rows {
		m := map[string]any{
			"id": u.ID.String(), "email": u.Email, "role": u.Role, "status": u.Status,
			"created_at": u.CreatedAt, "instance_count": u.InstanceCnt, "agent_count": u.AgentCnt,
		}
		if u.PlanSlug != nil {
			m["plan_slug"] = *u.PlanSlug
		}
		if u.PlanName != nil {
			m["plan_name"] = *u.PlanName
		}
		out = append(out, m)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

func (a *Admin) UserGet(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	u, err := a.users.GetByID(r.Context(), id)
	if err != nil {
		if err == repository.ErrNotFound {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "user not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed")
		return
	}
	summary, _ := a.bill.GetSummary(r.Context(), id)
	payList, _ := a.bill.ListPaymentsUser(r.Context(), id, 50)
	br, _ := a.bill.UsageBreakdownSince(r.Context(), id, time.Now().UTC().AddDate(0, -1, 0), 50)

	pays := make([]map[string]any, 0, len(payList))
	for _, p := range payList {
		o := map[string]any{
			"id": p.ID.String(), "type": p.Type, "amount_kopecks": p.AmountKopecks,
			"currency": p.Currency, "status": p.Status,
			"created_at": p.CreatedAt.UTC().Format(time.RFC3339Nano),
		}
		if p.CompletedAt != nil {
			o["completed_at"] = p.CompletedAt.UTC().Format(time.RFC3339Nano)
		}
		if p.Notes != nil {
			o["notes"] = *p.Notes
		}
		pays = append(pays, o)
	}
	ub := make([]map[string]any, 0, len(br))
	for _, row := range br {
		ub = append(ub, map[string]any{
			"memory_type": row.MemoryType, "operation": row.Operation,
			"tokens": row.Tokens, "events": row.EventCount,
		})
	}

	var bill any
	if summary != nil && summary.Plan != nil {
		maxStorageBytes := int64(summary.Plan.MaxStorageMB) * 1024 * 1024
		bill = map[string]any{
			"tokens_remaining":    summary.TokensLeft,
			"storage_used_bytes":  summary.StorageUsedBytes,
			"storage_limit_bytes": maxStorageBytes,
			"plan":                billing.PlanToJSON(*summary.Plan),
			"buckets":             summary.Buckets,
		}
	}

	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"id": u.ID.String(), "email": u.Email, "role": u.Role, "status": u.Status,
			"created_at":      u.CreatedAt.UTC().Format(time.RFC3339Nano),
			"billing":         bill,
			"payments":        pays,
			"usage_breakdown": ub,
		},
	})
}

type userPatchReq struct {
	Status *string `json:"status"`
}

func (a *Admin) UserPatch(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var req userPatchReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	adminID := adminFromReq(r)
	if req.Status != nil {
		st := strings.TrimSpace(*req.Status)
		if st != "active" && st != "blocked" {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "status must be active or blocked")
			return
		}
		if err := a.users.UpdateStatus(r.Context(), id, st); err != nil {
			if err == repository.ErrNotFound {
				WriteError(w, http.StatusNotFound, "NOT_FOUND", "user not found")
				return
			}
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "update failed")
			return
		}
		_ = a.audit.Log(r.Context(), adminID, "user.status", &id, map[string]any{"status": st})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}

type userPlanReq struct {
	PlanSlug string `json:"plan_slug"`
}

func (a *Admin) UserSetPlan(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var req userPlanReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	slug := strings.TrimSpace(strings.ToLower(req.PlanSlug))
	if slug == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "plan_slug required")
		return
	}
	if err := a.bill.Subscribe(r.Context(), id, billing.SubscribeInput{PlanSlug: slug}); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	adminID := adminFromReq(r)
	_ = a.audit.Log(r.Context(), adminID, "user.plan_change", &id, map[string]any{"plan_slug": slug})
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}

type grantTokensReq struct {
	Tokens int64  `json:"tokens"`
	Reason string `json:"reason"`
}

func (a *Admin) UserGrantTokens(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var req grantTokensReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	reason := strings.TrimSpace(req.Reason)
	if reason == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "reason is required")
		return
	}
	pid, err := a.bill.AdminGrantTokens(r.Context(), id, req.Tokens, "admin grant: "+reason)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	adminID := adminFromReq(r)
	_ = a.audit.Log(r.Context(), adminID, "user.grant_tokens", &id, map[string]any{"tokens": req.Tokens, "payment_id": pid.String(), "reason": reason})
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"payment_id": pid.String()}})
}

type passwordSetReq struct {
	Password string `json:"password"`
}

func (a *Admin) UserSetPassword(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var req passwordSetReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	if len(req.Password) < 8 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "password must be at least 8 characters")
		return
	}
	hash, err := auth.HashPassword(req.Password)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "hash failed")
		return
	}
	if err := a.users.UpdatePasswordHash(r.Context(), id, hash); err != nil {
		if err == repository.ErrNotFound {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "user not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "update failed")
		return
	}
	adminID := adminFromReq(r)
	_ = a.audit.Log(r.Context(), adminID, "user.password_reset", &id, map[string]any{})
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}

func (a *Admin) UserDelete(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	adminID := adminFromReq(r)
	tid := id
	_ = a.audit.Log(r.Context(), adminID, "user.delete", &tid, map[string]any{})
	if a.s3store != nil {
		_ = a.s3store.PurgeUserMemoryFiles(r.Context(), id)
	}
	if err := a.users.DeleteHard(r.Context(), id); err != nil {
		if err == repository.ErrNotFound {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "user not found")
			return
		}
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type impersonateResp struct {
	AccessToken string `json:"access_token"`
	ExpiresIn   int64  `json:"expires_in"`
	UserEmail   string `json:"user_email"`
}

func (a *Admin) UserImpersonate(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	u, err := a.users.GetByID(r.Context(), id)
	if err != nil {
		if err == repository.ErrNotFound {
			WriteError(w, http.StatusNotFound, "NOT_FOUND", "user not found")
			return
		}
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed")
		return
	}
	if u.Role == "superadmin" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "cannot impersonate superadmin")
		return
	}
	adminP, _ := auth.PrincipalFromContext(r.Context())
	var adminID *uuid.UUID
	if adminP != nil {
		v := adminP.UserID
		adminID = &v
	}
	tok, err := auth.SignImpersonationJWT([]byte(a.cfg.JWTSecret), u.ID, u.Email, u.Role, adminID, a.jwtTTL)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "token issue failed")
		return
	}
	if err := a.audit.Log(r.Context(), adminID, "user.impersonate", &u.ID, nil); err != nil {
		WriteError(w, http.StatusServiceUnavailable, "AUDIT_UNAVAILABLE", "support access is unavailable")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": impersonateResp{
			AccessToken: tok,
			ExpiresIn:   int64(a.jwtTTL.Seconds()),
			UserEmail:   u.Email,
		},
	})
}

func adminFromReq(r *http.Request) *uuid.UUID {
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok || p == nil {
		return nil
	}
	v := p.UserID
	return &v
}

// --- Instances & agents ---

func (a *Admin) InstancesList(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	memType := strings.TrimSpace(r.URL.Query().Get("memory_type"))
	status := strings.TrimSpace(r.URL.Query().Get("status"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	off, _ := strconv.Atoi(r.URL.Query().Get("offset"))

	sql := `
		SELECT mi.id, mi.name, mi.memory_type, mi.status, mi.user_id, u.email, mi.created_at::text
		FROM memory_instances mi
		JOIN users u ON u.id = mi.user_id
		WHERE ($1 = '' OR mi.name ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%' OR mi.id::text = $1)
		  AND ($2 = '' OR mi.memory_type = $2)
		  AND ($3 = '' OR mi.status = $3)
		ORDER BY mi.updated_at DESC
		LIMIT $4 OFFSET $5`
	rows, err := a.pool.Query(ctx, sql, q, memType, status, limit, off)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "query failed")
		return
	}
	defer rows.Close()
	var out []map[string]any
	for rows.Next() {
		var id uuid.UUID
		var name, mt, st string
		var uid uuid.UUID
		var email, created string
		if err := rows.Scan(&id, &name, &mt, &st, &uid, &email, &created); err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "scan failed")
			return
		}
		out = append(out, map[string]any{
			"id": id.String(), "name": name, "memory_type": mt, "status": st,
			"user_id": uid.String(), "user_email": email, "created_at": created,
		})
	}
	if out == nil {
		out = []map[string]any{}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

func (a *Admin) InstancePatch(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var body struct {
		Status string `json:"status"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	st := strings.TrimSpace(body.Status)
	if st != "active" && st != "paused" && st != "archived" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid status")
		return
	}
	tag, err := a.pool.Exec(r.Context(), `UPDATE memory_instances SET status = $2, updated_at = now() WHERE id = $1`, id, st)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "update failed")
		return
	}
	if tag.RowsAffected() == 0 {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "instance not found")
		return
	}
	adminID := adminFromReq(r)
	_ = a.audit.Log(r.Context(), adminID, "instance.status", nil, map[string]any{"instance_id": id.String(), "status": st})
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}

func (a *Admin) AgentsList(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	q := strings.TrimSpace(r.URL.Query().Get("q"))
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 100 {
		limit = 50
	}
	off, _ := strconv.Atoi(r.URL.Query().Get("offset"))
	rows, err := a.pool.Query(ctx, `
		SELECT a.id, a.name, a.status, a.user_id, u.email, a.created_at::text,
		       (SELECT COUNT(*) FROM agent_layers al WHERE al.agent_id = a.id)
		FROM agents a
		JOIN users u ON u.id = a.user_id
		WHERE ($1 = '' OR a.name ILIKE '%' || $1 || '%' OR u.email ILIKE '%' || $1 || '%')
		ORDER BY a.updated_at DESC
		LIMIT $2 OFFSET $3`, q, limit, off)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "query failed")
		return
	}
	defer rows.Close()
	var out []map[string]any
	for rows.Next() {
		var id, uid uuid.UUID
		var name, st, email, created string
		var layers int64
		if err := rows.Scan(&id, &name, &st, &uid, &email, &created, &layers); err != nil {
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "scan failed")
			return
		}
		out = append(out, map[string]any{
			"id": id.String(), "name": name, "status": st, "user_id": uid.String(),
			"user_email": email, "created_at": created, "layer_count": layers,
		})
	}
	if out == nil {
		out = []map[string]any{}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

func (a *Admin) AnalyticsFunnel(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var users, withInst, withUsage int64
	_ = a.pool.QueryRow(ctx, `SELECT COUNT(*) FROM users`).Scan(&users)
	_ = a.pool.QueryRow(ctx, `SELECT COUNT(DISTINCT user_id) FROM memory_instances`).Scan(&withInst)
	_ = a.pool.QueryRow(ctx, `SELECT COUNT(DISTINCT user_id) FROM usage_events`).Scan(&withUsage)
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"registered_users":    users,
			"users_with_instance": withInst,
			"users_with_usage":    withUsage,
		},
	})
}

func (a *Admin) AlertsList(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	rows, err := a.pool.Query(ctx, `
		SELECT u.id, u.email
		FROM users u
		WHERE NOT EXISTS (
			SELECT 1 FROM token_balances tb
			LEFT JOIN subscriptions s ON s.id = tb.subscription_id
			WHERE tb.user_id = u.id AND tb.tokens_used < tb.tokens_total
			  AND (tb.expires_at IS NULL OR tb.expires_at > now())
			  AND (tb.bucket_type = 'purchase' OR (tb.bucket_type = 'plan' AND s.status = 'active'))
		)
		LIMIT 50`)
	var alerts []map[string]any
	if err == nil {
		defer rows.Close()
		for rows.Next() {
			var uid uuid.UUID
			var email string
			if err := rows.Scan(&uid, &email); err != nil {
				continue
			}
			alerts = append(alerts, map[string]any{
				"type": "tokens_exhausted", "user_id": uid.String(), "user_email": email,
				"severity": "error", "message": "No spendable tokens remaining",
			})
		}
	}

	endRows, err := a.pool.Query(ctx, `
		SELECT u.id, u.email, s.current_period_end::text
		FROM subscriptions s
		JOIN users u ON u.id = s.user_id
		WHERE s.status = 'active'
		  AND s.current_period_end <= now() + interval '3 days'
		  AND s.current_period_end > now()
		LIMIT 50`)
	if err == nil {
		defer endRows.Close()
		for endRows.Next() {
			var uid uuid.UUID
			var email, end string
			if err := endRows.Scan(&uid, &email, &end); err == nil {
				alerts = append(alerts, map[string]any{
					"type": "plan_end_soon", "user_id": uid.String(), "user_email": email,
					"period_end": end, "severity": "warning",
					"message": "Active plan period ends within 3 days",
				})
			}
		}
	}

	if alerts == nil {
		alerts = []map[string]any{}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": alerts})
}

func (a *Admin) PlatformGet(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	blocklist := "[]"
	if v, ok, _ := a.platform.Get(ctx, "registration_blocklist"); ok {
		blocklist = v
	}
	flags := "{}"
	if v, ok, _ := a.platform.Get(ctx, "feature_flags"); ok {
		flags = v
	}
	maintenance := ""
	if v, ok, _ := a.platform.Get(ctx, "maintenance_message"); ok {
		maintenance = v
	}
	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"registration_blocklist": json.RawMessage(blocklist),
			"feature_flags":          json.RawMessage(flags),
			"maintenance_message":    maintenance,
		},
	})
}

func (a *Admin) PlatformPatch(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	var body map[string]json.RawMessage
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	if raw, ok := body["registration_blocklist"]; ok {
		if !json.Valid(raw) {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "registration_blocklist must be json")
			return
		}
		_ = a.platform.Upsert(ctx, "registration_blocklist", string(raw))
	}
	if raw, ok := body["feature_flags"]; ok {
		if !json.Valid(raw) {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "feature_flags must be json")
			return
		}
		_ = a.platform.Upsert(ctx, "feature_flags", string(raw))
	}
	if raw, ok := body["maintenance_message"]; ok {
		var s string
		_ = json.Unmarshal(raw, &s)
		_ = a.platform.Upsert(ctx, "maintenance_message", s)
	}
	adminID := adminFromReq(r)
	_ = a.audit.Log(r.Context(), adminID, "platform.settings", nil, map[string]any{"keys": platformKeys(body)})
	a.PlatformGet(w, r)
}

func platformKeys(m map[string]json.RawMessage) []string {
	k := make([]string, 0, len(m))
	for x := range m {
		k = append(k, x)
	}
	return k
}

func (a *Admin) PromocodesList(w http.ResponseWriter, r *http.Request) {
	rows, err := a.promos.List(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed")
		return
	}
	out := make([]map[string]any, 0, len(rows))
	for _, p := range rows {
		o := map[string]any{
			"id": p.ID.String(), "code": p.Code, "discount_type": p.DiscountType,
			"discount_value": p.DiscountValue, "current_uses": p.CurrentUses,
			"applies_to": p.AppliesTo, "is_active": p.IsActive,
			"valid_from": p.ValidFrom.UTC().Format(time.RFC3339Nano),
		}
		if p.MaxUses != nil {
			o["max_uses"] = *p.MaxUses
		}
		if p.ValidUntil != nil {
			o["valid_until"] = p.ValidUntil.UTC().Format(time.RFC3339Nano)
		}
		out = append(out, o)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

type promoCreateReq struct {
	Code          string  `json:"code"`
	DiscountType  string  `json:"discount_type"`
	DiscountValue int     `json:"discount_value"`
	MaxUses       *int    `json:"max_uses"`
	ValidUntil    *string `json:"valid_until"`
	AppliesTo     string  `json:"applies_to"`
}

func (a *Admin) PromocodeCreate(w http.ResponseWriter, r *http.Request) {
	var req promoCreateReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	var vu *time.Time
	if req.ValidUntil != nil && strings.TrimSpace(*req.ValidUntil) != "" {
		t, err := time.Parse(time.RFC3339, strings.TrimSpace(*req.ValidUntil))
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "valid_until RFC3339")
			return
		}
		vu = &t
	}
	applies := strings.TrimSpace(req.AppliesTo)
	if applies == "" {
		applies = "all"
	}
	id, err := a.promos.Insert(r.Context(), req.Code, strings.TrimSpace(req.DiscountType), req.DiscountValue, req.MaxUses, vu, applies)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "create failed (duplicate code?)")
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"id": id.String()}})
}

type promoPatchReq struct {
	IsActive *bool `json:"is_active"`
}

func (a *Admin) PromocodePatch(w http.ResponseWriter, r *http.Request) {
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var req promoPatchReq
	if err := json.NewDecoder(r.Body).Decode(&req); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json")
		return
	}
	if req.IsActive != nil {
		if err := a.promos.SetActive(r.Context(), id, *req.IsActive); err != nil {
			if err == repository.ErrNotFound {
				WriteError(w, http.StatusNotFound, "NOT_FOUND", "not found")
				return
			}
			WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed")
			return
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}

func (a *Admin) SelfEditLog(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	if limit <= 0 || limit > 200 {
		limit = 100
	}
	rows, err := a.pool.Query(r.Context(), `
		SELECT id, instance_id, actor, action, target_kind, rationale, created_at::text
		FROM wiki_action_log
		WHERE actor = 'self_edit' OR action LIKE 'self_edit%'
		ORDER BY created_at DESC LIMIT $1`, limit)
	if err != nil {
		WriteJSON(w, http.StatusOK, map[string]any{"data": []map[string]any{}})
		return
	}
	defer rows.Close()
	var out []map[string]any
	for rows.Next() {
		var id, iid uuid.UUID
		var actor, action, tk, rat, created string
		if err := rows.Scan(&id, &iid, &actor, &action, &tk, &rat, &created); err != nil {
			continue
		}
		out = append(out, map[string]any{
			"id": id.String(), "instance_id": iid.String(), "actor": actor, "action": action,
			"target_kind": tk, "rationale": rat, "created_at": created,
		})
	}
	if out == nil {
		out = []map[string]any{}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

func (a *Admin) WorkersStatus(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()

	type queueStat struct {
		Name       string `json:"name"`
		Queued     int64  `json:"queued"`
		Processing int64  `json:"processing"`
		Pending    int64  `json:"pending"`
		Failed24h  int64  `json:"failed_24h"`
	}

	var ingestQueued, ingestProcessing, ingestFailed24h int64
	_ = a.pool.QueryRow(ctx, `
		SELECT
		  COUNT(*) FILTER (WHERE status = 'queued')::bigint,
		  COUNT(*) FILTER (WHERE status = 'processing')::bigint,
		  COUNT(*) FILTER (WHERE status = 'failed' AND completed_at >= now() - interval '24 hours')::bigint
		FROM memory_file_ingest_tasks`).Scan(&ingestQueued, &ingestProcessing, &ingestFailed24h)

	var webhooksPending, webhooksFailed24h int64
	_ = a.pool.QueryRow(ctx, `
		SELECT
		  COUNT(*) FILTER (WHERE status = 'pending')::bigint,
		  COUNT(*) FILTER (WHERE status = 'failed' AND created_at >= now() - interval '24 hours')::bigint
		FROM webhook_deliveries`).Scan(&webhooksPending, &webhooksFailed24h)

	queueDepth := ingestQueued + ingestProcessing + webhooksPending
	failed24h := ingestFailed24h + webhooksFailed24h

	health := "ok"
	if failed24h > 0 {
		health = "warning"
	}
	if failed24h >= 20 || queueDepth >= 500 {
		health = "error"
	}

	queues := []queueStat{
		{
			Name:       "file_ingest",
			Queued:     ingestQueued,
			Processing: ingestProcessing,
			Failed24h:  ingestFailed24h,
		},
		{
			Name:      "webhook_dispatch",
			Pending:   webhooksPending,
			Failed24h: webhooksFailed24h,
		},
	}

	WriteJSON(w, http.StatusOK, map[string]any{
		"data": map[string]any{
			"health":      health,
			"queue_depth": queueDepth,
			"failed_24h":  failed24h,
			"queues":      queues,
		},
	})
}

func (a *Admin) AuditList(w http.ResponseWriter, r *http.Request) {
	limit, _ := strconv.Atoi(r.URL.Query().Get("limit"))
	rows, err := a.audit.List(r.Context(), limit)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "failed")
		return
	}
	out := make([]map[string]any, 0, len(rows))
	for _, row := range rows {
		m := map[string]any{
			"id": row.ID, "action": row.Action, "created_at": row.CreatedAt,
		}
		if row.AdminUserID != nil {
			m["admin_user_id"] = row.AdminUserID.String()
		}
		if row.TargetUserID != nil {
			m["target_user_id"] = row.TargetUserID.String()
		}
		var details any
		_ = json.Unmarshal(row.Details, &details)
		m["details"] = details
		out = append(out, m)
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": out})
}

func (a *Admin) UsageExport(w http.ResponseWriter, r *http.Request) {
	ctx := r.Context()
	rows, err := a.pool.Query(ctx, `
		SELECT date_trunc('day', created_at)::date::text,
		       COALESCE(trim(memory_type), ''),
		       operation,
		       SUM(tokens)::bigint,
		       COUNT(*)::bigint
		FROM usage_events
		WHERE created_at >= now() - interval '90 days'
		GROUP BY 1, 2, 3
		ORDER BY 1 DESC, 4 DESC`)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "query failed")
		return
	}
	defer rows.Close()
	w.Header().Set("Content-Type", "text/csv; charset=utf-8")
	w.WriteHeader(http.StatusOK)
	_, _ = w.Write([]byte("day,memory_type,operation,tokens,events\n"))
	for rows.Next() {
		var day, mt, op string
		var tok, n int64
		if err := rows.Scan(&day, &mt, &op, &tok, &n); err != nil {
			return
		}
		_, _ = w.Write([]byte(day + "," + mt + "," + op + "," + strconv.FormatInt(tok, 10) + "," + strconv.FormatInt(n, 10) + "\n"))
	}
}

// AdminPing is a lightweight superadmin auth check endpoint.
func AdminPing(w http.ResponseWriter, r *http.Request) {
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}
