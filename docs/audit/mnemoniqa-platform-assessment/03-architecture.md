# 03 — Архитектура системы

## Контур

```text
Browser (Next.js App Router)
   │ HTTPS / JSON, bearer token
   ▼
Go HTTP process (chi, /health + /api/v1)
   ├── auth / admin / billing / agents / memory handlers
   ├── memory services ───── PostgreSQL + pgvector
   ├── optional objectstore ─ S3-compatible service
   ├── optional LLM clients ─ OpenRouter / OpenAI-compatible endpoint
   └── goroutines: file ingest + webhook polling/delivery
```

Фактический composition root — `backend/internal/server/server.go`; миграции запускаются из `backend/cmd/server/main.go`. Frontend вызывает API через `frontend/src/lib/api.ts` и `admin-api.ts`. Backend не является несколькими независимыми сервисами: в исследованной конфигурации это один Go process.

## Основные зависимости и границы

- **PostgreSQL/pgx:** транзакционные и доменные данные, jobs/delivery rows, векторные embeddings через extension `vector`.
- **S3-compatible:** object originals и presigned uploads; runtime включается настройками.
- **LLM:** HTTP-клиенты в `backend/internal/openrouter/`; OpenRouter credentials/configured defaults и BYOK clients.
- **JWT/API key:** middleware добавляет principal в request context; admin router добавляет `RequireSuperAdmin`.
- **Nginx/Docker Compose:** фронтовый proxy и container composition; deployment files сами по себе не подтверждают работающий deployment.

## Потоки данных

1. User request проходит CORS, request-id/recovery, optional structured logging; `/api/v1` route требует middleware где указано.
2. Handler парсит JSON, извлекает principal, вызывает доменный service/repository.
3. Memory ingest может обращаться к LLM/embedding provider, записывать SQL/pgvector и списывать usage.
4. File ingest может сначала положить оригинал в object store, затем создать PostgreSQL task; worker goroutine преобразует файл и пишет memory.
5. Event publisher добавляет webhook delivery rows с event payload и workspace identity; общий диспетчер опрашивает их каждые 2 секунды и делает подписанный HMAC HTTP POST. Организационные и личные подписки выбираются по workspace ownership; сохраняемая identity применяется и при фоновых повторах. Outbound client резолвит DNS при соединении, запрещает непубличные IP и не следует redirect-ам.

## Архитектурные ограничения

- Нет найденных отдельного broker, Redis, NATS, Dragonfly, graph database или независимо развёрнутого worker. Упоминания roadmap не меняют этого вывода.
- PostgreSQL является потенциальной точкой общего отказа для API, tasks и webhooks.
- Разделение доменных пакетов есть, но единый deploy/runtime увеличивает blast radius и связывает фоновые задачи с жизненным циклом API.
- Повторяемость/at-least-once семантика background side effects, lock/lease и multi-replica behavior требуют отдельного проектирования и runtime-тестов.
- Нет доказательств production TLS, secrets manager, HA, backup restore или масштабирования.

## Референсы

`backend/internal/server/server.go`, `backend/cmd/server/main.go`, `backend/internal/memory/service.go`, `backend/internal/webhooks/dispatcher.go`, `docker-compose*.yml`, `nginx/`. Подробности: [05 Backend](05-backend.md), [08 Data](08-data-and-migrations.md), [22 Deployment](22-deployment.md).