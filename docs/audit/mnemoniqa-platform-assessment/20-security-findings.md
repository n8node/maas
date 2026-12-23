# 20 — Статические security findings

Это source review. Никакие адреса/уязвимости не проверялись активными запросами; impact и deploy exposure зависят от конфигурации.

| ID | Severity* | Finding | Evidence | Рекомендация |
|---|---|---|---|---|
| SEC-01 | High | SSRF surface в пользовательских webhooks | `handler/webhooks.go`: `validateWebhookURL` разрешает любой HTTP(S) URL; dispatcher делает POST; явного private-IP block нет | Egress policy, IP/DNS validation, redirects off/revalidate, block metadata/private/loopback/link-local, audit |
| SEC-02 | High | SSRF/credential exfil surface в BYOK endpoint | `user_llm_settings.go` принимает произвольный HTTP(S) base URL; `llm_resolve.go` передаёт API key клиенту для вызова URL | Allowlist или guarded egress proxy, private IP/DNS rebinding defense, redirect controls, test suite |
| SEC-03 | Medium-High | DOCX decompression resource exhaustion | `memory/extract.go`: ZIP document.xml `io.ReadAll` без видимого output cap; outer upload cap 32 MiB | Ограничить decompressed bytes/ratio/entry count, sandbox/time budget, regression tests |
| SEC-04 | Medium | Permissive CORS default | `server.New` получает wildcard в `cmd/server/main.go`; middleware при empty origins тоже выбирает `*` | Explicit production origin allowlist, fail closed, deployment test |
| SEC-05 | Medium | Browser bearer token в localStorage | `frontend/src/lib/token.ts` | Предпочесть HttpOnly Secure SameSite cookie/BFF; CSP, escaping, dependency hygiene |
| SEC-06 | Medium | Неотслеживаемые/непроверенные runtime controls | Общие auth rate limits и защита от credential stuffing не подтверждены. Resend email-verification ограничен одной попыткой на пользователя за 60 секунд; это не общий login/register abuse control. | Общие rate limits, automated tests, CI; не полагаться на proxy неизвестной конфигурации |
| SEC-07 | Medium | S3 secret encryption key связан с JWT secret | `objectstore/seal.go`: AES-GCM key через `SHA256(jwtSecret + constant)`; rotation связан с JWT rotation | Отдельный key/KMS и versioned envelope; ротационный/backup plan |
| SEC-08 | Medium | Ошибки внешних систем и stack surfaces требуют review | Некоторые handlers возвращают `err.Error()` клиенту; log/payload hygiene не проверялись исчерпывающе | Централизовать safe error mapping и scrub secrets/PII |
| SEC-09 | Medium | Multi-replica job claim и tenant access не подтверждены | DB tasks/delivery polling; нет видимого lease/atomic claim в рассмотренных участках | DB claim with `SKIP LOCKED`/lease; exhaustive ownership tests |

\*Severity — предварительная оценка риска по поверхности, не CVSS и не подтверждение exploitable уязвимости.

## Позитивные controls

- bcrypt password hashing; JWT HS256 method check and issuer validation.
- API-key hash compare constant time; key stored hashed (по репозиторию/схеме).
- HTTPS sample ограничивает TLS до 1.2/1.3; backend Docker runtime работает как `nobody`.
- Email-verification tokens use random one-time values, SHA-256 digests at rest, 24-hour expiry and consumed state; registration email delivery is asynchronous. Это code-level controls и не заменяют независимую auth/security review.
- SQL в просмотренных местах преимущественно параметризован; IDs парсятся как UUID; middleware блокирует blocked accounts.

## Следующий безопасный review

Приоритизировать SEC-01–03 в isolated test harness, не используя production targets. Затем провести authz matrix/IDOR review с disposable DB, проверку multipart limits, DNS/redirect behavior и secrets rotation tabletop. Никакой активный exploit в рамках этого аудита не выполнялся.