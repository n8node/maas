package server

import (
	"context"
	"log/slog"
	"net/http"
	"strings"

	"github.com/go-chi/chi/v5"
	chimw "github.com/go-chi/chi/v5/middleware"
	"github.com/jackc/pgx/v5/pgxpool"
	httpSwagger "github.com/swaggo/http-swagger/v2"

	"github.com/n8node/maas/backend/internal/agent"
	"github.com/n8node/maas/backend/internal/billing"
	"github.com/n8node/maas/backend/internal/config"
	"github.com/n8node/maas/backend/internal/email"
	"github.com/n8node/maas/backend/internal/handler"
	"github.com/n8node/maas/backend/internal/mcpconnect"
	"github.com/n8node/maas/backend/internal/memory"
	appmw "github.com/n8node/maas/backend/internal/middleware"
	"github.com/n8node/maas/backend/internal/objectstore"
	"github.com/n8node/maas/backend/internal/openrouter"
	"github.com/n8node/maas/backend/internal/organization"
	"github.com/n8node/maas/backend/internal/repository"
	"github.com/n8node/maas/backend/internal/support"
	"github.com/n8node/maas/backend/internal/usersecrets"
	whdispatch "github.com/n8node/maas/backend/internal/webhooks"
)

type Options struct {
	Logger        *slog.Logger
	HealthHandler http.Handler
	CORSOrigins   []string
	Config        *config.Config
	Pool          *pgxpool.Pool
}

func New(opts Options) http.Handler {
	r := chi.NewRouter()
	r.Use(chimw.RequestID)
	r.Use(chimw.RealIP)
	r.Use(chimw.Recoverer)
	if opts.Logger != nil {
		r.Use(appmw.SlogMiddleware(opts.Logger))
	}
	origins := opts.CORSOrigins
	if len(origins) == 0 {
		origins = []string{"*"}
	}
	r.Use(appmw.CORS(origins))

	r.Get("/health", opts.HealthHandler.ServeHTTP)
	r.Get("/api/docs/*", httpSwagger.Handler(
		httpSwagger.URL("/api/docs/doc.json"),
	))

	bill := billing.NewService(opts.Pool)
	webhookDispatcher := whdispatch.NewDispatcher(opts.Pool, opts.Logger)
	bill.SetEventPublisher(webhookDispatcher)
	userRepo := repository.NewUserRepo(opts.Pool)
	keyRepo := repository.NewAPIKeyRepo(opts.Pool)
	platformRepo := repository.NewPlatformSettingsRepo(opts.Pool)
	auditRepo := repository.NewAdminAuditRepo(opts.Pool)
	promoRepo := repository.NewPromocodeRepo(opts.Pool)
	authH := handler.NewAuth(opts.Config, userRepo, bill, platformRepo)
	objStore := objectstore.NewClient(opts.Pool, opts.Config.JWTSecret)
	adm := handler.NewAdmin(opts.Config, opts.Pool, userRepo, bill, auditRepo, promoRepo, platformRepo, objStore)
	keysH := handler.NewAPIKeys(opts.Config, keyRepo)
	billH := handler.NewBilling(bill)
	llmUserRepo := repository.NewUserLLMSettingsRepo(opts.Pool)
	platformLLMRepo := repository.NewPlatformLLMSettingsRepo(opts.Pool)
	llmProviderRepo := repository.NewLLMProviderRegistryRepo(opts.Pool)
	var llmCipher *usersecrets.Cipher
	llmSecretsDedicated := false
	if k := strings.TrimSpace(opts.Config.UserLLMSecretsKey); k != "" {
		raw, err := usersecrets.KeyFromBase64(k)
		if err != nil {
			if opts.Logger != nil {
				opts.Logger.Warn("USER_LLM_SECRETS_KEY invalid", slog.Any("err", err))
			}
		} else {
			ciph, cerr := usersecrets.NewCipher(raw)
			if cerr != nil && opts.Logger != nil {
				opts.Logger.Warn("user LLM cipher init", slog.Any("err", cerr))
			} else if ciph != nil {
				llmCipher = ciph
				llmSecretsDedicated = true
			}
		}
	}
	if llmCipher == nil {
		if js := strings.TrimSpace(opts.Config.JWTSecret); js != "" {
			raw, err := usersecrets.StorageKeyFromJWTSecret(js)
			if err != nil {
				if opts.Logger != nil {
					opts.Logger.Warn("BYOK encryption: could not derive key from JWT_SECRET", slog.Any("err", err))
				}
			} else {
				ciph, cerr := usersecrets.NewCipher(raw)
				if cerr != nil && opts.Logger != nil {
					opts.Logger.Warn("user LLM cipher init (JWT-derived)", slog.Any("err", cerr))
				} else {
					llmCipher = ciph
				}
			}
		}
	}
	userLLMH := handler.NewUserLLMSettings(llmUserRepo, llmCipher, llmSecretsDedicated)
	llmProvidersH := handler.NewLLMProviders(llmProviderRepo, llmCipher)
	llmRoutesH := handler.NewLLMRoutes(llmProviderRepo, llmCipher)
	emailProviderRepo := repository.NewEmailProviderRepo(opts.Pool)
	mailSender := email.NewDynamicSender(emailProviderRepo, llmCipher, opts.Config)
	authH.SetEmailVerification(email.NewVerificationService(opts.Pool, mailSender, opts.Config.PublicAppURL))
	emailProvidersAdm := handler.NewAdminEmailProviders(opts.Pool, mailSender, llmCipher)
	billAdm := handler.NewBillingAdmin(bill, auditRepo)
	llmPromptsAdm := handler.NewAdminLLMPrompts(opts.Pool)
	var memOpts []memory.ServiceOption
	memOpts = append(memOpts, memory.WithObjectStore(objStore))
	memOpts = append(memOpts, memory.WithUserLLMSettings(llmUserRepo, llmCipher))
	memOpts = append(memOpts, memory.WithPlatformLLMSuperadmin(platformLLMRepo))
	memOpts = append(memOpts, memory.WithLLMProviderRegistry(llmProviderRepo))
	memOpts = append(memOpts, memory.WithEventPublisher(webhookDispatcher))
	if strings.TrimSpace(opts.Config.OpenRouterAPIKey) != "" {
		memOpts = append(memOpts, memory.WithEmbedder(openrouter.NewEmbeddingClient(opts.Config)))
		memOpts = append(memOpts, memory.WithChat(openrouter.NewChatClient(opts.Config)))
		gt := strings.TrimSpace(opts.Config.OpenRouterGardenerTriageModel)
		if gt == "" {
			gt = strings.TrimSpace(opts.Config.OpenRouterChatModel)
		}
		gr := strings.TrimSpace(opts.Config.OpenRouterGardenerRefactorModel)
		if gr == "" {
			gr = gt
		}
		memOpts = append(memOpts, memory.WithGardenerModels(gt, gr))
	}
	memSvc := memory.NewService(opts.Pool, bill, memOpts...)
	platformLLMAdm := handler.NewAdminPlatformLLM(opts.Config, platformLLMRepo, llmCipher, memSvc, auditRepo)
	go func() {
		if err := memSvc.RecoverFileIngestTasks(context.Background()); err != nil {
			if opts.Logger != nil {
				opts.Logger.Error("file ingest task recovery failed", slog.Any("err", err))
			}
		}
	}()
	go webhookDispatcher.Start(context.Background())
	agentSvc := agent.NewService(opts.Pool, memSvc, bill)
	snapshotSvc := agent.NewSnapshotService(opts.Pool, agentSvc)
	snapshotsH := handler.NewSnapshots(snapshotSvc)
	mcpConnectSvc := mcpconnect.NewService(opts.Pool, opts.Config.APIKeySalt)
	mcpConnectH := handler.NewMCPConnect(mcpConnectSvc, memSvc, agentSvc)
	helpContentH := handler.NewHelpContent(opts.Pool, objStore)
	supportSvc := support.NewService(opts.Pool, platformRepo)
	supportH := handler.NewSupport(supportSvc, auditRepo, opts.Config, userRepo)
	instH := handler.NewInstances(memSvc)
	storedFilesH := handler.NewStoredFiles(memSvc)
	webhooksH := handler.NewWebhooks(opts.Pool)
	organizationsH := handler.NewOrganizations(organization.NewService(opts.Pool, organization.WithEmailSender(mailSender, opts.Config.PublicAppURL)), auditRepo)
	wikiH := handler.NewWiki(memSvc)
	ragH := handler.NewRag(memSvc)
	agentsH := handler.NewAgents(agentSvc)
	authDeps := appmw.AuthDeps{Cfg: opts.Config, Users: userRepo, Keys: keyRepo, Audit: auditRepo}
	authRoute := appmw.Authenticate(authDeps)

	r.Route("/api/v1", func(r chi.Router) {
		r.Get("/", func(w http.ResponseWriter, _ *http.Request) {
			w.Header().Set("Content-Type", "application/json")
			_, _ = w.Write([]byte(`{"data":{"message":"Mnemoniqa API"},"meta":{}}`))
		})
		r.Get("/plans", billH.ListPlans)
		r.Get("/token-packages", billH.ListTokenPackagesPublic)

		r.Post("/auth/register", authH.Register)
		r.Post("/auth/login", authH.Login)
		r.Post("/auth/email-verification/confirm", authH.ConfirmEmailVerification)
		r.With(authRoute).Get("/auth/me", authH.Me)
		r.With(authRoute).Post("/auth/email-verification/request", authH.RequestEmailVerification)
		r.With(authRoute).Get("/api-keys", keysH.List)
		r.With(authRoute).Post("/api-keys", keysH.Create)
		r.With(authRoute).Patch("/api-keys/{id}", keysH.Update)
		r.With(authRoute).Delete("/api-keys/{id}", keysH.Delete)

		r.With(authRoute).Get("/user/llm-settings", userLLMH.Get)
		r.With(authRoute).Patch("/user/llm-settings", userLLMH.Patch)
		r.With(authRoute).Post("/user/llm-settings/test", userLLMH.TestConnection)
		r.With(authRoute).Get("/user/llm-settings/models", userLLMH.ListModels)
		r.With(authRoute).Get("/llm/providers", llmProvidersH.List)
		r.With(authRoute).Post("/llm/providers", llmProvidersH.Create)
		r.With(authRoute).Get("/llm/providers/{providerId}/models", llmProvidersH.Models)
		r.With(authRoute).Post("/llm/providers/{providerId}/models", llmProvidersH.AddModel)
		r.With(authRoute).Patch("/llm/providers/{providerId}", llmProvidersH.Update)
		r.With(authRoute).Delete("/llm/providers/{providerId}", llmProvidersH.Delete)
		r.With(authRoute).Patch("/llm/models/{modelId}", llmProvidersH.SetModelEnabled)
		r.With(authRoute).Post("/llm/providers/{providerId}/check", llmProvidersH.Check)
		r.With(authRoute).Post("/llm/providers/{providerId}/check-model", llmProvidersH.CheckModel)
		r.With(authRoute).Post("/llm/providers/{providerId}/fetch-models", llmProvidersH.FetchModels)
		r.With(authRoute).Get("/llm/proxies", llmProvidersH.ListProxies)
		r.With(authRoute).Post("/llm/proxies", llmProvidersH.CreateProxy)
		r.With(authRoute).Post("/llm/proxies/{proxyId}/check", llmProvidersH.CheckProxy)
		r.With(authRoute).Patch("/llm/proxies/{proxyId}", llmProvidersH.UpdateProxy)
		r.With(authRoute).Delete("/llm/proxies/{proxyId}", llmProvidersH.DeleteProxy)
		r.With(authRoute).Get("/llm/routes", llmRoutesH.List)
		r.With(authRoute).Post("/llm/routes", llmRoutesH.Save)
		r.With(authRoute).Put("/llm/routes", llmRoutesH.Save)
		r.With(authRoute).Delete("/llm/routes/{operation}", llmRoutesH.Delete)
		r.With(authRoute).Post("/llm/routes/test", llmRoutesH.Test)

		r.With(authRoute, appmw.BillingWorkspaceScope(opts.Pool)).Get("/billing/me", billH.Me)
		r.With(authRoute, appmw.BillingWorkspaceScope(opts.Pool)).Post("/billing/subscribe", billH.Subscribe)
		r.With(authRoute, appmw.BillingWorkspaceScope(opts.Pool)).Post("/billing/cancel", billH.Cancel)
		r.With(authRoute, appmw.BillingWorkspaceScope(opts.Pool)).Post("/billing/purchase-package", billH.PurchasePackage)
		r.With(authRoute, appmw.BillingWorkspaceScope(opts.Pool)).Post("/billing/consume", billH.Consume)
		r.With(authRoute).Route("/organizations", func(r chi.Router) {
			r.Get("/", organizationsH.List)
			r.Post("/", organizationsH.Create)
			r.Post("/invitations/accept", organizationsH.AcceptInvitation)
			r.Get("/invitations/incoming", organizationsH.IncomingInvitations)
			r.Post("/invitations/decline", organizationsH.DeclineInvitation)
			r.Get("/{id}/members", organizationsH.Members)
			r.Get("/{id}/invitations", organizationsH.Invitations)
			r.Post("/{id}/invitations", organizationsH.CreateInvitation)
			r.Post("/{id}/invitations/{invitationId}/resend", organizationsH.ResendInvitation)
			r.Delete("/{id}/invitations/{invitationId}", organizationsH.RevokeInvitation)
			r.Get("/{id}/invitation-expiry", organizationsH.InvitationExpiry)
			r.Put("/{id}/invitation-expiry", organizationsH.SetInvitationExpiry)
			r.Patch("/{id}/members/{userId}", organizationsH.UpdateMemberRole)
			r.Delete("/{id}/members/{userId}", organizationsH.RemoveMember)
			r.Post("/{id}/leave", organizationsH.Leave)
			r.Get("/{id}", organizationsH.Get)
			r.Patch("/{id}", organizationsH.Update)
			r.Post("/{id}/archive", organizationsH.Archive)
		})

		r.With(authRoute).Get("/platform/graph-extract-system-prompt", instH.GraphPlatformExtractPrompt)

		r.With(authRoute, appmw.AgentWorkspaceScope(opts.Pool)).Route("/agents", func(r chi.Router) {
			r.Get("/", agentsH.List)
			r.Post("/", agentsH.Create)
			r.Get("/{id}", agentsH.Get)
			r.Patch("/{id}", agentsH.Patch)
			r.Delete("/{id}", agentsH.Delete)
			r.Post("/{id}/layers", agentsH.AddLayer)
			r.Patch("/{id}/layers/{instanceId}", agentsH.PatchLayer)
			r.Delete("/{id}/layers/{instanceId}", agentsH.RemoveLayer)
			r.Post("/{id}/query", agentsH.Query)
			r.Post("/{id}/context", agentsH.Context)
			r.Get("/{id}/health", agentsH.Health)
			r.Post("/{id}/ingest", agentsH.Ingest)
			r.Get("/{id}/core-memory/users", agentsH.ListCoreMemoryUsers)
			r.Get("/{id}/core-memory", agentsH.GetCoreMemory)
			r.Patch("/{id}/core-memory", agentsH.PatchCoreMemory)
			r.Get("/{id}/core-memory/audit", agentsH.CoreMemoryAudit)
			r.Post("/{id}/core-memory/rollback", agentsH.RollbackCoreMemory)
			r.Get("/{id}/chats", agentsH.ListChats)
			r.Post("/{id}/chats", agentsH.CreateChat)
			r.Delete("/{id}/chats/{chatId}", agentsH.DeleteChat)
			r.Post("/{id}/chats/{chatId}/clear", agentsH.ClearChatMessages)
			r.Get("/{id}/chats/{chatId}/messages", agentsH.ListChatMessages)
			r.Post("/{id}/chats/{chatId}/messages", agentsH.PostChatMessage)
			r.Post("/{id}/chats/{chatId}/messages/{messageId}/save-episode", agentsH.SaveChatTurnEpisode)
			r.Get("/{id}/conversations", agentsH.ListConversations)
			r.Get("/{id}/conversations/{sessionId}", agentsH.GetConversation)
			r.Patch("/{id}/conversations/{sessionId}", agentsH.PatchConversation)
			r.Post("/{id}/conversations/turn", agentsH.PostConversationTurn)
			// Snapshots (context cache)
			r.Get("/{id}/snapshots", snapshotsH.List)
			r.Get("/{id}/snapshot", snapshotsH.Get)
			r.Post("/{id}/snapshot", snapshotsH.GetOrCreate)
		})
		// Snapshot history, rollback and freshness inherit the active agent workspace.
		r.With(authRoute, appmw.AgentWorkspaceScope(opts.Pool)).Get("/snapshots/{snapshotId}/history", snapshotsH.GetHistory)
		r.With(authRoute, appmw.AgentWorkspaceScope(opts.Pool)).Post("/snapshots/{snapshotId}/rollback", snapshotsH.Rollback)
		r.With(authRoute, appmw.AgentWorkspaceScope(opts.Pool)).Get("/snapshots/{snapshotId}/freshness", snapshotsH.CheckFreshness)

		r.With(authRoute, appmw.ResourceScope(opts.Pool)).Route("/instances", func(r chi.Router) {
			r.Get("/", instH.List)
			r.Post("/", instH.Create)
			r.Post("/{id}/ingest-file/presign", instH.IngestFilePresign)
			r.Put("/{id}/ingest-file/upload", instH.IngestFileUpload)
			r.Post("/{id}/ingest-file/complete", instH.IngestFileComplete)
			r.Post("/{id}/ingest-file", instH.IngestFile)
			r.Get("/{id}/sources/{sourceId}/chunks", instH.ListSourceChunks)
			r.Get("/{id}/sources", instH.ListSources)
			r.Post("/{id}/sources/sync", instH.SyncSources)
			r.Delete("/{id}/sources/{sourceId}", instH.DeleteSource)
			r.Delete("/{id}/chunks/{chunkId}", instH.DeleteChunk)
			r.Get("/{id}/graph/stats", instH.GraphStats)
			r.Get("/{id}/graph/entities", instH.GraphEntities)
			r.Get("/{id}/graph/relations", instH.GraphRelations)
			r.Get("/{id}/graph/repair-queue", instH.GraphRepairQueue)
			r.Post("/{id}/graph/traverse", instH.GraphTraverse)
			r.Get("/{id}/wiki/health", wikiH.Health)
			r.Get("/{id}/wiki/sources", wikiH.Sources)
			r.Get("/{id}/wiki/concepts/{conceptId}", wikiH.GetConcept)
			r.Get("/{id}/wiki/concepts", wikiH.Concepts)
			r.Get("/{id}/wiki/action-log", wikiH.ActionLog)
			r.Patch("/{id}/wiki/concepts/{conceptId}", wikiH.PatchConcept)
			r.Get("/{id}/wiki/gardener/repair", wikiH.RepairConcepts)
			r.Get("/{id}/wiki/gardener/proposals", wikiH.Proposals)
			r.Post("/{id}/wiki/gardener/triage", wikiH.Triage)
			r.Post("/{id}/wiki/gardener/proposals/{proposalId}/approve", wikiH.ApproveProposal)
			r.Post("/{id}/wiki/gardener/proposals/{proposalId}/reject", wikiH.RejectProposal)
			r.Post("/{id}/wiki/gardener/proposals/{proposalId}/dismiss", wikiH.DismissProposal)
			r.Get("/{id}/rag/stats", ragH.Stats)
			r.Get("/{id}/rag/topics", ragH.Topics)
			r.Get("/{id}/rag/reindex-required", ragH.ReindexRequired)
			r.Post("/{id}/rag/sources/{sourceId}/reindex-required", ragH.MarkReindexRequired)
			r.Get("/{id}/reflective/stats", instH.ReflectiveStats)
			r.Get("/{id}/reflective/reactions", instH.ListReflectiveReactions)
			r.Get("/{id}/reflective/patterns", instH.ListReflectivePatterns)
			r.Get("/{id}/reflective/tensions", instH.ListReflectiveTensions)
			r.Get("/{id}/reflective/action-log", instH.ListReflectiveActionLog)
			r.Get("/{id}/episodic/stats", instH.EpisodicStats)
			r.Get("/{id}/episodic/episodes", instH.ListEpisodicEpisodes)
			r.Get("/{id}/working/stats", instH.WorkingStats)
			r.Get("/{id}/working/sessions", instH.WorkingListSessions)
			r.Get("/{id}/working/sessions/{sessionId}/keys", instH.WorkingListKeys)
			r.Put("/{id}/working/sessions/{sessionId}/keys/{key}", instH.WorkingPutKey)
			r.Delete("/{id}/working/sessions/{sessionId}/keys/{key}", instH.WorkingDeleteKey)
			r.Delete("/{id}/working/sessions/{sessionId}", instH.WorkingDeleteSession)
			r.Post("/{id}/working/flush-expired", instH.WorkingFlushExpired)
			r.Get("/{id}", instH.Get)
			r.Patch("/{id}", instH.Patch)
			r.Delete("/{id}", instH.Delete)
			r.Post("/{id}/ingest", instH.Ingest)
			r.Post("/{id}/query", instH.Query)
		})

		r.With(authRoute, appmw.FileWorkspaceScope(opts.Pool)).Route("/files", func(r chi.Router) {
			r.Get("/overview", storedFilesH.Overview)
			r.Post("/upload/presign", storedFilesH.UploadPresign)
			r.Put("/upload/relay", storedFilesH.UploadRelay)
			r.Post("/upload/complete", storedFilesH.UploadComplete)
			r.Get("/ingest-tasks", storedFilesH.IngestTasksList)
			r.Get("/ingest-tasks/{taskId}", storedFilesH.IngestTaskGet)
			r.Post("/ingest-tasks/{taskId}/cancel", storedFilesH.IngestTaskCancel)
			r.Post("/ingest-tasks/{taskId}/retry", storedFilesH.IngestTaskRetry)
			r.Get("/", storedFilesH.List)
			r.Post("/bulk-delete", storedFilesH.BulkDelete)
			r.Post("/{id}/attach", storedFilesH.Attach)
			r.Get("/{id}/download-url", storedFilesH.DownloadURL)
			r.Delete("/{id}", storedFilesH.Delete)
		})

		r.With(authRoute).Route("/webhooks", func(r chi.Router) {
			r.Get("/", webhooksH.List)
			r.Post("/", webhooksH.Create)
			r.Patch("/{id}", webhooksH.Patch)
			r.Delete("/{id}", webhooksH.Delete)
			r.Post("/{id}/test", webhooksH.Test)
			r.Get("/{id}/deliveries", webhooksH.Deliveries)
		})

		r.With(authRoute).Route("/mcp-connect", func(r chi.Router) {
			r.Get("/overview", mcpConnectH.Overview)
			r.Post("/test", mcpConnectH.Test)
			r.Get("/connections", mcpConnectH.ListConnections)
			r.Post("/connections/{id}/revoke", mcpConnectH.RevokeConnection)
			r.Get("/logs", mcpConnectH.ListLogs)
		})

		r.With(authRoute).Route("/support/tickets", func(r chi.Router) {
			r.Get("/", supportH.UserListTickets)
			r.Post("/", supportH.UserCreateTicket)
			r.Get("/{ticketId}", supportH.UserGetTicket)
			r.Post("/{ticketId}/messages", supportH.UserAddMessage)
			r.Patch("/{ticketId}/status", supportH.UserPatchStatus)
		})
		r.Get("/support/tickets/stream", supportH.UserStream)
		r.Post("/support/telegram/webhook/{secret}", supportH.TelegramWebhook)
		r.With(authRoute).Get("/help/resolve", helpContentH.Resolve)
		r.Get("/help/assets/{id}", helpContentH.AssetGet)

		r.With(authRoute, appmw.RequireSuperAdmin).Get("/admin/ping", handler.AdminPing)
		r.Get("/admin/support/tickets/stream", supportH.AdminStream)

		r.Route("/admin", func(r chi.Router) {
			r.Use(authRoute, appmw.RequireSuperAdmin)
			r.Get("/email/providers", emailProvidersAdm.List)
			r.Post("/email/providers", emailProvidersAdm.Create)
			r.Patch("/email/providers/{id}", emailProvidersAdm.Update)
			r.Delete("/email/providers/{id}", emailProvidersAdm.Delete)
			r.Post("/email/providers/test-connection", emailProvidersAdm.TestConnection)
			r.Post("/email/providers/test-email", emailProvidersAdm.SendTestEmail)
			r.Post("/email/providers/{id}/test-connection", emailProvidersAdm.TestConnection)
			r.Post("/email/providers/{id}/test-email", emailProvidersAdm.SendTestEmail)
			r.Get("/storage/s3", adm.StorageS3Get)
			r.Patch("/storage/s3", adm.StorageS3Patch)
			r.Post("/storage/s3/test", adm.StorageS3Test)
			r.Get("/storage/s3/cors-hints", adm.StorageS3CorsHints)
			r.Get("/plans", billAdm.ListPlans)
			r.Post("/plans", billAdm.CreatePlan)
			r.Patch("/plans/{id}", billAdm.UpdatePlan)
			r.Delete("/plans/{id}", billAdm.DeletePlan)
			r.Get("/organizations", organizationsH.AdminList)
			r.Get("/organizations/{id}", organizationsH.AdminDetails)
			r.Patch("/organizations/{id}", organizationsH.AdminRename)
			r.Patch("/organizations/{id}/status", organizationsH.AdminSetStatus)
			r.Get("/organizations/{id}/billing", billAdm.OrganizationBilling)
			r.Put("/organizations/{id}/plan", billAdm.OrganizationSetPlan)
			r.Post("/organizations/{id}/grant-tokens", billAdm.OrganizationGrantTokens)
			r.Get("/packages", billAdm.ListPackages)
			r.Post("/packages", billAdm.CreatePackage)
			r.Patch("/packages/{id}", billAdm.UpdatePackage)
			r.Post("/payments", billAdm.RecordPayment)
			r.Get("/payments", billAdm.ListPayments)
			r.Get("/llm/graph-ingest-system-prompt", llmPromptsAdm.GetGraphIngestSystemPrompt)
			r.Patch("/llm/graph-ingest-system-prompt", llmPromptsAdm.PatchGraphIngestSystemPrompt)
			r.Get("/llm-platform", platformLLMAdm.Get)
			r.Patch("/llm-platform", platformLLMAdm.Patch)
			r.Post("/llm-platform/test", platformLLMAdm.TestConnection)
			r.Get("/llm-platform/models", platformLLMAdm.Models)
			r.Get("/llm/providers", llmProvidersH.List)
			r.Post("/llm/providers", llmProvidersH.Create)
			r.Get("/llm/providers/{providerId}/models", llmProvidersH.Models)
			r.Post("/llm/providers/{providerId}/models", llmProvidersH.AddModel)
			r.Patch("/llm/providers/{providerId}", llmProvidersH.Update)
			r.Delete("/llm/providers/{providerId}", llmProvidersH.Delete)
			r.Patch("/llm/models/{modelId}", llmProvidersH.SetModelEnabled)
			r.Post("/llm/providers/{providerId}/check", llmProvidersH.Check)
			r.Post("/llm/providers/{providerId}/check-model", llmProvidersH.CheckModel)
			r.Post("/llm/providers/{providerId}/fetch-models", llmProvidersH.FetchModels)
			r.Get("/llm/proxies", llmProvidersH.ListProxies)
			r.Post("/llm/proxies", llmProvidersH.CreateProxy)
			r.Post("/llm/proxies/{proxyId}/check", llmProvidersH.CheckProxy)
			r.Patch("/llm/proxies/{proxyId}", llmProvidersH.UpdateProxy)
			r.Delete("/llm/proxies/{proxyId}", llmProvidersH.DeleteProxy)
			r.Get("/llm/routes", llmRoutesH.List)
			r.Post("/llm/routes", llmRoutesH.Save)
			r.Put("/llm/routes", llmRoutesH.Save)
			r.Delete("/llm/routes/{operation}", llmRoutesH.Delete)
			r.Post("/llm/routes/test", llmRoutesH.Test)

			r.Get("/overview", adm.Overview)
			r.Get("/users", adm.UsersList)
			r.Get("/users/{id}", adm.UserGet)
			r.Patch("/users/{id}", adm.UserPatch)
			r.Post("/users/{id}/plan", adm.UserSetPlan)
			r.Post("/users/{id}/grant-tokens", adm.UserGrantTokens)
			r.Post("/users/{id}/password", adm.UserSetPassword)
			r.Delete("/users/{id}", adm.UserDelete)
			r.Post("/users/{id}/impersonate", adm.UserImpersonate)
			r.Get("/instances", adm.InstancesList)
			r.Patch("/instances/{id}", adm.InstancePatch)
			r.Get("/agents", adm.AgentsList)
			r.Get("/analytics/funnel", adm.AnalyticsFunnel)
			r.Get("/alerts", adm.AlertsList)
			r.Get("/platform/settings", adm.PlatformGet)
			r.Patch("/platform/settings", adm.PlatformPatch)
			r.Get("/promocodes", adm.PromocodesList)
			r.Post("/promocodes", adm.PromocodeCreate)
			r.Patch("/promocodes/{id}", adm.PromocodePatch)
			r.Get("/self-edit-log", adm.SelfEditLog)
			r.Get("/workers/status", adm.WorkersStatus)
			r.Get("/audit-log", adm.AuditList)
			r.Get("/usage/export.csv", adm.UsageExport)
			r.Get("/support/tickets", supportH.AdminListTickets)
			r.Get("/support/tickets/{ticketId}", supportH.AdminGetTicket)
			r.Post("/support/tickets/{ticketId}/messages", supportH.AdminAddMessage)
			r.Patch("/support/tickets/{ticketId}/status", supportH.AdminPatchStatus)
			r.Get("/support/telegram", supportH.AdminGetTelegram)
			r.Patch("/support/telegram", supportH.AdminPatchTelegram)
			r.Post("/support/telegram/test", supportH.AdminTestTelegram)
			r.Get("/help/articles", helpContentH.AdminListArticles)
			r.Post("/help/articles", helpContentH.AdminCreateArticle)
			r.Get("/help/articles/{id}", helpContentH.AdminGetArticle)
			r.Patch("/help/articles/{id}", helpContentH.AdminPatchArticle)
			r.Delete("/help/articles/{id}", helpContentH.AdminDeleteArticle)
			r.Get("/help/articles/{id}/assignments", helpContentH.AdminListAssignments)
			r.Post("/help/articles/{id}/assignments", helpContentH.AdminCreateAssignment)
			r.Patch("/help/assignments/{assignmentId}", helpContentH.AdminPatchAssignment)
			r.Delete("/help/assignments/{assignmentId}", helpContentH.AdminDeleteAssignment)
			r.Post("/help/resolve", helpContentH.AdminResolve)
			r.Post("/help/assets", helpContentH.AdminUploadAsset)
		})
	})

	r.Route("/mcp/{keyPrefix}/{targetID}", func(r chi.Router) {
		r.Get("/", mcpConnectH.PublicTools)
		r.Get("/tools", mcpConnectH.PublicTools)
		r.Post("/", mcpConnectH.PublicCall)
		r.Get("/sse", mcpConnectH.PublicSSE)
	})

	return r
}
