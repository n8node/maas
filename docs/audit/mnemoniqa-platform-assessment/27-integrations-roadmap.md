# 27 — Интеграции и roadmap

## Подтверждённые интеграции

- PostgreSQL/pgvector — primary persistence and vector retrieval.
- OpenRouter/OpenAI-compatible chat and embedding endpoints.
- BYOK custom OpenAI-compatible endpoint.
- Опциональное S3-compatible object storage/presigned upload.
- Outbound signed webhook HTTP delivery: один общий API, dispatcher и UI для личных и организационных workspace. Организационные hooks принадлежат организации, сохраняют создателя и остаются после ухода участника; управление ограничено owner/admin. События и delivery history изолируются по workspace, workspace identity хранится для фоновых retry. URL назначения защищаются от непубличных IP/DNS-ответов, redirect-following отключён. Реализация и миграция 00065 опубликованы в `main`; production deployment и фактическое применение миграции не подтверждены.
- Docker/Compose и Nginx deployment artifacts.

## Не подтверждённые компоненты

В tracked runtime config/source не обнаружены работающие Redis, NATS, Dragonfly, MCP SDK/server, Kafka, graph DB, external payment provider. В prod compose overlay эти блоки упоминаются как optional future stack. Roadmap и `.cursor/rules/ROADMAP.md` не являются реализацией.

## Roadmap vs source

Roadmap описывает более широкую платформу: SDK/MCP, jobs infrastructure, auto-routing, richer agent synthesis/self-editing и др. В отчётах эти пункты не маркируются shipped, пока нет зарегистрированного API, backend service и data/verification path.

## Рекомендации

Вести capability registry (planned/in progress/shipped/deprecated) с owner, API contract, migration, evidence/tests и rollout. Перед интеграциями оценивать data residency, threat model, operational burden и provider failure strategy.