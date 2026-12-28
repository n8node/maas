package handler

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strconv"
	"strings"
	"time"

	"github.com/go-chi/chi/v5"
	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/resource"
)

type Billing struct {
	svc *billing.Service
}

func NewBilling(svc *billing.Service) *Billing {
	return &Billing{svc: svc}
}

func billingOwnerFromRequest(ctx context.Context, userID uuid.UUID) (billing.Owner, bool) {
	if scope, ok := resource.ScopeFromContext(ctx); ok && scope.OwnerType == resource.OwnerOrganization {
		return billing.Owner{Type: resource.OwnerOrganization, ID: scope.OwnerID, ActorID: scope.ActorID}, true
	}
	return billing.Owner{Type: resource.OwnerUser, ID: userID, ActorID: userID}, false
}

func (h *Billing) ListPlans(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	plans, err := h.svc.ListPlansPublic(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list plans")
		return
	}
	out := make([]map[string]any, 0, len(plans))
	for _, p := range plans {
		out = append(out, billing.PlanToJSON(p))
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"plans": out}})
}

func (h *Billing) ListTokenPackagesPublic(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	pkgs, err := h.svc.ListTokenPackages(r.Context(), true)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not list packages")
		return
	}
	list := make([]map[string]any, 0, len(pkgs))
	for _, p := range pkgs {
		list = append(list, map[string]any{
			"id":         p.ID.String(),
			"name":       p.Name,
			"tokens":     p.Tokens,
			"price_usd":  p.PriceUSD,
			"sort_order": p.SortOrder,
		})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"packages": list}})
}

func (h *Billing) Me(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	owner, _ := billingOwnerFromRequest(r.Context(), p.UserID)
	sum, err := h.svc.GetOwnerSummary(r.Context(), owner)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "billing summary failed")
		return
	}
	pay, _ := h.svc.ListPaymentsForOwner(r.Context(), owner, 20)
	since := time.Now().UTC().AddDate(0, 0, -30)
	usageRows, _ := h.svc.UsageBreakdownSince(r.Context(), owner.ID, since, 100)
	recentRows, _ := h.svc.UsageRecentEvents(r.Context(), owner.ID, since, 25)
	usageList := make([]map[string]any, 0, len(usageRows))
	for _, row := range usageRows {
		usageList = append(usageList, map[string]any{
			"memory_type": row.MemoryType,
			"operation":   row.Operation,
			"tokens":      row.Tokens,
			"events":      row.EventCount,
			"actor_id":    row.ActorID,
			"actor_email": row.ActorEmail,
		})
	}
	recentList := make([]map[string]any, 0, len(recentRows))
	for _, row := range recentRows {
		item := map[string]any{
			"id":          row.ID,
			"operation":   row.Operation,
			"memory_type": row.MemoryType,
			"tokens":      row.Tokens,
			"created_at":  row.CreatedAt.UTC().Format(time.RFC3339Nano),
		}
		if row.InstanceID != nil {
			item["instance_id"] = row.InstanceID.String()
		}
		if row.Instance != "" {
			item["instance_name"] = row.Instance
		}
		recentList = append(recentList, item)
	}
	storageUsage, storageUsageErr := h.svc.LoadOwnerStorageUsage(r.Context(), owner)
	data := map[string]any{
		"tokens_remaining":   sum.TokensLeft,
		"storage_used_bytes": sum.StorageUsedBytes,
		"storage_files":      int64(0),
		"buckets":            sum.Buckets,
		"payments":           pay,
		"usage_breakdown_recent": map[string]any{
			"days":  30,
			"since": since.Format(time.RFC3339Nano),
			"rows":  usageList,
		},
		"recent_activity": map[string]any{
			"days":  30,
			"since": since.Format(time.RFC3339Nano),
			"rows":  recentList,
		},
	}
	if storageUsageErr == nil {
		data["storage_files"] = storageUsage.StoredFiles
	}
	if sum.Subscription != nil {
		data["subscription"] = map[string]any{
			"id":                   sum.Subscription.ID.String(),
			"status":               sum.Subscription.Status,
			"current_period_start": sum.Subscription.CurrentPeriodStart.UTC().Format("2006-01-02T15:04:05Z07:00"),
			"current_period_end":   sum.Subscription.CurrentPeriodEnd.UTC().Format("2006-01-02T15:04:05Z07:00"),
			"cancel_at_period_end": sum.Subscription.CancelAtPeriodEnd,
		}
	}
	if sum.Plan != nil {
		data["plan"] = billing.PlanToJSON(*sum.Plan)
		maxStorageBytes := int64(sum.Plan.MaxStorageMB) * 1024 * 1024
		data["storage_limit_bytes"] = maxStorageBytes
		if maxStorageBytes > 0 {
			pct := (float64(sum.StorageUsedBytes) / float64(maxStorageBytes)) * 100
			if pct < 0 {
				pct = 0
			}
			if pct > 100 {
				pct = 100
			}
			data["storage_used_pct"] = pct
		} else {
			data["storage_used_pct"] = 0.0
		}
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": data})
}

type subscribeBody struct {
	PlanSlug string `json:"plan_slug"`
}

func (h *Billing) Subscribe(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body subscribeBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	owner, organization := billingOwnerFromRequest(r.Context(), p.UserID)
	if organization {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization plans are assigned by a superadmin")
		return
	}
	if err := h.svc.SubscribeOwner(r.Context(), owner, billing.SubscribeInput{PlanSlug: body.PlanSlug}); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type cancelBody struct {
	CancelAtPeriodEnd bool `json:"cancel_at_period_end"`
}

func (h *Billing) Cancel(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	var body cancelBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	owner, organization := billingOwnerFromRequest(r.Context(), p.UserID)
	if organization {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization subscriptions are managed by a superadmin")
		return
	}
	if err := h.svc.CancelOwner(r.Context(), owner, billing.CancelInput{CancelAtPeriodEnd: body.CancelAtPeriodEnd}); err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "cancel failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type consumeBody struct {
	Amount int64 `json:"amount"`
}

func (h *Billing) Consume(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	if _, organization := billingOwnerFromRequest(r.Context(), p.UserID); organization {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "manual token consumption is not available")
		return
	}
	var body consumeBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	err := h.svc.ConsumeTokensWithUsage(r.Context(), p.UserID, body.Amount,
		&billing.UsageLedger{Operation: "manual_consume"})
	if errors.Is(err, billing.ErrTokensExhausted) {
		WriteError(w, http.StatusPaymentRequired, "TOKENS_EXHAUSTED", "insufficient tokens")
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type purchasePkgBody struct {
	PackageID string `json:"package_id"`
}

// PurchasePackage self-serve MVP: completes payment and credits purchase bucket (no external PSP).
func (h *Billing) PurchasePackage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	p, ok := auth.PrincipalFromContext(r.Context())
	if !ok {
		WriteError(w, http.StatusUnauthorized, "UNAUTHORIZED", "missing authentication")
		return
	}
	if _, organization := billingOwnerFromRequest(r.Context(), p.UserID); organization {
		WriteError(w, http.StatusForbidden, "FORBIDDEN", "organization token grants are managed by a superadmin")
		return
	}
	var body purchasePkgBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	pid, err := uuid.Parse(strings.TrimSpace(body.PackageID))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid package_id")
		return
	}
	payID, err := h.svc.PurchaseTokenPackage(r.Context(), p.UserID, pid)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"payment_id": payID.String()}})
}

type BillingAdmin struct {
	svc   *billing.Service
	audit *repository.AdminAuditRepo
}

func NewBillingAdmin(svc *billing.Service, audit ...*repository.AdminAuditRepo) *BillingAdmin {
	h := &BillingAdmin{svc: svc}
	if len(audit) > 0 {
		h.audit = audit[0]
	}
	return h
}

func (a *BillingAdmin) ListPlans(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	plans, err := a.svc.ListPlansAdmin(r.Context())
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "list failed")
		return
	}
	out := make([]map[string]any, 0, len(plans))
	for _, p := range plans {
		out = append(out, billing.PlanToJSON(p))
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"plans": out}})
}

type planBody struct {
	Name                      string   `json:"name"`
	Slug                      string   `json:"slug"`
	PriceMonthlyUSD           int      `json:"price_monthly_usd"`
	PriceYearlyUSD            int      `json:"price_yearly_usd"`
	MaxInstances              int      `json:"max_instances"`
	MaxAgents                 int      `json:"max_agents"`
	APIRequestsPerDay         int      `json:"api_requests_per_day"`
	MonthlyTokens             int64    `json:"monthly_tokens"`
	MaxStorageMB              int64    `json:"max_storage_mb"`
	AllowedMemoryTypes        []string `json:"allowed_memory_types"`
	GardenerEnabled           bool     `json:"gardener_enabled"`
	OrganizationsEnabled      *bool    `json:"organizations_enabled"`
	MaxOrganizations          *int     `json:"max_organizations"`
	MaxMembersPerOrganization *int     `json:"max_members_per_organization"`
	PersonalProxyEnabled      *bool    `json:"personal_proxy_enabled"`
	SortOrder                 int      `json:"sort_order"`
	IsPublic                  bool     `json:"is_public"`
	IsArchived                bool     `json:"is_archived"`
}

func (a *BillingAdmin) CreatePlan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	var body planBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if body.AllowedMemoryTypes == nil {
		body.AllowedMemoryTypes = []string{"rag"}
	}
	if body.MaxAgents <= 0 {
		body.MaxAgents = 1
	}
	if body.APIRequestsPerDay <= 0 {
		body.APIRequestsPerDay = 1000
	}
	maxOrganizations := 0
	if body.MaxOrganizations != nil {
		maxOrganizations = *body.MaxOrganizations
	}
	if maxOrganizations < 0 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "max_organizations cannot be negative")
		return
	}
	maxMembers := 0
	if body.MaxMembersPerOrganization != nil {
		maxMembers = *body.MaxMembersPerOrganization
	}
	if maxMembers < 0 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "max_members_per_organization cannot be negative")
		return
	}
	if body.MaxMembersPerOrganization != nil && *body.MaxMembersPerOrganization < 0 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "max_members_per_organization cannot be negative")
		return
	}
	organizationsEnabled := body.OrganizationsEnabled != nil && *body.OrganizationsEnabled
	id, err := a.svc.AdminCreatePlan(r.Context(), billing.PlanUpsert{
		Name: body.Name, Slug: body.Slug, PriceMonthlyUSD: body.PriceMonthlyUSD, PriceYearlyUSD: body.PriceYearlyUSD,
		MaxInstances: body.MaxInstances, MaxAgents: body.MaxAgents, APIRequestsPerDay: body.APIRequestsPerDay, MonthlyTokens: body.MonthlyTokens, MaxStorageMB: body.MaxStorageMB,
		AllowedMemoryTypes: body.AllowedMemoryTypes, GardenerEnabled: body.GardenerEnabled,
		OrganizationsEnabled: &organizationsEnabled, MaxOrganizations: &maxOrganizations,
		MaxMembersPerOrganization: &maxMembers,
		PersonalProxyEnabled:      body.PersonalProxyEnabled,
		SortOrder:                 body.SortOrder, IsPublic: body.IsPublic, IsArchived: body.IsArchived,
	})
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"id": id.String()}})
}

func (a *BillingAdmin) UpdatePlan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var body planBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if body.AllowedMemoryTypes == nil {
		body.AllowedMemoryTypes = []string{"rag"}
	}
	if body.MaxAgents <= 0 {
		body.MaxAgents = 1
	}
	if body.APIRequestsPerDay <= 0 {
		body.APIRequestsPerDay = 1000
	}
	if body.MaxOrganizations != nil && *body.MaxOrganizations < 0 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "max_organizations cannot be negative")
		return
	}
	if body.MaxMembersPerOrganization != nil && *body.MaxMembersPerOrganization < 0 {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "max_members_per_organization cannot be negative")
		return
	}
	if err := a.svc.AdminUpdatePlan(r.Context(), id, billing.PlanUpsert{
		Name: body.Name, Slug: body.Slug, PriceMonthlyUSD: body.PriceMonthlyUSD, PriceYearlyUSD: body.PriceYearlyUSD,
		MaxInstances: body.MaxInstances, MaxAgents: body.MaxAgents, APIRequestsPerDay: body.APIRequestsPerDay, MonthlyTokens: body.MonthlyTokens, MaxStorageMB: body.MaxStorageMB,
		AllowedMemoryTypes: body.AllowedMemoryTypes, GardenerEnabled: body.GardenerEnabled,
		OrganizationsEnabled: body.OrganizationsEnabled, MaxOrganizations: body.MaxOrganizations,
		MaxMembersPerOrganization: body.MaxMembersPerOrganization,
		PersonalProxyEnabled:      body.PersonalProxyEnabled,
		SortOrder:                 body.SortOrder, IsPublic: body.IsPublic, IsArchived: body.IsArchived,
	}); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

func (a *BillingAdmin) DeletePlan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodDelete {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	err = a.svc.AdminDeletePlan(r.Context(), id)
	if errors.Is(err, billing.ErrPlanDeleteInUse) {
		WriteError(w, http.StatusConflict, "CONFLICT", err.Error())
		return
	}
	if errors.Is(err, billing.ErrPlanNotFound) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "plan not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "delete failed")
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type pkgBody struct {
	Name      string `json:"name"`
	Tokens    int64  `json:"tokens"`
	PriceUSD  int    `json:"price_usd"`
	SortOrder int    `json:"sort_order"`
	IsActive  bool   `json:"is_active"`
}

func (a *BillingAdmin) ListPackages(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	pkgs, err := a.svc.ListTokenPackages(r.Context(), false)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "list failed")
		return
	}
	list := make([]map[string]any, 0, len(pkgs))
	for _, p := range pkgs {
		list = append(list, map[string]any{
			"id": p.ID.String(), "name": p.Name, "tokens": p.Tokens, "price_usd": p.PriceUSD,
			"is_active": p.IsActive, "sort_order": p.SortOrder,
			"created_at": p.CreatedAt.UTC().Format("2006-01-02T15:04:05Z07:00"),
		})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"packages": list}})
}

func (a *BillingAdmin) CreatePackage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	var body pkgBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	id, err := a.svc.AdminCreatePackage(r.Context(), billing.PackageUpsert{
		Name: body.Name, Tokens: body.Tokens, PriceUSD: body.PriceUSD, SortOrder: body.SortOrder, IsActive: body.IsActive,
	})
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"id": id.String()}})
}

func (a *BillingAdmin) UpdatePackage(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPatch {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	id, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid id")
		return
	}
	var body pkgBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if err := a.svc.AdminUpdatePackage(r.Context(), id, billing.PackageUpsert{
		Name: body.Name, Tokens: body.Tokens, PriceUSD: body.PriceUSD, SortOrder: body.SortOrder, IsActive: body.IsActive,
	}); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	w.WriteHeader(http.StatusNoContent)
}

type manualPaymentBody struct {
	UserID         string  `json:"user_id"`
	OrganizationID string  `json:"organization_id"`
	PackageID      *string `json:"package_id"`
	PlanID         *string `json:"plan_id"`
	AmountKopecks  int     `json:"amount_kopecks"`
	Notes          string  `json:"notes"`
}

func (a *BillingAdmin) RecordPayment(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPost {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	var body manualPaymentBody
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if body.OrganizationID != "" && body.UserID != "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "specify either user_id or organization_id")
		return
	}
	if body.OrganizationID != "" && body.PackageID != nil && *body.PackageID != "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "token packages cannot be granted to an organization")
		return
	}
	var owner billing.Owner
	if body.OrganizationID != "" {
		organizationID, err := uuid.Parse(body.OrganizationID)
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization_id")
			return
		}
		admin, _ := auth.PrincipalFromContext(r.Context())
		owner = billing.Owner{Type: resource.OwnerOrganization, ID: organizationID, ActorID: admin.UserID}
	} else {
		userID, err := uuid.Parse(body.UserID)
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid user_id")
			return
		}
		owner = billing.Owner{Type: resource.OwnerUser, ID: userID, ActorID: userID}
	}
	in := billing.ManualPaymentInput{UserID: owner.ID, Owner: owner, AmountKopecks: body.AmountKopecks, Notes: body.Notes}
	if body.PackageID != nil && *body.PackageID != "" {
		pid, err := uuid.Parse(*body.PackageID)
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid package_id")
			return
		}
		in.PackageID = &pid
	}
	if body.PlanID != nil && *body.PlanID != "" {
		plid, err := uuid.Parse(*body.PlanID)
		if err != nil {
			WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid plan_id")
			return
		}
		in.PlanID = &plid
	}
	id, err := a.svc.RecordManualPayment(r.Context(), in)
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	WriteJSON(w, http.StatusCreated, map[string]any{"data": map[string]any{"payment_id": id.String()}})
}

func (a *BillingAdmin) ListPayments(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodGet {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	limit := 100
	if v := r.URL.Query().Get("limit"); v != "" {
		if n, err := strconv.Atoi(v); err == nil {
			limit = n
		}
	}
	pays, err := a.svc.ListPaymentsAdmin(r.Context(), limit)
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "list failed")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"payments": pays}})
}

func (a *BillingAdmin) OrganizationBilling(w http.ResponseWriter, r *http.Request) {
	organizationID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	admin, _ := auth.PrincipalFromContext(r.Context())
	details, err := a.svc.AdminOrganizationBilling(r.Context(), organizationID, admin.UserID)
	if errors.Is(err, pgx.ErrNoRows) {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization not found")
		return
	}
	if err != nil {
		WriteError(w, http.StatusInternalServerError, "INTERNAL", "could not load organization billing")
		return
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": organizationBillingJSON(details)})
}

func organizationBillingJSON(details *billing.OrganizationBillingDetails) map[string]any {
	buckets := details.Summary.Buckets
	if buckets == nil {
		buckets = []billing.BucketSummary{}
	}
	summary := map[string]any{
		"tokens_remaining":   details.Summary.TokensLeft,
		"storage_used_bytes": details.Summary.StorageUsedBytes,
		"buckets":            buckets,
	}
	if details.Summary.Plan != nil {
		summary["plan"] = billing.PlanToJSON(*details.Summary.Plan)
	}
	if sub := details.Summary.Subscription; sub != nil {
		summary["subscription"] = map[string]any{
			"id":                   sub.ID.String(),
			"status":               sub.Status,
			"current_period_start": sub.CurrentPeriodStart.UTC().Format(time.RFC3339Nano),
			"current_period_end":   sub.CurrentPeriodEnd.UTC().Format(time.RFC3339Nano),
			"cancel_at_period_end": sub.CancelAtPeriodEnd,
		}
	}
	usage := make([]map[string]any, 0, len(details.Usage))
	for _, event := range details.Usage {
		row := map[string]any{
			"id":            event.ID,
			"operation":     event.Operation,
			"memory_type":   event.MemoryType,
			"tokens":        event.Tokens,
			"created_at":    event.CreatedAt.UTC().Format(time.RFC3339Nano),
			"instance_name": event.Instance,
			"actor_email":   event.ActorEmail,
		}
		if event.InstanceID != nil {
			row["instance_id"] = event.InstanceID.String()
		}
		if event.ActorID != nil {
			row["actor_id"] = event.ActorID.String()
		}
		usage = append(usage, row)
	}
	payments := make([]map[string]any, 0, len(details.Payments))
	for _, payment := range details.Payments {
		row := map[string]any{
			"id":             payment.ID.String(),
			"type":           payment.Type,
			"amount_kopecks": payment.AmountKopecks,
			"currency":       payment.Currency,
			"status":         payment.Status,
			"created_at":     payment.CreatedAt,
		}
		if payment.CompletedAt != nil {
			row["completed_at"] = payment.CompletedAt
		}
		if payment.Notes != nil {
			row["notes"] = payment.Notes
		}
		payments = append(payments, row)
	}
	return map[string]any{
		"organization_id":   details.OrganizationID.String(),
		"organization_name": details.OrganizationName,
		"status":            details.Status,
		"owner_id":          details.OwnerID,
		"owner_email":       details.OwnerEmail,
		"member_count":      details.MemberCount,
		"active_instances":  details.ActiveInstances,
		"storage_files":     details.StorageFiles,
		"summary":           summary,
		"payments":          payments,
		"usage":             usage,
	}
}

func (a *BillingAdmin) OrganizationSetPlan(w http.ResponseWriter, r *http.Request) {
	if r.Method != http.MethodPut {
		WriteError(w, http.StatusMethodNotAllowed, "METHOD_NOT_ALLOWED", http.StatusText(http.StatusMethodNotAllowed))
		return
	}
	organizationID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	var body struct {
		PlanSlug string `json:"plan_slug"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if err := a.svc.OrganizationExists(r.Context(), organizationID); err != nil {
		WriteError(w, http.StatusNotFound, "NOT_FOUND", "organization not found")
		return
	}
	admin, _ := auth.PrincipalFromContext(r.Context())
	owner := billing.Owner{Type: resource.OwnerOrganization, ID: organizationID, ActorID: admin.UserID}
	planSlug := strings.TrimSpace(body.PlanSlug)
	if planSlug == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "plan_slug is required; organization subscriptions cannot be removed here")
		return
	}
	if err := a.svc.SubscribeOwner(r.Context(), owner, billing.SubscribeInput{PlanSlug: planSlug}); err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if a.audit != nil {
		adminID := admin.UserID
		_ = a.audit.Log(r.Context(), &adminID, "organization.plan_change", nil, map[string]any{"organization_id": organizationID.String(), "plan_slug": planSlug})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}

func (a *BillingAdmin) OrganizationGrantTokens(w http.ResponseWriter, r *http.Request) {
	organizationID, err := uuid.Parse(chi.URLParam(r, "id"))
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "invalid organization id")
		return
	}
	var body struct {
		Tokens int64  `json:"tokens"`
		Reason string `json:"reason"`
	}
	if err := json.NewDecoder(r.Body).Decode(&body); err != nil {
		WriteError(w, http.StatusBadRequest, "INVALID_JSON", "invalid json body")
		return
	}
	if strings.TrimSpace(body.Reason) == "" {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", "reason is required")
		return
	}
	admin, _ := auth.PrincipalFromContext(r.Context())
	var paymentID uuid.UUID
	paymentID, err = a.svc.AdminGrantTokensToOwner(r.Context(), billing.Owner{Type: resource.OwnerOrganization, ID: organizationID, ActorID: admin.UserID}, body.Tokens, "admin grant: "+strings.TrimSpace(body.Reason))
	if errors.Is(err, billing.ErrTokensExhausted) {
		WriteError(w, http.StatusPaymentRequired, "TOKENS_EXHAUSTED", err.Error())
		return
	}
	if err != nil {
		WriteError(w, http.StatusBadRequest, "VALIDATION_ERROR", err.Error())
		return
	}
	if a.audit != nil {
		adminID := admin.UserID
		_ = a.audit.Log(r.Context(), &adminID, "organization.grant_tokens", nil, map[string]any{"organization_id": organizationID.String(), "tokens": body.Tokens, "payment_id": paymentID.String(), "reason": strings.TrimSpace(body.Reason)})
	}
	WriteJSON(w, http.StatusOK, map[string]any{"data": map[string]any{"ok": true}})
}
