# 07 — Каталог HTTP API

Точная регистрация находится в `backend/internal/server/server.go`. Общий префикс — `/api/v1`; почти все бизнес-группы защищены `Authenticate`, admin additionally `RequireSuperAdmin`. Ниже перечислены группы, не OpenAPI-гарантия и не полный список параметров каждого handler.

| Группа | Основные методы/пути | Auth |
|---|---|---|
| Health | `GET /health` | отдельный health handler |
| API metadata/plans | `GET /api/v1/`, `/plans`, `/token-packages` | public |
| Auth | `POST /auth/register`, `/auth/login`; `GET /auth/me`; `POST /auth/email-verification/request`, `/auth/email-verification/confirm` | register/login/confirm public; me/request protected |
| API keys | `GET/POST /api-keys`, `DELETE /api-keys/{id}` | user |
| User LLM | `GET/PATCH /user/llm-settings` | user |
| Billing | `GET /billing/me`; `POST /subscribe`, `/cancel`, `/purchase-package` | user |
| Agents | CRUD `/agents`; layers; `POST /{id}/query`, `/ingest` | user |
| Instances | CRUD `/instances`; ingest/query/file; sources/chunks; graph/wiki/rag/episodic/working/reflective subpaths | user |
| Stored files and ingest tasks | `/files/overview`, `/ingest-tasks`, `/ingest-tasks/{taskId}`, `/ingest-tasks/{taskId}/cancel`, `/ingest-tasks/{taskId}/retry`, file list/download/delete/bulk-delete | authenticated user; file workspace scope and membership/role checks apply |
| Webhooks | CRUD `/webhooks`, `/{id}/test`, `/{id}/deliveries` | selected personal or organization workspace; organization management requires owner/admin |
| Admin | `/admin/*`: users, plans/packages/payments, instances/agents, analytics, prompts, flags/settings, audit, CSV, workers, S3 | superadmin |

## Контрактные особенности

- Ответы в основном используют envelope `data` и structured `error`.
- Agent query accepts `query`, `top_k`, `user_id`, `session_id`; no API-level synthesis model fields в handler DTO.
- Agent ingest требует `target_memory_type`; auto-routing обозначено UI как planned.
- Instance memory query/ingest имеет общий endpoint, но semantics зависят от memory type.
- RAG stats/topics, Wiki/Gardener, Graph traversal, Working sessions и Episodic list имеют отдельные endpoints.
- Auth middleware допускает Bearer или `X-API-Key`, если API key salt настроен.
- Registration returns an access token and verification notice immediately; email delivery is attempted asynchronously. Resend is authenticated and rate-limited; confirmation accepts a one-time token in JSON.
- Verification link: `{PUBLIC_APP_URL}/dashboard/verify-email#token=…` (Next.js `basePath`); the browser posts the fragment token to `POST /auth/email-verification/confirm` and is redirected to `/dashboard/settings/email` after success.
- Organization invitation acceptance API and recipient listing exist. Invitation email links now include `/dashboard/organizations/accept#token=…` (covered by a backend unit test); recipient listing is scoped to the authenticated account's current email. The owner confirms invitations now work and invitation emails arrive; the previously reported 404 and missing recipient details have been resolved. The specific acceptance path was not separately described. Invitees must use an account matching the invited email; the UI explains this when no invitation matches and exposes list-load errors with retry.

## Пробелы

Tracked OpenAPI specification и versioning policy не найдены. Нет подтверждённых contract tests. Query/report handlers и frontend DTO могут расходиться без compile-time общей схемы. Для надежного интеграционного API необходимо опубликовать OpenAPI и автоматизировать contract checks.