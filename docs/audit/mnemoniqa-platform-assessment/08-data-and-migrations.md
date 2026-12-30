# 08 — Данные и миграции

## Источник схемы

49 Goose SQL migrations; PostgreSQL — основная база, migration `00005` включает extension `vector`. Schema рассматривается по SQL-файлам, не по живой базе.

## Ключевые сущности

- Identity: `users`, `api_keys`.
- Billing: `plans`, `token_packages`, `subscriptions`, `payments`, `token_balances`, `usage_events`.
- Memory: `memory_instances`; RAG `rag_sources`/`rag_chunks` (vector(1536)); Wiki concepts/sources/proposals/action log (миграции 00006/00007); Episodic storage; Working sessions/entries; Graph entities/relations/repair queue; Reflective reactions.
- Orchestration: `agents`, `agent_layers`.
- Platform: `platform_settings`, admin audit, promo-related tables.
- Files/tasks: `memory_stored_files`, `memory_file_ingest_tasks`; migration `00062` associates usage ledger entries with an ingest task and adds a partial unique key by task and operation to prevent duplicate billing on retry/recovery.
- Webhooks: `webhooks`, `webhook_deliveries` с retry timestamps в 00025; migration 00065 stores user/organization ownership, creator and workspace identity on new and queued event payloads.
- Identity/email: migration `00048` adds `users.email_verified_at` and `user_email_verification_tokens` (unique token digest, expiry/consumed timestamps, per-user creation index); migration `00049` adds encrypted SMTP provider settings with enabled/default selection and a unique single-default index.
- Tenant boundary в большинстве memory entities — instance ID, owner join/FK; требуется SQL-level review для каждого path.

## Наблюдения

- RAG embeddings dimension фиксирована 1536; custom embedding endpoint должен отдавать совместимый вектор.
- File ingest active idempotency имеет unique partial index на `(user_id, object_key)` для queued/processing.
- Delivery schema хранит payload, response body/error, attempts и timestamps; документация/миграция сами по себе не гарантируют retention policy.
- FK и каскады применяются выборочно; оригинал в объектном хранилище — внешняя сторона DB lifecycle.
- Billing schema поддерживает ledger, но статусы pending/completed не доказывают наличие PSP.

## Не проверено

Не выполнялись миграции на пустой/старой базе, `goose status`, rollback, pgvector runtime compatibility, таблицы/индексы production и row counts. Не оценивались lock contention, query plans, vacuum, retention/partitioning и migration duration.

## Требования перед production

1. Disposable DB migration + rollback CI job и миграции между прошлой и текущей версиями.
2. Tenant isolation tests на все resource IDs, включая download/source/job/admin.
3. Retention и privacy policy для payload/logs/files/usage.
4. Проверка DB constraints, CASCADE/S3 cleanup reconciliation и restore из backup.