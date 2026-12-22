# 21 — Privacy и lifecycle данных

## Какие данные потенциально обрабатываются

Email/password hashes, API keys (hashed), memory text/chunks/episodes/concepts/graph nodes/reactions, uploaded files and object metadata, BYOK credentials (encrypted), usage/billing events, webhook payloads/responses, admin audit records. Фактическая чувствительность зависит от пользовательского контента; содержимое БД не просматривалось.

## Передача третьим сторонам

Если настроен LLM provider, ingest/query может отправлять текст/контекст к OpenRouter или пользовательскому BYOK URL. Если настроен S3-compatible storage, оригиналы отправляются туда. Webhooks передают payload выбранным получателям. Реальные endpoints, договоры, регион и retention неизвестны.

## Secrets

BYOK secret защищается `USER_LLM_SECRETS_KEY` и AES-GCM. S3 SecretAccessKey запечатывается AES-GCM с ключом, производным от JWT secret. Смена/утрата ключей требует управляемого re-encryption/restore plan. Секреты в ZIP не включены.

## Удаление

Admin hard delete пользователя каскадирует DB rows. Перед этим `PurgeUserMemoryFiles` вызывается, но его ошибка игнорируется (`_ = ...`), после чего DB user удаляется. Значит, при сбое S3 cleanup возможны orphan files. Другие deletion paths, webhook payload retention, backups и log deletion не проверены полностью.

## Политики, которые надо определить

- Consent/lawful basis и data minimization, особенно для Reflective labels.
- LLM processing disclosure, endpoint choice, region, retention и subprocessors.
- TTL/retention для webhook delivery payloads, failed tasks, logs, billing and backups.
- User self-serve export/delete workflow и asynchronous cleanup/reconciliation.
- Backup encryption, access review, rotation and restore tests.

Это техническая инвентаризация, не юридическая оценка соответствия.