# Mnemoniqa — context index

Read the smallest set needed for the current task:

1. Always: `/CURRENT_TASK.md` and `/.clinerules`.
2. Requirements for one task: `node scripts/requirements.mjs context FR-001` (replace with the task's IDs). This prints only those registry entries, dimension statuses, and evidence pointers.
3. Requirement baseline: `/MNEMONIQA_FUNCTIONAL_REQUIREMENTS.md` (read only the cited section when needed). This is the agreed baseline; its P0–P3 proposals are not approved priorities.
4. Preliminary implementation evidence: `/docs/audit/mnemoniqa-platform-assessment/MNEMONIQA-FUNCTIONAL-REQUIREMENTS-ASSESSMENT.md`, plus only the cited audit sections. Static findings are leads to verify, not runtime certification.
5. High-level dependency proposal: `/docs/product/DEVELOPMENT-PLAN.md`. Suggested sequencing, not an approved product roadmap.
6. Current rules and roadmap: `/.cursor/rules/`. Treat additional product ideas there as candidates pending owner approval. Read only applicable rules; preserve all existing rules.
7. Code and interface conventions: inspect only the relevant existing backend, API, UI, organization-admin, platform-admin, security, billing, localization, test, and documentation paths for the task.

## Source of truth and status

- Baseline requirements: `MNEMONIQA_FUNCTIONAL_REQUIREMENTS.md`; registry: `docs/product/feature-registry.json`.
- The registry's `FR-NNN` IDs are permanent. Do not renumber or reuse IDs; reconcile source changes explicitly.
- Original requirement labels and audit mappings are provisional inputs, not verified implementation status. New code or UI presence alone is not evidence of working behavior.
- Per-direction `VERIFIED` requires evidence of the relevant checks. `NOT_APPLICABLE` requires a reason. All 11 directions must be resolved before a feature is complete.
- Record requirement-level findings separately: `EXISTS`, `PARTIAL`, `ABSENT`, `NEEDS_VERIFICATION`, `NEEDS_OWNER_DECISION`, `MIXED`, or `CONFLICTING_EVIDENCE`. Use `NEEDS_VERIFICATION` if evidence is only static, UI-only, indirect, or otherwise inconclusive; an audit section is not per-requirement proof.
- Cursor rules, designs, and proposed roadmap items are not additional approved requirements unless the owner confirms them.

## Local deterministic checks

- Validate the registry, requirement/source alignment, evidence paths, and current task: `node scripts/requirements.mjs check`.
- Run the script's unit tests: `node --test scripts/requirements.test.mjs`.
- Generate task context: `node scripts/requirements.mjs context <FR-ID> [FR-ID ...]`.
- Record an evidence-backed assessment batch with `node scripts/requirements.mjs record <assessment.json>`; it refuses to overwrite requirements that are already reviewed and preserves unrelated entries.
- Bootstrap the registry only if it does not exist: `node scripts/requirements.mjs init`.

Do not read the entire registry for an individual feature. Do not load the full audit or past session history unless a cited dependency requires it.