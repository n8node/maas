# 19 — Identity, authentication и authorization

## Реализовано

- Email/password registration и login; password hash — bcrypt default cost.
- Email verification: one-time 256-bit token stored as SHA-256 digest, expires after 24 hours, consumed on confirmation; authenticated resend is rate-limited to one request per 60 seconds.
- SMTP delivery is configured through encrypted superadmin-managed providers, with legacy environment fallback. Registration starts verification delivery asynchronously so SMTP latency does not hold the registration response open.
- Verification link targets the dashboard base path (`/dashboard/verify-email`); successful confirmation redirects to account email settings with a success notice.
- JWT HS256, issuer `mnemoniqa`, subject user UUID, TTL на login/register 7 дней; проверяется метод, подпись, expiry через JWT library и issuer.
- Middleware для Bearer JWT и необязательного `X-API-Key`; API keys ищутся по prefix и проверяются через constant-time compare с salted hash.
- Auth middleware загружает user из БД и использует актуальные role/status, вместо доверия только к role claim.
- Admin router защищён `RequireSuperAdmin`; blocked users отклоняются.

## Замечания

- Access token хранится браузером в `localStorage` (`frontend/src/lib/token.ts`), что увеличивает последствия XSS.
- В server composition CORS origins передаются как `[]string{"*"}`; middleware допускает wildcard. Нужна production policy, соответствующая deployment.
- MFA, password reset flow и refresh/revocation mechanism в видимых auth handler paths не обнаружены. Email-verification resend имеет per-user rate limit, но общие auth rate limits и защита от credential stuffing не подтверждены. Отсутствие в изученном пути не доказывает невозможность внешней защиты.
- Владелец подтвердил production-сценарий: регистрация, получение verification email, переход по ссылке и успешное подтверждение с возвратом в кабинет. Это ручное подтверждение выбранного пользовательского сценария, не полная проверка всех состояний, браузеров или требований FR-201 (которое также включает пересогласованный по PD-21 объём).
- Password min length — 8; password policy и credential stuffing mitigation не подтверждены.
- Admin password reset принимает любой пароль длиной 8+; порядок audit/update следует проверить, также не найдено уведомления пользователя.
- Impersonation существует; полный access/audit UX и срок действия токена не оценены.
- API keys owner/status checks видны в middleware, но scopes/permissions на отдельные методы не обнаружены.

## Рекомендации

Rate limits для auth, MFA для admin, secure HttpOnly cookie/BFF или чётко документированная XSS защита, token revocation, key scopes/rotation, audit of impersonation, password reset/verification, CORS allowlist в prod и тесты authorization per resource.

## Дополнение — ручное подтверждение production happy path (2026-12-23)

Исходный статический аудит и его исходная ревизия выше сохранены как исторический срез; дополнение не меняет и не заменяет их выводы о полном объёме identity.

Владелец подтвердил текущий production сценарий: регистрация email/password, получение письма, открытие ссылки `/dashboard/verify-email`, успешное подтверждение и возврат в кабинет. SMTP test email также принят; после intermittent Yandex greeting timeouts рабочий provider был настроен на port 587 / STARTTLS. Это подтверждает только основной путь email/password и не закрывает пересогласованный объём FR-201 / PD-21 (MFA, passkeys, federation/provisioning, recovery, session management и прочее).

Новая эксплуатационная запись: `docs/product/EMAIL-VERIFICATION-OPS.md`. Доставка invitation email и acceptance link владельцем пока не проверялись.