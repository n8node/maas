# Current task

This file is the handoff for the current Cline task. Keep the task scope and remaining FR-209 work explicit.

<!-- current-task:start -->
```json
{
  "status": "COMPLETE",
  "task_id": "FR-209-ORGANIZATIONS",
  "goal": "Implement FR-209 organization creation and workspace management aligned to PD-01, PD-02, and PD-07, without inventing pricing or numeric limits.",
  "scope": [
    "Add organization records, memberships, invitations, and per-plan organization eligibility/limit settings.",
    "Add server-authorized organization creation, settings, explicit invitation acceptance, membership-scoped reads, and organization archival.",
    "Add personal/organization workspace navigation, organization administration, and superadmin organization/plan surfaces.",
    "Preserve existing personal resources and Nginx; update FR-209 status/evidence without claiming full product completion."
  ],
  "requirement_ids": ["FR-209"],
  "constraints": [
    "Do not set prices or hard-code new commercial numeric limits; existing organization eligibility remains disabled by default. A configured limit of zero means unlimited only when creation is enabled.",
    "Do not move or expose existing personal resources as organization resources; corporate resources/finance require their own scoped implementation.",
    "No production database, user data, deployment, local Docker/Compose, or virtual machine testing.",
    "Use only scoped changes, preserve IDs/data, and do not include unrelated owner files."
  ],
  "interfaces": [
    "Use existing Go/Chi/PostgreSQL/Goose and Next.js/React architecture.",
    "Protect platform administration with existing RequireSuperAdmin middleware and audit mutations.",
    "Keep Nginx unchanged."
  ],
  "acceptance_criteria": [
    "Creation verifies active plan entitlement and configured creator limit server-side in a transaction.",
    "Personal data remains separate; users can switch to any organization they belong to.",
    "Organization admin operations are membership/role checked; invitations require explicit email-matched acceptance.",
    "Superadmin can manage organization metadata/status and plan creation entitlement/limit without viewing organization content.",
    "Run available native Go and requirements checks, inspect diff, and accurately record remaining PD-02/PD-07 work."
  ],
  "checks": [
    "go test ./... and go vet ./... from backend/.",
    "node --test scripts/requirements.test.mjs and node scripts/requirements.mjs check.",
    "Check FR-209 ID/source reconciliation, git diff --check, and scoped final diff/status.",
    "Do not install frontend dependencies or run Docker/Compose/VM or production tests."
  ],
  "completed": [
    "Added additive reversible organization, membership, hashed invitation and plan-entitlement migration; no existing personal rows are migrated.",
    "Implemented plan-gated creation/limit checks, metadata settings, organization invitations with one-time SHA-256-hashed tokens and explicit matching-email acceptance, owner archive/revoke, membership/admin boundaries, and superadmin metadata/status/rename/audit.",
    "Added workspace switcher, isolated organization settings and invitation flows, member management view, superadmin organization page, and tariff entitlement/limit controls.",
    "Changed FR-209 baseline status to ДОРАБОТАТЬ and updated only its registry evidence/dimensions; FR identifiers remain stable."
  ],
  "verified": [
    "Latest backend go test ./... passed, including organization validation/token tests and existing server tests.",
    "Dashboard sidebar JSX nesting and source brace/parenthesis counts were checked after the workspace-navigation changes.",
    "Frontend node_modules is absent; TypeScript/build checks were not run and no dependencies were installed.",
    "No production service, local Docker/Compose, VM, migration execution against a database, or deployment was used."
  ],
  "unfinished": [
    "Requirement remains IN_REVIEW/PARTIAL: corporate balances/subscriptions/budgets and organization export/restore/permanent deletion/legal retention lifecycle are not implemented here; invitations currently have no automatic expiry because no duration was approved.",
    "No database-backed synthetic cross-organization acceptance/authorization test, migration execution, frontend typecheck/build, or browser E2E was available.",
    "Additional user-facing organization UI strings remain English-only, matching current UI patterns; Russian localization is not implemented."
  ],
  "issues": [
    "node scripts/requirements.mjs check reports the existing missing .cursor/rules/mnemoniqa-brand-and-i18n.mdc reference; the archived copy exists and the missing baseline documentation was not imported or broadly rewritten.",
    "A pre-existing unrelated untracked Mnemoniqa-FR209-organizations-prototype.html was excluded from this task and must not be staged."
  ],
  "next_step": "Continue corporate finance, resource ownership, and lifecycle requirements under their approved FR/PD scopes; keep FR-209 PARTIAL pending linked finance/lifecycle and database/browser/runtime verification."
}
```
<!-- current-task:end -->
