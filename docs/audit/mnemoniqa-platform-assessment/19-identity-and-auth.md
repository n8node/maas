# 19 — Identity, authentication и authorization

## Реализовано

- Email/password registration и login; password hash — bcrypt default cost.
- JWT HS256, issuer `mnemoniqa`, subject user UUID, TTL на login/register 7 дней; проверяется метод, подпись, expiry через JWT library и issuer.
- Middleware для Bearer JWT и необязательного `X-API-Key`; API keys ищутся по prefix и проверяются через constant-time compare с salted hash.
- Auth middleware загружает user из БД и использует актуальные role/status, вместо доверия только к role claim.
- Admin router защищён `RequireSuperAdmin`; blocked users отклоняются.

## Замечания

- Access token хранится браузером в `localStorage` (`frontend/src/lib/token.ts`), что увеличивает последствия XSS.
- В server composition CORS origins передаются как `[]string{"*"}`; middleware допускает wildcard. Нужна production policy, соответствующая deployment.
- В видимых auth handler paths не обнаружены rate limiting, MFA, email verification, password reset flow или refresh/revocation mechanism. Отсутствие в изученном пути не доказывает невозможность внешней защиты.
- Password min length — 8; password policy и credential stuffing mitigation не подтверждены.
- Admin password reset принимает любой пароль длиной 8+; порядок audit/update следует проверить, также не найдено уведомления пользователя.
- Impersonation существует; полный access/audit UX и срок действия токена не оценены.
- API keys owner/status checks видны в middleware, но scopes/permissions на отдельные методы не обнаружены.

## Рекомендации

Rate limits для auth, MFA для admin, secure HttpOnly cookie/BFF или чётко документированная XSS защита, token revocation, key scopes/rotation, audit of impersonation, password reset/verification, CORS allowlist в prod и тесты authorization per resource.