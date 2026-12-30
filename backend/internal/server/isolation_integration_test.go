package server_test

import (
	"bytes"
	"context"
	"database/sql"
	"encoding/json"
	"fmt"
	"io"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	_ "github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"

	"github.com/n8node/maas/backend/internal/auth"
	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/config"
	"github.com/n8node/maas/backend/internal/handler"
	"github.com/n8node/maas/backend/internal/memory"
	"github.com/n8node/maas/backend/internal/models"
	"github.com/n8node/maas/backend/internal/objectstore"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/resource"
	"github.com/n8node/maas/backend/internal/server"
	whdispatch "github.com/n8node/maas/backend/internal/webhooks"
	"github.com/n8node/maas/backend/migrations"
)

const (
	isolationDatabaseName = "mnemoniqa_isolation_test"
	isolationDatabaseUser = "mnq_test"
	isolationConfirmValue = "I_CREATED_A_DISPOSABLE_LOOPBACK_TEST_DATABASE"
	testJWTSecret         = "synthetic-isolation-test-secret-only"
	testAPIKeySalt        = "synthetic-isolation-api-key-salt"
)

func TestPersonalDataOwnershipIsolation(t *testing.T) {
	dsn := os.Getenv("MNEMONIQA_ISOLATION_TEST_DATABASE_URL")
	if dsn == "" {
		t.Skip("set MNEMONIQA_ISOLATION_TEST_DATABASE_URL to an explicitly disposable loopback database")
	}
	if got := os.Getenv("MNEMONIQA_ISOLATION_TEST_CONFIRM"); got != isolationConfirmValue {
		t.Fatal("refusing database access without MNEMONIQA_ISOLATION_TEST_CONFIRM=" + isolationConfirmValue)
	}
	if err := validateDisposableDatabaseURL(dsn); err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithTimeout(context.Background(), 2*time.Minute)
	defer cancel()

	db, err := sql.Open("pgx", dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer db.Close()
	if err := db.PingContext(ctx); err != nil {
		t.Fatalf("connect disposable database: %v", err)
	}
	assertEmptyDisposableDatabase(t, ctx, db)

	if err := goose.SetDialect("postgres"); err != nil {
		t.Fatal(err)
	}
	goose.SetBaseFS(migrations.FS)
	if err := goose.UpContext(ctx, db, "."); err != nil {
		t.Fatalf("apply migrations to disposable database: %v", err)
	}

	pool, err := pgxpool.New(ctx, dsn)
	if err != nil {
		t.Fatal(err)
	}
	defer pool.Close()

	users := repository.NewUserRepo(pool)
	keys := repository.NewAPIKeyRepo(pool)
	billingService := billing.NewService(pool)
	passwordHash, err := auth.HashPassword("synthetic-test-password")
	if err != nil {
		t.Fatal(err)
	}
	userA := createSyntheticUser(t, ctx, users, billingService, "isolation-a@example.invalid", passwordHash)
	userB := createSyntheticUser(t, ctx, users, billingService, "isolation-b@example.invalid", passwordHash)
	tokenA := signSyntheticToken(t, userA.ID, userA.Email)
	tokenB := signSyntheticToken(t, userB.ID, userB.Email)
	impersonationToken := signSyntheticImpersonationToken(t, userA.ID, userA.Email, userB.ID)

	apiKeyA := "mnqtest-api-key-user-a-000000000000000000000"
	if _, err := keys.Create(ctx, userA.ID, "synthetic-test", auth.HashAPIKey(testAPIKeySalt, apiKeyA), apiKeyA[:16], []string{"*"}); err != nil {
		t.Fatalf("create synthetic API key: %v", err)
	}
	if _, err := pool.Exec(ctx, `UPDATE plans SET allowed_memory_types = ARRAY['rag','wiki','episodic','working','graph','reflective']::text[], max_instances = 100 WHERE slug = 'free'`); err != nil {
		t.Fatalf("enable all memory types for synthetic tests: %v", err)
	}
	adminUser, err := users.Create(ctx, "isolation-admin@example.invalid", passwordHash, "superadmin")
	if err != nil {
		t.Fatalf("create synthetic superadmin: %v", err)
	}
	adminToken := signSyntheticToken(t, adminUser.ID, adminUser.Email)
	var objectHeadCalls atomic.Int64
	var objectMu sync.Mutex
	objects := map[string][]byte{}
	objectServer := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		key := strings.TrimPrefix(r.URL.Path, "/synthetic-bucket/")
		objectMu.Lock()
		body, found := objects[key]
		switch r.Method {
		case http.MethodPut:
			body, _ = io.ReadAll(r.Body)
			objects[key] = body
			found = true
		case http.MethodHead:
			objectHeadCalls.Add(1)
		case http.MethodGet:
		case http.MethodPost:
			if _, ok := r.URL.Query()["delete"]; ok {
				objectMu.Unlock()
				w.Header().Set("Content-Type", "application/xml")
				_, _ = w.Write([]byte("<DeleteResult></DeleteResult>"))
				return
			}
			objectMu.Unlock()
			http.Error(w, "unsupported method", http.StatusMethodNotAllowed)
			return
		default:
			objectMu.Unlock()
			http.Error(w, "unsupported method", http.StatusMethodNotAllowed)
			return
		}
		objectMu.Unlock()
		if !found {
			http.NotFound(w, r)
			return
		}
		w.Header().Set("Content-Length", fmt.Sprint(len(body)))
		w.Header().Set("Content-Type", "text/plain")
		if r.Method != http.MethodHead {
			_, _ = w.Write(body)
		}
	}))
	defer objectServer.Close()
	sealedSecret, err := objectstore.Seal(testJWTSecret, "synthetic-object-secret")
	if err != nil {
		t.Fatalf("seal synthetic object-store credential: %v", err)
	}
	storageSettings, err := json.Marshal(objectstore.PersistedSettings{
		Enabled: true, Endpoint: objectServer.URL, Bucket: "synthetic-bucket", Region: "us-east-1",
		AccessKeyID: "synthetic-access-key", SecretSealed: sealedSecret, UsePathStyle: true,
	})
	if err != nil {
		t.Fatalf("encode synthetic object-store settings: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO platform_settings (key, value, updated_at) VALUES ('s3_object_storage', $1, now())`, string(storageSettings)); err != nil {
		t.Fatalf("configure synthetic object storage: %v", err)
	}

	appConfig := &config.Config{JWTSecret: testJWTSecret, APIKeySalt: testAPIKeySalt}
	router := server.New(server.Options{
		HealthHandler: handler.NewHealth("isolation-test", pool),
		Config:        appConfig,
		Pool:          pool,
	})
	httpServer := httptest.NewServer(router)
	defer httpServer.Close()

	if got := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances", "", nil, nil).status; got != http.StatusUnauthorized {
		t.Fatalf("unauthenticated memory API status = %d, want %d", got, http.StatusUnauthorized)
	}
	impersonatedList := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances?private-query=must-not-be-audited", impersonationToken, nil, nil)
	assertStatus(t, impersonatedList, http.StatusOK)
	var impersonationAuditCount int
	var impersonationAuditDetails []byte
	if err := pool.QueryRow(ctx, `SELECT count(*), min(details::text) FROM admin_audit_log WHERE admin_user_id = $1 AND target_user_id = $2 AND action = 'user.impersonation.api_request' AND details->>'method' = 'GET' AND COALESCE(details->>'route', '') <> ''`, userB.ID, userA.ID).Scan(&impersonationAuditCount, &impersonationAuditDetails); err != nil || impersonationAuditCount != 1 {
		t.Fatalf("impersonated API request audit count = %d, want 1; err=%v", impersonationAuditCount, err)
	}
	if strings.Contains(string(impersonationAuditDetails), "private-query") || strings.Contains(string(impersonationAuditDetails), "must-not-be-audited") {
		t.Fatalf("impersonation audit unexpectedly includes query data: %s", impersonationAuditDetails)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM admin_audit_log WHERE admin_user_id = $1 AND target_user_id = $2`, userB.ID, userA.ID); err != nil {
		t.Fatalf("clear synthetic impersonation audit: %v", err)
	}

	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/admin/users", tokenA, nil, nil), http.StatusForbidden)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/admin/users", adminToken, nil, nil), http.StatusOK)
	var adminInstances apiResponse
	var adminAgents apiResponse
	auditEndpoint := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/admin/audit-log", adminToken, nil, nil)
	assertStatus(t, auditEndpoint, http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/admin/users/"+userA.ID.String()+"/impersonate", adminToken, nil, nil), http.StatusOK)
	if _, err := pool.Exec(ctx, `ALTER TABLE admin_audit_log RENAME TO admin_audit_log_unavailable`); err != nil {
		t.Fatalf("simulate unavailable audit repository: %v", err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/admin/users/"+userA.ID.String()+"/impersonate", adminToken, nil, nil), http.StatusServiceUnavailable)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances", impersonationToken, nil, nil), http.StatusServiceUnavailable)
	if _, err := pool.Exec(ctx, `ALTER TABLE admin_audit_log_unavailable RENAME TO admin_audit_log`); err != nil {
		t.Fatalf("restore synthetic audit repository: %v", err)
	}

	// The account owner always comes from the authenticated principal, never a client-supplied ID.
	instanceA := createInstance(t, httpServer, tokenA, "A private memory", userB.ID.String())
	instanceB := createInstance(t, httpServer, tokenB, "B private memory", userA.ID.String())
	instancesByType := make(map[string]string, 6)
	for _, memoryType := range []string{"rag", "wiki", "episodic", "working", "graph", "reflective"} {
		instancesByType[memoryType] = createInstanceOfType(t, httpServer, tokenA, "A private "+memoryType, memoryType)
	}

	organizationA, organizationB := uuid.New(), uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO organizations (id, name, created_by) VALUES ($1, 'Synthetic organization A', $2), ($3, 'Synthetic organization B', $4)`, organizationA, userA.ID, organizationB, userB.ID); err != nil {
		t.Fatalf("create synthetic organizations: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'owner'), ($1, $3, 'member'), ($4, $3, 'owner')`, organizationA, userA.ID, userB.ID, organizationB); err != nil {
		t.Fatalf("create synthetic organization memberships: %v", err)
	}
	orgAHeader := map[string]string{"X-Organization-ID": organizationA.String()}
	orgBHeader := map[string]string{"X-Organization-ID": organizationB.String()}
	personalHook := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/webhooks", tokenA, nil, map[string]any{
		"url": "https://hooks.example.invalid/deliver", "events": []string{"memory.document.indexed"},
	})
	assertStatus(t, personalHook, http.StatusCreated)
	orgHookA := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/webhooks", tokenA, orgAHeader, map[string]any{
		"url": "https://hooks.example.invalid/deliver", "events": []string{"memory.document.indexed"},
	})
	assertStatus(t, orgHookA, http.StatusCreated)
	orgHookB := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/webhooks", tokenB, orgBHeader, map[string]any{
		"url": "https://hooks.example.invalid/deliver", "events": []string{"memory.document.indexed"},
	})
	assertStatus(t, orgHookB, http.StatusCreated)
	var personalHookData struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(personalHook.body, &personalHookData); err != nil {
		t.Fatal(err)
	}
	var orgHookAData, orgHookBData struct {
		Data struct {
			ID     string `json:"id"`
			Secret string `json:"secret"`
		} `json:"data"`
	}
	if err := json.Unmarshal(orgHookA.body, &orgHookAData); err != nil {
		t.Fatal(err)
	}
	if err := json.Unmarshal(orgHookB.body, &orgHookBData); err != nil {
		t.Fatal(err)
	}
	orgReadOnly := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/webhooks", tokenB, orgAHeader, map[string]any{"url": "https://hooks.example.invalid/deliver", "events": []string{"memory.document.indexed"}})
	assertStatus(t, orgReadOnly, http.StatusForbidden)
	// Organization A starts with no billing plan/balance; that state must not
	// inherit the creator's personal subscription and only a superadmin can fund it.
	orgBilling := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/admin/organizations/"+organizationA.String()+"/billing", adminToken, nil, nil)
	assertStatus(t, orgBilling, http.StatusOK)
	var orgBillingData struct {
		Data struct {
			Summary struct {
				TokensRemaining int64           `json:"tokens_remaining"`
				Plan            json.RawMessage `json:"plan"`
			} `json:"summary"`
		} `json:"data"`
	}
	if err := json.Unmarshal(orgBilling.body, &orgBillingData); err != nil {
		t.Fatalf("decode organization billing: %v", err)
	}
	if orgBillingData.Data.Summary.TokensRemaining != 0 || (len(orgBillingData.Data.Summary.Plan) > 0 && string(orgBillingData.Data.Summary.Plan) != "null") {
		t.Fatalf("unfunded organization inherited a creator subscription/balance: %s", orgBilling.body)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/admin/organizations/"+organizationA.String()+"/billing", tokenA, nil, nil), http.StatusForbidden)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/billing/me", tokenB, orgAHeader, nil), http.StatusForbidden)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPut, "/api/v1/admin/organizations/"+organizationA.String()+"/plan", tokenB, nil, map[string]any{"plan_slug": "free"}), http.StatusForbidden)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/admin/organizations/"+organizationA.String()+"/grant-tokens", tokenB, nil, map[string]any{"tokens": 100, "reason": "unauthorized synthetic grant"}), http.StatusForbidden)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/organizations/"+organizationA.String()+"/plan", tokenA, nil, map[string]any{"plan_slug": "free"}), http.StatusNotFound)
	if _, err := pool.Exec(ctx, `INSERT INTO plans (name, slug, monthly_tokens, max_instances, max_storage_mb, allowed_memory_types, is_public) VALUES ('Synthetic low-balance workspace', 'synthetic-workspace-low-balance', 1000, 100, 1, ARRAY['rag']::text[], false)`); err != nil {
		t.Fatalf("create synthetic low-balance workspace plan: %v", err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPut, "/api/v1/admin/organizations/"+organizationA.String()+"/plan", adminToken, nil, map[string]any{"plan_slug": "synthetic-workspace-low-balance"}), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPut, "/api/v1/admin/organizations/"+organizationB.String()+"/plan", adminToken, nil, map[string]any{"plan_slug": "synthetic-workspace-low-balance"}), http.StatusOK)
	var orgOwnerBalanceBefore, orgMemberBalanceBefore int64
	if err := pool.QueryRow(ctx, `SELECT COALESCE(SUM(tokens_used), 0)::bigint FROM token_balances WHERE user_id = $1`, userA.ID).Scan(&orgOwnerBalanceBefore); err != nil {
		t.Fatalf("read organization owner balance before creation: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT COALESCE(SUM(tokens_used), 0)::bigint FROM token_balances WHERE user_id = $1`, userB.ID).Scan(&orgMemberBalanceBefore); err != nil {
		t.Fatalf("read organization member balance before creation: %v", err)
	}
	orgInstanceResponse := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances", tokenA, orgAHeader, map[string]any{
		"name": "Organization A shared RAG", "memory_type": "rag",
	})
	assertStatus(t, orgInstanceResponse, http.StatusCreated)
	orgInstanceA := decodeCreatedInstanceID(t, orgInstanceResponse)
	dispatcher := whdispatch.NewDispatcher(pool, nil)
	instanceUUID, err := uuid.Parse(orgInstanceA)
	if err != nil {
		t.Fatal(err)
	}
	if err := dispatcher.PublishEvent(resource.WithScope(ctx, resource.Scope{OwnerType: resource.OwnerOrganization, OwnerID: organizationA, ActorID: userA.ID, ServiceOwnerID: userA.ID, Role: "owner"}), userA.ID, "memory.document.indexed", map[string]any{"filename": "organization-only.txt"}, &instanceUUID, nil); err != nil {
		t.Fatalf("publish organization event: %v", err)
	}
	var personalDeliveryCount, organizationDeliveryCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM webhook_deliveries WHERE webhook_id = $1`, personalHookData.Data.ID).Scan(&personalDeliveryCount); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id WHERE w.owner_type='organization' AND w.owner_id=$1`, organizationA).Scan(&organizationDeliveryCount); err != nil {
		t.Fatal(err)
	}
	if personalDeliveryCount != 0 || organizationDeliveryCount != 1 {
		t.Fatalf("organization event delivery leaked across workspace: personal=%d org=%d", personalDeliveryCount, organizationDeliveryCount)
	}
	if _, err := pool.Exec(ctx, `UPDATE webhooks SET enabled=false WHERE id=$1 OR id=$2`, orgHookAData.Data.ID, orgHookBData.Data.ID); err != nil {
		t.Fatal(err)
	}
	var queuedPayload []byte
	if err := pool.QueryRow(ctx, `SELECT payload FROM webhook_deliveries d JOIN webhooks w ON w.id=d.webhook_id WHERE w.owner_type='organization' AND w.owner_id=$1 LIMIT 1`, organizationA).Scan(&queuedPayload); err != nil || !strings.Contains(string(queuedPayload), organizationA.String()) {
		t.Fatalf("organization webhook event did not retain workspace context: payload=%s err=%v", queuedPayload, err)
	}
	quotaFileID := uuid.New()
	quotaObjectKey := fmt.Sprintf("memory-uploads/%s/%s/synthetic/storage-quota.txt", userA.ID, orgInstanceA)
	if _, err := pool.Exec(ctx, `INSERT INTO memory_stored_files (id, user_id, uploaded_by_user_id, instance_id, object_key, filename, mime_type, byte_size) VALUES ($1, $2, $2, $3, $4, 'storage-quota.txt', 'text/plain', 1048576)`, quotaFileID, userA.ID, orgInstanceA, quotaObjectKey); err != nil {
		t.Fatalf("create synthetic organization quota file: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO resource_ownership (resource_type, resource_id, owner_type, owner_user_id, owner_organization_id, service_owner_id, created_by) VALUES ('stored_file', $1, 'organization', NULL, $2, $3, $3)`, quotaFileID, organizationA, userA.ID); err != nil {
		t.Fatalf("register synthetic organization quota file: %v", err)
	}
	quotaPresign := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+orgInstanceA+"/ingest-file/presign", tokenB, orgAHeader, map[string]any{"filename": "over-quota.txt", "content_type": "text/plain", "byte_size": 1})
	assertStatus(t, quotaPresign, http.StatusBadRequest)
	if _, err := pool.Exec(ctx, `DELETE FROM resource_ownership WHERE resource_type='stored_file' AND resource_id = $1`, quotaFileID); err != nil {
		t.Fatalf("remove synthetic organization file owner: %v", err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM memory_stored_files WHERE id = $1`, quotaFileID); err != nil {
		t.Fatalf("remove synthetic organization quota file: %v", err)
	}
	orgBInstanceResponse := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances", tokenB, orgBHeader, map[string]any{
		"name": "Organization B private RAG", "memory_type": "rag",
	})
	assertStatus(t, orgBInstanceResponse, http.StatusCreated)
	orgInstanceB := decodeCreatedInstanceID(t, orgBInstanceResponse)
	var orgOwnerBalanceAfter, orgMemberBalanceAfter int64
	if err := pool.QueryRow(ctx, `SELECT COALESCE(SUM(tokens_used), 0)::bigint FROM token_balances WHERE user_id = $1`, userA.ID).Scan(&orgOwnerBalanceAfter); err != nil || orgOwnerBalanceAfter != orgOwnerBalanceBefore {
		t.Fatalf("organization creation debited owner personal tokens: before=%d after=%d err=%v", orgOwnerBalanceBefore, orgOwnerBalanceAfter, err)
	}
	if err := pool.QueryRow(ctx, `SELECT COALESCE(SUM(tokens_used), 0)::bigint FROM token_balances WHERE user_id = $1`, userB.ID).Scan(&orgMemberBalanceAfter); err != nil || orgMemberBalanceAfter != orgMemberBalanceBefore {
		t.Fatalf("organization creation debited creator personal tokens: before=%d after=%d err=%v", orgMemberBalanceBefore, orgMemberBalanceAfter, err)
	}

	// Explicitly assign the existing free plan and fund only the organization,
	// then grant a separate balance and verify usage is actor-attributed and insufficient funds do not debit
	// either personal bucket or partially consume the workspace balance.
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/admin/organizations/"+organizationA.String()+"/grant-tokens", adminToken, nil, map[string]any{"tokens": 100, "reason": "synthetic integration grant"}), http.StatusOK)
	var ownerPersonalUsedBefore, memberPersonalUsedBefore int64
	if err := pool.QueryRow(ctx, `SELECT COALESCE(SUM(tokens_used), 0)::bigint FROM token_balances WHERE owner_type='user' AND owner_id=$1`, userA.ID).Scan(&ownerPersonalUsedBefore); err != nil {
		t.Fatalf("read owner's personal usage before workspace ingest: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT COALESCE(SUM(tokens_used), 0)::bigint FROM token_balances WHERE owner_type='user' AND owner_id=$1`, userB.ID).Scan(&memberPersonalUsedBefore); err != nil {
		t.Fatalf("read member's personal usage before workspace ingest: %v", err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+orgInstanceA+"/ingest", tokenB, orgAHeader, map[string]any{"text": "synthetic organization billing attribution"}), http.StatusOK)
	var usageOwnerType string
	var usageOwnerID, usageActorID uuid.UUID
	var organizationUsedTokens, personalOwnerUsedAfter, personalMemberUsedAfter int64
	if err := pool.QueryRow(ctx, `SELECT owner_type, owner_id, actor_user_id FROM usage_events WHERE memory_instance_id=$1 ORDER BY id DESC LIMIT 1`, orgInstanceA).Scan(&usageOwnerType, &usageOwnerID, &usageActorID); err != nil {
		t.Fatalf("read organization usage attribution: %v", err)
	}
	if usageOwnerType != "organization" || usageOwnerID != organizationA || usageActorID != userB.ID {
		t.Fatalf("organization usage attribution owner=%s/%s actor=%s, want organization %s actor %s", usageOwnerType, usageOwnerID, usageActorID, organizationA, userB.ID)
	}
	if err := pool.QueryRow(ctx, `SELECT COALESCE(SUM(tokens_used),0)::bigint FROM token_balances WHERE owner_type='organization' AND owner_id=$1`, organizationA).Scan(&organizationUsedTokens); err != nil {
		t.Fatalf("read organization token usage: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT COALESCE(SUM(tokens_used),0)::bigint FROM token_balances WHERE owner_type='user' AND owner_id=$1`, userA.ID).Scan(&personalOwnerUsedAfter); err != nil {
		t.Fatalf("read owner personal usage after workspace ingest: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT COALESCE(SUM(tokens_used),0)::bigint FROM token_balances WHERE owner_type='user' AND owner_id=$1`, userB.ID).Scan(&personalMemberUsedAfter); err != nil {
		t.Fatalf("read member personal usage after workspace ingest: %v", err)
	}
	if organizationUsedTokens <= 0 || personalOwnerUsedAfter != ownerPersonalUsedBefore || personalMemberUsedAfter != memberPersonalUsedBefore {
		t.Fatalf("organization ingest debited wrong owner: org=%d owner personal %d->%d member personal %d->%d", organizationUsedTokens, ownerPersonalUsedBefore, personalOwnerUsedAfter, memberPersonalUsedBefore, personalMemberUsedAfter)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+orgInstanceA+"/ingest", tokenB, orgAHeader, map[string]any{"text": strings.Repeat("insufficient balance check ", 5000)}), http.StatusPaymentRequired)
	var organizationUsedAfterFailure int64
	if err := pool.QueryRow(ctx, `SELECT COALESCE(SUM(tokens_used),0)::bigint FROM token_balances WHERE owner_type='organization' AND owner_id=$1`, organizationA).Scan(&organizationUsedAfterFailure); err != nil || organizationUsedAfterFailure != organizationUsedTokens {
		t.Fatalf("insufficient organization usage partially debited balance: before=%d after=%d err=%v", organizationUsedTokens, organizationUsedAfterFailure, err)
	}
	orgBillingAfter := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/admin/organizations/"+organizationA.String()+"/billing", adminToken, nil, nil)
	assertStatus(t, orgBillingAfter, http.StatusOK)
	if !strings.Contains(string(orgBillingAfter.body), userB.Email) {
		t.Fatalf("organization finance view omitted actor attribution: %s", orgBillingAfter.body)
	}

	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances", tokenA, nil, nil), http.StatusOK)
	personalInstances := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances", tokenA, nil, nil)
	if strings.Contains(string(personalInstances.body), orgInstanceA) {
		t.Fatalf("personal list contains organization-owned instance: %s", personalInstances.body)
	}
	orgList := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances", tokenB, orgAHeader, nil)
	assertStatus(t, orgList, http.StatusOK)
	if !strings.Contains(string(orgList.body), orgInstanceA) || strings.Contains(string(orgList.body), orgInstanceB) {
		t.Fatalf("organization member list did not isolate organization resources: %s", orgList.body)
	}
	if strings.Contains(string(orgList.body), instanceA) || strings.Contains(string(orgList.body), instancesByType["wiki"]) {
		t.Fatalf("organization list contains personal instances: %s", orgList.body)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+orgInstanceA, tokenB, orgAHeader, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+orgInstanceA, tokenA, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+orgInstanceA, tokenB, orgBHeader, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances", tokenB, orgAHeader, map[string]any{"name": "Member cannot create", "memory_type": "rag"}), http.StatusForbidden)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPatch, "/api/v1/instances/"+orgInstanceA, tokenB, orgAHeader, map[string]any{"name": "Member cannot rename"}), http.StatusForbidden)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/instances/"+orgInstanceA, tokenB, orgAHeader, nil), http.StatusForbidden)
	var legacyOwner, registryServiceOwner, registryActor uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT mi.user_id, ro.service_owner_id, ro.created_by FROM memory_instances mi JOIN resource_ownership ro ON ro.resource_id = mi.id WHERE mi.id = $1`, orgInstanceA).Scan(&legacyOwner, &registryServiceOwner, &registryActor); err != nil {
		t.Fatalf("read organization instance owner registry: %v", err)
	}
	if legacyOwner != userA.ID || registryServiceOwner != userA.ID || registryActor != userA.ID {
		t.Fatalf("organization owner/service owner/creator mismatch: legacy=%s service=%s actor=%s", legacyOwner, registryServiceOwner, registryActor)
	}
	if _, err := pool.Exec(ctx, `UPDATE organizations SET created_by = NULL WHERE id = $1`, organizationA); err != nil {
		t.Fatalf("remove synthetic creator attribution for service-owner fallback: %v", err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2`, organizationA, userA.ID); err != nil {
		t.Fatalf("remove synthetic organization creator membership: %v", err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances", tokenB, orgAHeader, nil), http.StatusOK)
	if _, err := pool.Exec(ctx, `UPDATE organizations SET created_by = $2 WHERE id = $1`, organizationA, userA.ID); err != nil {
		t.Fatalf("restore synthetic organization creator attribution: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'owner')`, organizationA, userA.ID); err != nil {
		t.Fatalf("restore synthetic organization creator membership: %v", err)
	}
	var activityCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM resource_activity_log WHERE resource_id = $1 AND actor_user_id = $2 AND action = 'memory.instance.created'`, orgInstanceA, userA.ID).Scan(&activityCount); err != nil || activityCount != 1 {
		t.Fatalf("organization creation activity rows=%d err=%v", activityCount, err)
	}
	if _, err := pool.Exec(ctx, `DELETE FROM organization_members WHERE organization_id = $1 AND user_id = $2`, organizationA, userB.ID); err != nil {
		t.Fatalf("remove synthetic organization member: %v", err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+orgInstanceA, tokenB, orgAHeader, nil), http.StatusNotFound)
	if _, err := pool.Exec(ctx, `INSERT INTO organization_members (organization_id, user_id, role) VALUES ($1, $2, 'member')`, organizationA, userB.ID); err != nil {
		t.Fatalf("restore synthetic organization member: %v", err)
	}
	adminInstances = requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/admin/instances?q=isolation-a%40example.invalid", adminToken, nil, nil)
	assertStatus(t, adminInstances, http.StatusOK)
	if !strings.Contains(string(adminInstances.body), "A private memory") {
		t.Fatalf("superadmin cannot list the synthetic user's instance metadata: %s", adminInstances.body)
	}
	assertInstanceList(t, httpServer, tokenA, instanceA, instanceB)
	assertInstanceList(t, httpServer, tokenB, instanceB, instanceA)

	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instanceA, tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instanceA, "", map[string]string{"X-API-Key": apiKeyA}, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instanceB, "", map[string]string{"X-API-Key": apiKeyA}, nil), http.StatusNotFound)

	patch := map[string]any{"name": "B attempted overwrite"}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPatch, "/api/v1/instances/"+instanceA, tokenB, nil, patch), http.StatusNotFound)
	assertInstanceName(t, httpServer, tokenA, instanceA, "A private memory")
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/instances/"+instanceA, tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPatch, "/api/v1/instances/"+instanceB, tokenB, nil, patch), http.StatusNoContent)
	assertInstanceName(t, httpServer, tokenB, instanceB, "B attempted overwrite")

	privateA := "synthetic_private_document_user_a_" + uuid.NewString()
	privateB := "synthetic_private_document_user_b_" + uuid.NewString()
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instanceA+"/ingest", tokenA, nil, map[string]any{"text": privateA, "user_id": userB.ID.String()}), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instanceB+"/ingest", tokenB, nil, map[string]any{"text": privateB, "user_id": userA.ID.String()}), http.StatusOK)
	assertQueryContains(t, httpServer, tokenA, instanceA, privateA)
	assertQueryContains(t, httpServer, tokenB, instanceB, privateB)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instanceA+"/query", tokenB, nil, map[string]any{"query": privateA, "synthesize": false}), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instancesByType["episodic"]+"/ingest", tokenA, nil, map[string]any{"text": "synthetic episodic secret", "user_id": "scope-a", "session_id": "session-a", "user_id_override": userB.ID.String()}), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instancesByType["episodic"]+"/query", tokenA, nil, map[string]any{"query": "synthetic episodic secret", "user_id": "scope-a", "session_id": "session-a"}), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["episodic"]+"/episodic/episodes?user_id=scope-a", tokenA, nil, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["episodic"]+"/episodic/episodes?user_id=scope-a", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instancesByType["graph"]+"/ingest", tokenA, nil, map[string]any{"text": "synthetic private graph entity", "user_id": "graph-scope"}), http.StatusOK)
	graphEntities := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["graph"]+"/graph/entities", tokenA, nil, nil)
	assertStatus(t, graphEntities, http.StatusOK)
	var graphEntityRows struct {
		Data struct {
			Entities []struct {
				ID string `json:"id"`
			} `json:"entities"`
		} `json:"data"`
	}
	if err := json.Unmarshal(graphEntities.body, &graphEntityRows); err != nil || len(graphEntityRows.Data.Entities) == 0 {
		t.Fatalf("owner graph entity list = %s; err=%v", graphEntities.body, err)
	}
	entityID := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO graph_entities (id, instance_id, user_scope, name, entity_type, description, state) VALUES ($1, $2, 'graph-scope', 'Synthetic Active Graph Node', 'entity', 'synthetic graph description', 'active')`, entityID, instancesByType["graph"]); err != nil {
		t.Fatalf("create synthetic active graph entity: %v", err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instancesByType["graph"]+"/graph/traverse", tokenA, nil, map[string]any{"start_entity_id": entityID, "user_id": "graph-scope"}), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["graph"]+"/graph/entities", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instancesByType["graph"]+"/query", tokenB, nil, map[string]any{"query": "synthetic private graph entity"}), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instancesByType["reflective"]+"/ingest", tokenA, nil, map[string]any{"text": "synthetic reflective secret", "user_id": "scope-a", "reaction_state": "neutral"}), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["reflective"]+"/reflective/reactions?user_id=scope-a", tokenA, nil, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["reflective"]+"/reflective/reactions?user_id=scope-a", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["reflective"]+"/reflective/stats", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["working"]+"/working/sessions", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["working"]+"/working/sessions", tokenA, nil, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instancesByType["wiki"]+"/ingest", tokenA, nil, map[string]any{"text": "synthetic private wiki secret", "source_title": "Synthetic private wiki", "user_id": "wiki-scope", "concepts": []map[string]string{{"title": "Synthetic private concept", "description": "synthetic private description"}}}), http.StatusOK)
	var wikiSourceID, wikiConceptID uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT id FROM wiki_sources WHERE instance_id = $1`, instancesByType["wiki"]).Scan(&wikiSourceID); err != nil {
		t.Fatalf("find synthetic wiki source: %v", err)
	}
	if err := pool.QueryRow(ctx, `SELECT id FROM wiki_concepts WHERE instance_id = $1`, instancesByType["wiki"]).Scan(&wikiConceptID); err != nil {
		t.Fatalf("find synthetic wiki concept: %v", err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["wiki"]+"/wiki/sources", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["wiki"]+"/wiki/concepts/"+wikiConceptID.String(), tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["wiki"]+"/wiki/action-log", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["wiki"]+"/wiki/gardener/proposals", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["wiki"]+"/wiki/gardener/repair", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPatch, "/api/v1/instances/"+instancesByType["wiki"]+"/wiki/concepts/"+wikiConceptID.String(), tokenB, nil, map[string]any{"description": "foreign overwrite"}), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/instances/"+instancesByType["wiki"]+"/sources/"+wikiSourceID.String(), tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["wiki"]+"/wiki/concepts/"+wikiConceptID.String(), tokenA, nil, nil), http.StatusOK)
	proposalID := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO wiki_gardener_proposals (id, instance_id, proposal_type, payload, status) VALUES ($1, $2, 'set_concept_state', jsonb_build_object('concept_id', $3::text, 'new_state', 'weak'), 'pending')`, proposalID, instancesByType["wiki"], wikiConceptID); err != nil {
		t.Fatalf("create synthetic wiki proposal: %v", err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instancesByType["wiki"]+"/wiki/gardener/proposals/"+proposalID.String()+"/approve", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["wiki"]+"/wiki/gardener/proposals", tokenA, nil, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instancesByType["wiki"]+"/wiki/gardener/proposals/"+proposalID.String()+"/reject", tokenA, nil, nil), http.StatusNoContent)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/instances/"+instancesByType["wiki"]+"/sources/"+wikiSourceID.String(), tokenA, nil, nil), http.StatusNoContent)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPut, "/api/v1/instances/"+instancesByType["working"]+"/working/sessions/session-private/keys/private-key", tokenA, nil, map[string]any{"value": map[string]string{"secret": "synthetic-private-working-value"}, "scope_user_id": "working-scope"}), http.StatusNoContent)
	workingKeys := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["working"]+"/working/sessions/session-private/keys", tokenA, nil, nil)
	assertStatus(t, workingKeys, http.StatusOK)
	if !strings.Contains(string(workingKeys.body), "synthetic-private-working-value") {
		t.Fatalf("working owner cannot read key: %s", workingKeys.body)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instancesByType["working"]+"/working/sessions/session-private/keys", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPut, "/api/v1/instances/"+instancesByType["working"]+"/working/sessions/session-private/keys/foreign-key", tokenB, nil, map[string]any{"value": map[string]string{"secret": "foreign"}}), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/instances/"+instancesByType["working"]+"/working/sessions/session-private/keys/private-key", tokenA, nil, nil), http.StatusNoContent)

	sourceID, chunkID := createSyntheticDocument(t, ctx, pool, userA.ID, uuid.MustParse(instanceA))
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instanceA+"/sources", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instanceA+"/sources/"+sourceID.String()+"/chunks", tokenB, nil, nil), http.StatusNotFound)
	foreignParentChunks := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instanceB+"/sources/"+sourceID.String()+"/chunks", tokenB, nil, nil)
	assertStatus(t, foreignParentChunks, http.StatusNotFound)
	if strings.Contains(string(foreignParentChunks.body), "synthetic private source excerpt") {
		t.Fatalf("foreign parent response leaked source content: %s", foreignParentChunks.body)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/instances/"+instanceA+"/chunks/"+chunkID.String(), tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/instances/"+instanceA+"/sources/"+sourceID.String(), tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances/"+instanceA+"/sources/"+sourceID.String()+"/chunks", tokenA, nil, nil), http.StatusOK)
	var chunkCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM rag_chunks WHERE id = $1 AND instance_id = $2`, chunkID, instanceA).Scan(&chunkCount); err != nil || chunkCount != 1 {
		t.Fatalf("owner's source chunk was changed by foreign requests: count=%d err=%v", chunkCount, err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/instances/"+instanceA+"/chunks/"+chunkID.String(), tokenA, nil, nil), http.StatusNoContent)
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM rag_chunks WHERE id = $1 AND instance_id = $2`, chunkID, instanceA).Scan(&chunkCount); err != nil || chunkCount != 0 {
		t.Fatalf("owner could not delete their source chunk: count=%d err=%v", chunkCount, err)
	}

	agentA := createAgent(t, httpServer, tokenA, "A private agent")
	agentB := createAgent(t, httpServer, tokenB, "B private agent")
	adminAgents = requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/admin/agents?q=isolation-a%40example.invalid", adminToken, nil, nil)
	assertStatus(t, adminAgents, http.StatusOK)
	if !strings.Contains(string(adminAgents.body), "A private agent") {
		t.Fatalf("superadmin cannot list the synthetic user's agent metadata: %s", adminAgents.body)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/agents/"+agentA, tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPatch, "/api/v1/agents/"+agentA, tokenB, nil, patch), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/agents/"+agentA, tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/agents/"+agentA+"/layers", tokenB, nil, map[string]any{"instance_id": instanceB, "role": "private"}), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/agents/"+agentA+"/layers", tokenA, nil, map[string]any{"instance_id": instanceB, "role": "foreign"}), http.StatusBadRequest)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/agents/"+agentA+"/layers", tokenA, nil, map[string]any{"instance_id": instanceA, "role": "personal"}), http.StatusNoContent)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/agents/"+agentB+"/query", tokenB, nil, map[string]any{"query": privateB}), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/agents/"+agentA+"/query", tokenB, nil, map[string]any{"query": privateA}), http.StatusNotFound)

	fileID, taskID := createSyntheticStoredFileAndTask(t, ctx, pool, userA.ID, uuid.MustParse(instanceA))
	fileKey := objectstore.BuildObjectKey(userA.ID, uuid.MustParse(instanceA), "download.txt")
	if _, err := pool.Exec(ctx, `UPDATE memory_stored_files SET object_key = $2 WHERE id = $1`, fileID, fileKey); err != nil {
		t.Fatalf("set synthetic downloadable object key: %v", err)
	}
	objectMu.Lock()
	objects[fileKey] = []byte("synthetic downloadable private document")
	objectMu.Unlock()
	wikiInstance := instancesByType["wiki"]
	instanceUploadBody := "Synthetic presigned document body"
	presignBefore := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+wikiInstance+"/ingest-file/presign", tokenA, nil, map[string]any{"filename": "upload.txt", "content_type": "text/plain", "byte_size": len(instanceUploadBody)})
	assertStatus(t, presignBefore, http.StatusOK)
	var presigned struct {
		Data struct {
			ObjectKey string            `json:"object_key"`
			UploadURL string            `json:"upload_url"`
			Headers   map[string]string `json:"headers"`
		} `json:"data"`
	}
	if err := json.Unmarshal(presignBefore.body, &presigned); err != nil || !objectstore.ObjectKeyBelongsTo(userA.ID, uuid.MustParse(wikiInstance), presigned.Data.ObjectKey) {
		t.Fatalf("invalid owner presigned upload: %s err=%v", presignBefore.body, err)
	}
	putRequest, err := http.NewRequest(http.MethodPut, httpServer.URL+presigned.Data.UploadURL, strings.NewReader(instanceUploadBody))
	if err != nil {
		t.Fatalf("create synthetic presigned PUT: %v", err)
	}
	putRequest.Header.Set("Authorization", "Bearer "+tokenA)
	for name, value := range presigned.Data.Headers {
		putRequest.Header.Set(name, value)
	}
	putResponse, err := httpServer.Client().Do(putRequest)
	if err != nil {
		t.Fatalf("perform synthetic presigned PUT: %v", err)
	}
	putResponse.Body.Close()
	if putResponse.StatusCode != http.StatusNoContent {
		t.Fatalf("synthetic presigned PUT status=%d", putResponse.StatusCode)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+wikiInstance+"/ingest-file/complete", tokenB, nil, map[string]any{"object_key": presigned.Data.ObjectKey, "filename": "upload.txt", "mime_type": "text/plain"}), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+instanceB+"/ingest-file/complete", tokenB, nil, map[string]any{"object_key": presigned.Data.ObjectKey, "filename": "upload.txt", "mime_type": "text/plain"}), http.StatusBadRequest)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+wikiInstance+"/ingest-file/complete?async=1", tokenB, nil, map[string]any{"object_key": presigned.Data.ObjectKey, "filename": "upload.txt", "mime_type": "text/plain"}), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+wikiInstance+"/ingest-file/complete?async=1", tokenA, nil, map[string]any{"object_key": "memory-uploads/" + userB.ID.String() + "/" + instanceB + "/foreign/upload.txt", "filename": "upload.txt", "mime_type": "text/plain"}), http.StatusBadRequest)
	if got := objectHeadCalls.Load(); got != 0 {
		t.Fatalf("unauthorized/invalid completion performed %d object HEAD requests", got)
	}
	completeResult := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+wikiInstance+"/ingest-file/complete", tokenA, nil, map[string]any{"object_key": presigned.Data.ObjectKey, "filename": "upload.txt", "mime_type": "text/plain"})
	assertStatus(t, completeResult, http.StatusOK)
	if got := objectHeadCalls.Load(); got != 1 {
		t.Fatalf("owner completion HEAD requests = %d, want 1", got)
	}
	asyncKey := objectstore.BuildObjectKey(userA.ID, uuid.MustParse(wikiInstance), "async.txt")
	objectMu.Lock()
	objects[asyncKey] = []byte("Synthetic async wiki document body")
	objectMu.Unlock()
	asyncComplete := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/instances/"+wikiInstance+"/ingest-file/complete?async=1", tokenA, nil, map[string]any{"object_key": asyncKey, "filename": "async.txt", "mime_type": "text/plain"})
	assertStatus(t, asyncComplete, http.StatusAccepted)
	if !memory.WaitFileIngestWorkers(10 * time.Second) {
		t.Fatal("synthetic async file ingest worker did not finish")
	}
	var asyncTaskResponse struct {
		Data struct {
			TaskID string `json:"task_id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(asyncComplete.body, &asyncTaskResponse); err != nil || asyncTaskResponse.Data.TaskID == "" {
		t.Fatalf("invalid async ingest response: %s err=%v", asyncComplete.body, err)
	}
	asyncTask := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/ingest-tasks/"+asyncTaskResponse.Data.TaskID, tokenA, nil, nil)
	assertStatus(t, asyncTask, http.StatusOK)
	if !strings.Contains(string(asyncTask.body), `"status":"completed"`) {
		t.Fatalf("owner async ingest did not complete: %s", asyncTask.body)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/"+fileID.String()+"/download-url", tokenA, nil, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/"+fileID.String()+"/download-url", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/ingest-tasks/"+taskID.String(), tokenA, nil, nil), http.StatusOK)
	filesA := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/", tokenA, nil, nil)
	assertStatus(t, filesA, http.StatusOK)
	if !strings.Contains(string(filesA.body), fileID.String()) {
		t.Fatal("file owner cannot list their own synthetic file")
	}
	if !strings.Contains(string(filesA.body), fileKey) {
		t.Fatalf("stored-file owner response omitted own object key: %s", filesA.body)
	}
	filesB := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/", tokenB, nil, nil)
	assertStatus(t, filesB, http.StatusOK)
	if strings.Contains(string(filesB.body), fileID.String()) || strings.Contains(string(filesB.body), fileKey) {
		t.Fatal("user B received user A's stored file in file listing")
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/files/"+fileID.String(), tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/files/bulk-delete", tokenB, nil, map[string]any{"ids": []string{fileID.String()}}), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/ingest-tasks/"+taskID.String(), tokenB, nil, nil), http.StatusNotFound)
	tasksB := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/ingest-tasks?active=1", tokenB, nil, nil)
	assertStatus(t, tasksB, http.StatusOK)
	if strings.Contains(string(tasksB.body), taskID.String()) {
		t.Fatal("user B received user A's ingest task")
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/files/"+fileID.String(), tokenA, nil, nil), http.StatusNoContent)

	var ownerCount, agentOwnerCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM memory_instances WHERE id = $1 AND user_id = $2`, instanceA, userA.ID).Scan(&ownerCount); err != nil || ownerCount != 1 {
		t.Fatalf("synthetic instance owner changed: count=%d err=%v", ownerCount, err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM agents WHERE id = $1 AND user_id = $2`, agentA, userA.ID).Scan(&agentOwnerCount); err != nil || agentOwnerCount != 1 {
		t.Fatalf("synthetic agent owner changed: count=%d err=%v", agentOwnerCount, err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/agents", tokenB, nil, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/agents/"+agentA+"/ingest", tokenB, nil, map[string]any{"target_memory_type": "rag", "text": "foreign agent write"}), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/agents/"+agentA+"/layers/"+instanceA, tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPatch, "/api/v1/agents/"+agentA+"/layers/"+instanceA, tokenB, nil, map[string]any{"enabled": false}), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/admin/audit-log", impersonationToken, nil, nil), http.StatusForbidden)

	// Shared Files API: organization ownership, object keys, uploader identity,
	// cross-workspace isolation, storage accounting, and post-removal access.
	organizationUploadBody := "Synthetic organization file"
	orgLibraryPresign := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/files/upload/presign", tokenB, orgAHeader, map[string]any{
		"filename": "organization-library.txt", "content_type": "text/plain", "byte_size": len(organizationUploadBody),
	})
	assertStatus(t, orgLibraryPresign, http.StatusOK)
	var orgUpload struct {
		Data struct {
			ObjectKey string            `json:"object_key"`
			UploadURL string            `json:"upload_url"`
			Headers   map[string]string `json:"headers"`
		} `json:"data"`
	}
	if err := json.Unmarshal(orgLibraryPresign.body, &orgUpload); err != nil || !objectstore.ObjectKeyBelongsToOrganization(organizationA, orgUpload.Data.ObjectKey) {
		t.Fatalf("organization upload did not receive an organization object key: %s err=%v", orgLibraryPresign.body, err)
	}
	orgPut, err := http.NewRequest(http.MethodPut, httpServer.URL+orgUpload.Data.UploadURL, strings.NewReader(organizationUploadBody))
	if err != nil {
		t.Fatalf("create organization library PUT: %v", err)
	}
	orgPut.Header.Set("Authorization", "Bearer "+tokenB)
	orgPut.Header.Set("X-Organization-ID", organizationA.String())
	for name, value := range orgUpload.Data.Headers {
		orgPut.Header.Set(name, value)
	}
	orgPutResponse, err := httpServer.Client().Do(orgPut)
	if err != nil {
		t.Fatalf("upload organization library file: %v", err)
	}
	orgPutResponse.Body.Close()
	if orgPutResponse.StatusCode != http.StatusNoContent {
		t.Fatalf("organization library PUT status=%d", orgPutResponse.StatusCode)
	}
	orgLibraryComplete := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/files/upload/complete", tokenB, orgAHeader, map[string]any{
		"object_key": orgUpload.Data.ObjectKey, "filename": "organization-library.txt", "mime_type": "text/plain",
	})
	assertStatus(t, orgLibraryComplete, http.StatusOK)
	var orgFileResponse struct {
		Data struct {
			FileID string `json:"file_id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(orgLibraryComplete.body, &orgFileResponse); err != nil || orgFileResponse.Data.FileID == "" {
		t.Fatalf("invalid organization file completion response: %s err=%v", orgLibraryComplete.body, err)
	}
	orgFileID := orgFileResponse.Data.FileID
	var personalObjectKey string
	if err := pool.QueryRow(ctx, `SELECT object_key FROM memory_stored_files WHERE id=$1`, fileID).Scan(&personalObjectKey); err != nil {
		t.Fatalf("read personal file object key: %v", err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/files/upload/complete", tokenB, orgAHeader, map[string]any{
		"object_key": personalObjectKey, "filename": "claimed-personal-file.txt", "mime_type": "text/plain",
	}), http.StatusBadRequest)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/files/upload/complete", tokenB, orgBHeader, map[string]any{
		"object_key": orgUpload.Data.ObjectKey, "filename": "claimed-other-organization-file.txt", "mime_type": "text/plain",
	}), http.StatusBadRequest)
	var storedUploader string
	var storedOwnerType string
	var storedOrganizationID uuid.UUID
	if err := pool.QueryRow(ctx, `SELECT f.uploaded_by_user_id::text, ro.owner_type, ro.owner_organization_id FROM memory_stored_files f JOIN resource_ownership ro ON ro.resource_type='stored_file' AND ro.resource_id=f.id WHERE f.id=$1`, orgFileID).Scan(&storedUploader, &storedOwnerType, &storedOrganizationID); err != nil {
		t.Fatalf("read organization file ownership: %v", err)
	}
	if storedUploader != userB.ID.String() || storedOwnerType != "organization" || storedOrganizationID != organizationA {
		t.Fatalf("stored organization file owner/uploader = %s %s/%s", storedUploader, storedOwnerType, storedOrganizationID)
	}
	ownerLibraryRepeat := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/files/upload/complete", tokenA, orgAHeader, map[string]any{
		"object_key": orgUpload.Data.ObjectKey, "filename": "organization-library-renamed.txt", "mime_type": "text/plain",
	})
	assertStatus(t, ownerLibraryRepeat, http.StatusOK)
	var repeatFileID string
	if err := json.Unmarshal(ownerLibraryRepeat.body, &orgFileResponse); err != nil {
		t.Fatalf("decode repeated organization upload completion: %v", err)
	}
	repeatFileID = orgFileResponse.Data.FileID
	if repeatFileID != orgFileID {
		t.Fatalf("repeated completion created a duplicate file: original=%s repeated=%s", orgFileID, repeatFileID)
	}
	orgFilesA := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/", tokenB, orgAHeader, nil)
	assertStatus(t, orgFilesA, http.StatusOK)
	if !strings.Contains(string(orgFilesA.body), orgFileID) || !strings.Contains(string(orgFilesA.body), userB.ID.String()) {
		t.Fatalf("organization list omitted its file or uploader attribution: %s", orgFilesA.body)
	}
	personalFilesA := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/", tokenA, nil, nil)
	assertStatus(t, personalFilesA, http.StatusOK)
	if strings.Contains(string(personalFilesA.body), orgFileID) {
		t.Fatalf("personal file list exposed organization file: %s", personalFilesA.body)
	}
	otherOrgFiles := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/", tokenB, orgBHeader, nil)
	assertStatus(t, otherOrgFiles, http.StatusOK)
	if strings.Contains(string(otherOrgFiles.body), orgFileID) {
		t.Fatalf("another organization received the file: %s", otherOrgFiles.body)
	}
	taskA, taskB, taskPersonal := uuid.New(), uuid.New(), uuid.New()
	if _, err := pool.Exec(ctx, `
		INSERT INTO memory_file_ingest_tasks (id, user_id, owner_type, owner_id, actor_user_id, instance_id, object_key, filename, mime_type, byte_size, status, stage)
		VALUES ($1, $2, 'organization', $3, $4, $5, 'memory-uploads/organizations/' || $3::text || '/task.txt', 'a-task.txt', 'text/plain', 12, 'queued', 'queued'),
		       ($6, $7, 'organization', $8, $7, $9, 'memory-uploads/organizations/' || $8::text || '/task.txt', 'b-task.txt', 'text/plain', 12, 'queued', 'queued'),
		       ($10, $11, 'user', $11, $11, $12, 'memory-uploads/' || $11::text || '/task.txt', 'personal-task.txt', 'text/plain', 12, 'queued', 'queued')`,
		taskA, userA.ID, organizationA, userB.ID, orgInstanceA,
		taskB, userB.ID, organizationB, orgInstanceB,
		taskPersonal, userA.ID, instanceA); err != nil {
		t.Fatalf("create scoped synthetic ingest tasks: %v", err)
	}
	if _, err := pool.Exec(ctx, `UPDATE organizations SET created_by=NULL WHERE id=$1`, organizationA); err != nil {
		t.Fatalf("simulate removal of organization creator after async task creation: %v", err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/instances", tokenB, orgAHeader, nil), http.StatusOK)
	orgTaskList := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/ingest-tasks?active=1", tokenB, orgAHeader, nil)
	assertStatus(t, orgTaskList, http.StatusOK)
	if !strings.Contains(string(orgTaskList.body), taskA.String()) || strings.Contains(string(orgTaskList.body), taskB.String()) || strings.Contains(string(orgTaskList.body), taskPersonal.String()) {
		t.Fatalf("organization A task list crossed workspace boundaries: %s", orgTaskList.body)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/ingest-tasks/"+taskA.String(), tokenB, orgAHeader, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/ingest-tasks/"+taskB.String(), tokenB, orgAHeader, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/ingest-tasks/"+taskPersonal.String(), tokenA, nil, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/files/ingest-tasks/"+taskPersonal.String()+"/cancel", tokenB, orgAHeader, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/files/ingest-tasks/"+taskA.String()+"/cancel", tokenB, orgAHeader, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/ingest-tasks/"+taskA.String(), tokenA, orgAHeader, nil), http.StatusOK)
	memberTask := uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO memory_file_ingest_tasks (id, user_id, owner_type, owner_id, actor_user_id, instance_id, object_key, filename, mime_type, byte_size, status, stage) VALUES ($1, $2, 'organization', $3, $2, $4, 'memory-uploads/organizations/' || $3::text || '/member-task.txt', 'member-task.txt', 'text/plain', 12, 'queued', 'queued')`, memberTask, userA.ID, organizationA, orgInstanceA); err != nil {
		t.Fatalf("create owner-authored organization task: %v", err)
	}
	memberTaskGet := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/ingest-tasks/"+memberTask.String(), tokenB, orgAHeader, nil)
	assertStatus(t, memberTaskGet, http.StatusNotFound)
	if _, err := pool.Exec(ctx, `UPDATE organizations SET created_by=$2 WHERE id=$1`, organizationA, userA.ID); err != nil {
		t.Fatalf("restore synthetic organization creator attribution: %v", err)
	}
	attachPrivateFile := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/files/"+fileID.String()+"/attach", tokenB, orgAHeader, map[string]any{"instance_id": instanceA})
	assertStatus(t, attachPrivateFile, http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/"+orgFileID+"/download-url", tokenB, orgAHeader, nil), http.StatusOK)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/"+orgFileID+"/download-url", tokenB, nil, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/files/"+orgFileID, tokenB, orgAHeader, nil), http.StatusForbidden)
	orgFileOverview := requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/overview", tokenB, orgAHeader, nil)
	assertStatus(t, orgFileOverview, http.StatusOK)
	var orgFileUsage struct {
		Data struct {
			TotalFiles int    `json:"total_files"`
			TotalBytes int64  `json:"total_bytes"`
			Workspace  string `json:"workspace_type"`
		} `json:"data"`
	}
	if err := json.Unmarshal(orgFileOverview.body, &orgFileUsage); err != nil || orgFileUsage.Data.TotalFiles != 1 || orgFileUsage.Data.TotalBytes != 28 || orgFileUsage.Data.Workspace != "organization" {
		t.Fatalf("organization Files usage = %+v err=%v", orgFileUsage.Data, err)
	}
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodPost, "/api/v1/files/"+orgFileID+"/attach", tokenB, orgAHeader, map[string]any{"instance_id": orgInstanceA}), http.StatusForbidden)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodDelete, "/api/v1/organizations/"+organizationA.String()+"/members/"+userB.ID.String(), tokenA, nil, nil), http.StatusNoContent)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/"+orgFileID+"/download-url", tokenB, orgAHeader, nil), http.StatusNotFound)
	assertStatus(t, requestAPI(t, httpServer.Client(), httpServer.URL, http.MethodGet, "/api/v1/files/"+orgFileID+"/download-url", tokenA, orgAHeader, nil), http.StatusOK)
	if _, err := pool.Exec(ctx, `DELETE FROM memory_stored_files WHERE id=$1`, orgFileID); err != nil {
		t.Fatalf("clean organization file fixture: %v", err)
	}
}

func validateDisposableDatabaseURL(raw string) error {
	u, err := url.Parse(raw)
	if err != nil {
		return fmt.Errorf("refusing unsafe database URL: %w", err)
	}
	if u.Scheme != "postgres" && u.Scheme != "postgresql" {
		return fmt.Errorf("refusing non-PostgreSQL database URL")
	}
	if u.User == nil || u.User.Username() != isolationDatabaseUser {
		return fmt.Errorf("refusing database user other than %q", isolationDatabaseUser)
	}
	if u.Path != "/"+isolationDatabaseName {
		return fmt.Errorf("refusing database other than %q", isolationDatabaseName)
	}
	if u.Hostname() == "" || netParseIPLoopback(u.Hostname()) != nil {
		return fmt.Errorf("refusing database host that is not an IPv4/IPv6 loopback address")
	}
	return nil
}

func netParseIPLoopback(host string) error {
	ip := net.ParseIP(host)
	if ip == nil || !ip.IsLoopback() {
		return fmt.Errorf("not loopback")
	}
	return nil
}

func assertEmptyDisposableDatabase(t *testing.T, ctx context.Context, db *sql.DB) {
	t.Helper()
	var name string
	var existing bool
	if err := db.QueryRowContext(ctx, `SELECT current_database(), to_regclass('public.goose_db_version') IS NOT NULL`).Scan(&name, &existing); err != nil {
		t.Fatalf("check disposable database identity: %v", err)
	}
	if name != isolationDatabaseName || existing {
		t.Fatalf("database is not a fresh disposable database (name=%q has_migration_history=%t)", name, existing)
	}
	var tableCount int
	if err := db.QueryRowContext(ctx, `SELECT count(*) FROM pg_catalog.pg_tables WHERE schemaname = 'public'`).Scan(&tableCount); err != nil {
		t.Fatalf("check database emptiness: %v", err)
	}
	if tableCount != 0 {
		t.Fatalf("refusing non-empty disposable database: found %d public tables", tableCount)
	}
}

func createSyntheticUser(t *testing.T, ctx context.Context, users *repository.UserRepo, bill *billing.Service, email, passwordHash string) *models.User {
	t.Helper()
	u, err := users.Create(ctx, email, passwordHash, "user")
	if err != nil {
		t.Fatalf("create synthetic user %s: %v", email, err)
	}
	if err := bill.EnsureWelcomeSubscription(ctx, u.ID); err != nil {
		t.Fatalf("create synthetic subscription: %v", err)
	}
	return u
}

func signSyntheticToken(t *testing.T, userID uuid.UUID, email string) string {
	t.Helper()
	token, err := auth.SignJWT([]byte(testJWTSecret), userID, email, "user", time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	return token
}

func signSyntheticImpersonationToken(t *testing.T, userID uuid.UUID, email string, impersonatorID uuid.UUID) string {
	t.Helper()
	token, err := auth.SignImpersonationJWT([]byte(testJWTSecret), userID, email, "user", &impersonatorID, time.Hour)
	if err != nil {
		t.Fatal(err)
	}
	return token
}

type apiResponse struct {
	status int
	body   []byte
}

func requestAPI(t *testing.T, client *http.Client, baseURL, method, path, token string, headers map[string]string, body any) apiResponse {
	t.Helper()
	var raw io.Reader
	if body != nil {
		encoded, err := json.Marshal(body)
		if err != nil {
			t.Fatal(err)
		}
		raw = bytes.NewReader(encoded)
	}
	req, err := http.NewRequest(method, baseURL+path, raw)
	if err != nil {
		t.Fatal(err)
	}
	if token != "" {
		req.Header.Set("Authorization", "Bearer "+token)
	}
	if body != nil {
		req.Header.Set("Content-Type", "application/json")
	}
	for name, value := range headers {
		req.Header.Set(name, value)
	}
	resp, err := client.Do(req)
	if err != nil {
		t.Fatalf("%s %s: %v", method, path, err)
	}
	defer resp.Body.Close()
	responseBody, err := io.ReadAll(resp.Body)
	if err != nil {
		t.Fatalf("read %s %s: %v", method, path, err)
	}
	return apiResponse{status: resp.StatusCode, body: responseBody}
}

func assertStatus(t *testing.T, response apiResponse, want int) {
	t.Helper()
	if response.status != want {
		t.Fatalf("HTTP status = %d, want %d; response: %s", response.status, want, response.body)
	}
}

func createInstance(t *testing.T, srv *httptest.Server, token, name, spoofedUserID string) string {
	return createInstanceOfType(t, srv, token, name, "rag", spoofedUserID)
}

func createInstanceOfType(t *testing.T, srv *httptest.Server, token, name, memoryType string, spoofedUserID ...string) string {
	t.Helper()
	spoofedID := ""
	if len(spoofedUserID) > 0 {
		spoofedID = spoofedUserID[0]
	}
	response := requestAPI(t, srv.Client(), srv.URL, http.MethodPost, "/api/v1/instances", token, nil, map[string]any{
		"name": name, "memory_type": memoryType, "user_id": spoofedID,
	})
	assertStatus(t, response, http.StatusCreated)
	return decodeCreatedInstanceID(t, response)
}

func decodeCreatedInstanceID(t *testing.T, response apiResponse) string {
	t.Helper()
	var parsed struct {
		Data struct {
			ID string `json:"id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.body, &parsed); err != nil || parsed.Data.ID == "" {
		t.Fatalf("invalid create-instance response %s: %v", response.body, err)
	}
	return parsed.Data.ID
}

func assertInstanceList(t *testing.T, srv *httptest.Server, token, ownID, foreignID string) {
	t.Helper()
	response := requestAPI(t, srv.Client(), srv.URL, http.MethodGet, "/api/v1/instances", token, nil, nil)
	assertStatus(t, response, http.StatusOK)
	var parsed struct {
		Data struct {
			Instances []struct {
				ID string `json:"id"`
			} `json:"instances"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.body, &parsed); err != nil {
		t.Fatalf("decode instance list: %v", err)
	}
	foundOwn := false
	for _, instance := range parsed.Data.Instances {
		if instance.ID == ownID {
			foundOwn = true
		}
	}
	if !foundOwn {
		t.Fatalf("user instance list = %+v, does not include own instance %s", parsed.Data.Instances, ownID)
	}
	if strings.Contains(string(response.body), foreignID) {
		t.Fatalf("user instance list includes foreign instance %s", foreignID)
	}
}

func assertInstanceName(t *testing.T, srv *httptest.Server, token, instanceID, want string) {
	t.Helper()
	response := requestAPI(t, srv.Client(), srv.URL, http.MethodGet, "/api/v1/instances/"+instanceID, token, nil, nil)
	assertStatus(t, response, http.StatusOK)
	var parsed struct {
		Data struct {
			Instance struct {
				Name string `json:"name"`
			} `json:"instance"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.body, &parsed); err != nil || parsed.Data.Instance.Name != want {
		t.Fatalf("instance name = %q, want %q (decode error %v)", parsed.Data.Instance.Name, want, err)
	}
}

func assertQueryContains(t *testing.T, srv *httptest.Server, token, instanceID, want string) {
	t.Helper()
	response := requestAPI(t, srv.Client(), srv.URL, http.MethodPost, "/api/v1/instances/"+instanceID+"/query", token, nil, map[string]any{"query": want, "synthesize": false})
	assertStatus(t, response, http.StatusOK)
	if !strings.Contains(string(response.body), want) {
		t.Fatalf("owner query did not retrieve their synthetic memory: %s", response.body)
	}
}

func createSyntheticDocument(t *testing.T, ctx context.Context, pool *pgxpool.Pool, userID, instanceID uuid.UUID) (uuid.UUID, uuid.UUID) {
	t.Helper()
	sourceID, chunkID := uuid.New(), uuid.New()
	if _, err := pool.Exec(ctx, `INSERT INTO rag_sources (id, instance_id, filename, byte_size, mime_type, tokens_total, chunk_count) VALUES ($1, $2, $3, 10, 'text/plain', 1, 1)`, sourceID, instanceID, "synthetic-private.txt"); err != nil {
		t.Fatalf("create synthetic document source: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO rag_chunks (id, instance_id, source_id, source_label, content, token_estimate) VALUES ($1, $2, $3, $4, $5, 1)`, chunkID, instanceID, sourceID, "synthetic-private.txt", "synthetic private source excerpt for "+userID.String()); err != nil {
		t.Fatalf("create synthetic document chunk: %v", err)
	}
	return sourceID, chunkID
}

func createAgent(t *testing.T, srv *httptest.Server, token, name string) string {
	t.Helper()
	response := requestAPI(t, srv.Client(), srv.URL, http.MethodPost, "/api/v1/agents", token, nil, map[string]any{"name": name})
	assertStatus(t, response, http.StatusCreated)
	var parsed struct {
		Data struct {
			ID string `json:"agent_id"`
		} `json:"data"`
	}
	if err := json.Unmarshal(response.body, &parsed); err != nil || parsed.Data.ID == "" {
		t.Fatalf("invalid create-agent response %s: %v", response.body, err)
	}
	return parsed.Data.ID
}

func createSyntheticStoredFileAndTask(t *testing.T, ctx context.Context, pool *pgxpool.Pool, userID, instanceID uuid.UUID) (uuid.UUID, uuid.UUID) {
	t.Helper()
	fileID, taskID := uuid.New(), uuid.New()
	objectKey := fmt.Sprintf("memory-uploads/%s/%s/synthetic/private.txt", userID, instanceID)
	if _, err := pool.Exec(ctx, `INSERT INTO memory_stored_files (id, user_id, uploaded_by_user_id, instance_id, object_key, filename, mime_type, byte_size) VALUES ($1, $2, $2, $3, $4, 'private.txt', 'text/plain', 12)`, fileID, userID, instanceID, objectKey); err != nil {
		t.Fatalf("create synthetic stored file: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO resource_ownership (resource_type, resource_id, owner_type, owner_user_id, service_owner_id, created_by) VALUES ('stored_file', $1, 'user', $2, $2, $2)`, fileID, userID); err != nil {
		t.Fatalf("register synthetic stored-file owner: %v", err)
	}
	if _, err := pool.Exec(ctx, `INSERT INTO memory_file_ingest_tasks (id, user_id, owner_type, owner_id, actor_user_id, instance_id, object_key, filename, mime_type, byte_size, status, stage) VALUES ($1, $2, 'user', $2, $2, $3, $4, 'private.txt', 'text/plain', 12, 'queued', 'queued')`, taskID, userID, instanceID, objectKey); err != nil {
		t.Fatalf("create synthetic ingest task: %v", err)
	}
	return fileID, taskID
}
