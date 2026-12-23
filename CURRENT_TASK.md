# Current task

This file is the handoff for the current Cline task. Keep the task scope and remaining FR-209 work explicit.

<!-- current-task:start -->
```json
{
  "status": "COMPLETE",
  "task_id": "ORG-INVITATION-404-AND-INBOX-2026-12-23",
  "goal": "Fix the reported organization invitation 404, make recipient invitation listing failures actionable, and document the remaining production verification.",
  "scope": [
    "Build organization invitation links with the /dashboard Next.js base path.",
    "Scope incoming invitation lookup to the authenticated user's current database email and clarify account matching/list errors in the recipient UI.",
    "Update operational/API/roadmap notes and validate backend/frontend changes."
  ],
  "requirement_ids": [
    "FR-201",
    "FR-119"
  ],
  "constraints": [
    "Do not mark FR-201 or FR-119 complete; PD-21 and PD-04 have broader reconciled scopes than the confirmed happy path.",
    "Do not claim fresh invitation delivery, recipient visibility or acceptance is production-verified.",
    "Do not change production data, SMTP secrets, Nginx architecture or deployment configuration."
  ],
  "interfaces": [
    "Organization invitation email URL, incoming invitations service query, recipient invitations page, tests and targeted docs. No schema changes."
  ],
  "acceptance_criteria": [
    "Generated invite URL includes /dashboard exactly once for supported PUBLIC_APP_URL forms.",
    "Recipient listing uses the authenticated user ID and authoritative current email; list failures do not leave the page stuck loading.",
    "Targeted Go tests, frontend type/build checks and git diff checks pass where available.",
    "Invitation delivery, recipient visibility and explicit acceptance remain explicitly unverified pending a fresh post-deploy test."
  ],
  "checks": [
    "node scripts/requirements.mjs check",
    "node --test scripts/requirements.test.mjs",
    "Parse docs/product/feature-registry.json and confirm FR-201/FR-119 statuses.",
    "git diff --check and scoped git status/diff inspection."
  ],
  "completed": [
    "Owner reported a real 404 invitation link and that the recipient saw no invitation details.",
    "Invitation links now include /dashboard without duplicating it when PUBLIC_APP_URL already ends with the base path.",
    "Incoming invitation queries use the authenticated user ID and current database email; recipient UI explains email matching and displays retryable load errors.",
    "Updated the roadmap, API catalog and invitation operations guidance; FR-201 remains IN_REVIEW/PARTIAL and FR-119 remains open."
  ],
  "verified": [
    "go test ./internal/organization ./internal/handler passed.",
    "npm run build passed for the Next.js frontend.",
    "node --test scripts/requirements.test.mjs passed all 18 tests; CURRENT_TASK JSON parsed successfully.",
    "git diff --check passed; only task-related files are modified."
  ],
  "unfinished": [
    "After deployment send a new invitation, verify delivery and that the intended signed-in recipient sees it, then explicitly accept; older emails retain the broken link.",
    "The FR-201 assessment remains partial under PD-21; broader authentication and security cases need separate assessment.",
    "Registration email dispatch is in-process, not a durable queue; restarts can interrupt pending sends."
  ],
  "issues": [
    "none"
  ],
  "next_step": "After deployment, send a fresh invitation and verify delivery, visibility in the invited account and explicit acceptance; previously sent emails still contain the old URL. Do not close FR-119 until broader PD-04 scope is assessed."
}
```
<!-- current-task:end -->
