# Email delivery and verification — verified status

**Last updated:** 2026-12-23  
**Production status:** the owner confirms that organization invitations work and invitation emails arrive. The previously reported 404 and missing invitation details have been resolved in production. The exact acceptance steps were not separately described.

## Confirmed in production by the owner

- Superadmin can create/configure an SMTP provider, run the connection test, and deliver a real test email.
- For the Yandex setup, `smtp.yandex.ru:587` with STARTTLS was selected after intermittent read timeouts on port 465. A TLS/SMTP greeting was observed from the VPS on both ports; port 587/STARTTLS subsequently delivered the verification message.
- New account registration completes without waiting on SMTP. Verification delivery is attempted asynchronously.
- The verification email is received, its link opens the application, the address is verified, and the user returns to the account with a success notice.
- The owner confirms organization invitations work and invitation emails arrive after the invitation fixes were published.

## Runtime flow

1. `POST /api/v1/auth/register` creates the user and returns a session promptly. The backend starts verification delivery in an in-process goroutine; a failure is logged as `email verification request failed` with `source=registration`.
2. The backend issues a cryptographically random one-time token, stores only its SHA-256 digest, and sets a 24-hour expiry. Resending from authenticated Email settings is rate-limited to one request per user per 60 seconds.
3. The email link targets `PUBLIC_APP_URL/dashboard/verify-email#token=…`. `/dashboard` is the Next.js base path; site root `/` is served by WordPress.
4. The frontend submits the fragment token to `POST /api/v1/auth/email-verification/confirm`. On success, a signed-in user is redirected to `/dashboard/settings/email` and sees a confirmation notice. Without an existing session, the user is asked to sign in and is then returned to account email settings.

## SMTP operations

- In Superadmin → Email settings, verify the intended provider is both **Enabled** and **Default**. Application mail resolves the saved default provider; an unsaved form/draft test is not proof that another active provider is selected.
- For Yandex, the owner-confirmed working configuration is port `587` with `STARTTLS`. Port `465` with TLS was reachable but sometimes timed out waiting for the SMTP greeting; intermittent provider/network timeouts remain possible.
- The admin test email is a separate SMTP test path. When verification delivery fails, inspect backend logs, for example:

  ```bash
  cd /opt/maas
  docker compose -f docker-compose.yml -f docker-compose.prod.yml logs --since=30m backend 2>&1 | grep -F "email verification request failed"
  ```

- Do not include SMTP credentials, verification tokens, or `.env` contents in incident reports.

## Scope and implementation notes

- The owner confirmed the invitation flow now works and emails arrive; the exact acceptance steps were not separately described, so this note does not assert which link/account path was used.
- Invitation URLs use `/dashboard/organizations/accept#token=…`, respecting the Next.js base path and avoiding the WordPress root route. A backend unit test covers `PUBLIC_APP_URL` with and without a trailing slash or an existing `/dashboard` suffix.
- The recipient invitations page requires an authenticated account whose email matches the invitation address. If the invitee does not yet have an account, they must register/sign in using that address; the page explains this when no invitation matches. A list-fetch failure is rendered with a retry action instead of leaving the page indefinitely on “Loading”.
- Background registration delivery runs in-process rather than through a durable queue; a process restart can interrupt a pending send. This is a known reliability limitation, not part of the confirmed happy-path claim.

## Related implementation and documentation

- Backend: `backend/internal/email/verification.go`, `backend/internal/email/dynamic.go`, `backend/internal/email/smtp.go`, `backend/internal/handler/auth.go`.
- Frontend: `frontend/src/app/verify-email/page.tsx`, `frontend/src/app/settings/email/page.tsx`.
- Routing: `frontend/next.config.ts` (`basePath: "/dashboard"`), `nginx/conf.d/locations.inc` (root routes to WordPress); invitation link construction is covered in `backend/internal/organization/service_test.go`.
- Migrations: `backend/migrations/00048_organization_collaboration.sql`, `backend/migrations/00049_email_providers.sql`.
- This operational confirmation does not close FR-201 or FR-119: the current requirements are reconciled to PD-21 and PD-04 respectively and contain broader scope than the scenario tested here.