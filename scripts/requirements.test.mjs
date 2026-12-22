import test from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  DIMENSIONS,
  FINDING_STATUSES,
  createRegistry,
  isRequirementComplete,
  parseRequirements,
  renderContext,
  validateRegistry,
} from "./requirements.mjs";

const sample = [
  "# Product requirements",
  "## 1. Chat",
  "### Common",
  "- **ЕСТЬ** — Existing baseline item",
  "- **ДОРАБОТАТЬ** — Partially implemented item",
  "## 18. Proposed priorities",
  "- **ДОБАВИТЬ** — This is not a baseline requirement",
].join("\n");

function task(status = "NOT_STARTED") {
  return { status };
}

test("parses only baseline requirement bullets and preserves source locations", () => {
  const parsed = parseRequirements(sample);
  assert.equal(parsed.length, 2);
  assert.equal(parsed[0].id, "FR-001");
  assert.equal(parsed[0].sourceLine, 4);
  assert.equal(parsed[1].subsection, "Common");
  assert.equal(parsed[1].sourceLine, 5);
});

test("initial registry assigns all required directions without claiming completion", () => {
  const registry = createRegistry(sample);
  assert.equal(registry.requirements.length, 2);
  assert.equal(registry.requirements[0].assessment.status, "NOT_REVIEWED");
  assert.deepEqual(Object.keys(registry.requirements[0].implementation), DIMENSIONS);
  assert.ok(DIMENSIONS.every((dimension) => registry.requirements[0].implementation[dimension].status === "NOT_ASSESSED"));
  assert.equal(isRequirementComplete(registry.requirements[0], new Map()), false);
  assert.deepEqual(validateRegistry(registry, parseRequirements(sample), task()), []);
});

test("rejects duplicate IDs and source/registry drift", () => {
  const registry = createRegistry(sample);
  registry.requirements[1].id = registry.requirements[0].id;
  const errors = validateRegistry(registry, parseRequirements(sample), task());
  assert.ok(errors.some((error) => error.includes("Duplicate requirement ID")));
});

test("requires a reason for NOT_APPLICABLE", () => {
  const registry = createRegistry(sample);
  registry.requirements[0].implementation.database = {
    status: "NOT_APPLICABLE",
    evidence: [],
    rationale: "",
  };
  const errors = validateRegistry(registry, parseRequirements(sample), task());
  assert.ok(errors.some((error) => error.includes("NOT_APPLICABLE without a rationale")));
});

test("requires evidence and a reviewed assessment for completion", () => {
  const registry = createRegistry(sample);
  const item = registry.requirements[0];
  item.assessment.status = "REVIEWED";
  item.assessment.finding = "EXISTS";
  item.assessment.evidence = [{ kind: "RUNTIME", path: "docs/check.md", detail: "Scenario verified." }];
  for (const dimension of DIMENSIONS) {
    item.implementation[dimension] = {
      status: "VERIFIED",
      evidence: [{ kind: "TEST", path: "docs/check.md", detail: "check passed" }],
      rationale: "",
    };
  }
  assert.equal(isRequirementComplete(item, new Map([[item.id, item]])), true);
  item.implementation.api.evidence = [];
  assert.equal(isRequirementComplete(item, new Map([[item.id, item]])), false);
  const errors = validateRegistry(registry, parseRequirements(sample), task());
  assert.ok(errors.some((error) => error.includes("api status VERIFIED requires evidence")));
});

test("code-only or static-audit evidence cannot satisfy VERIFIED", () => {
  const registry = createRegistry(sample);
  registry.requirements[0].implementation.backend = {
    status: "VERIFIED",
    evidence: [{ kind: "STATIC_AUDIT", path: "docs/audit.md", detail: "Found a handler." }],
    rationale: "",
  };
  const errors = validateRegistry(registry, parseRequirements(sample), task());
  assert.ok(errors.some((error) => error.includes("TEST, RUNTIME, or MANUAL_REVIEW evidence")));
});

test("code-only dimensions cannot satisfy the completeness gate", () => {
  const registry = createRegistry(sample);
  const item = registry.requirements[0];
  item.assessment.status = "REVIEWED";
  item.assessment.finding = "EXISTS";
  item.assessment.evidence = [{ kind: "RUNTIME", path: "docs/check.md", detail: "Scenario verified." }];
  for (const dimension of DIMENSIONS) {
    item.implementation[dimension] = {
      status: "VERIFIED",
      evidence: [{ kind: "TEST", path: "docs/check.md", detail: "check passed" }],
      rationale: "",
    };
  }
  item.implementation.backend.evidence = [{ kind: "CODE", path: "backend/handler.go", detail: "Handler exists." }];
  assert.equal(isRequirementComplete(item, new Map([[item.id, item]])), false);
});

test("context output contains selected entries only", () => {
  const registry = createRegistry(sample);
  const output = renderContext(registry, { task_id: "TASK-1", goal: "Review", status: "IN_PROGRESS" }, ["FR-001"]);
  assert.match(output, /FR-001: Existing baseline item/u);
  assert.doesNotMatch(output, /FR-002|Partially implemented item/u);
  assert.match(output, /organization_admin: NOT_ASSESSED/u);
  assert.match(output, /not runtime proof/u);
});

test("source identity remains stable if requirements are reordered", () => {
  const original = createRegistry(sample);
  const reorderedSource = [
    "# Product requirements",
    "## 1. Chat",
    "### Common",
    "- **ДОРАБОТАТЬ** — Partially implemented item",
    "- **ЕСТЬ** — Existing baseline item",
  ].join("\n");
  const reordered = parseRequirements(reorderedSource);
  const originalIdsBySource = new Map(original.requirements.map((item) => [item.source_reference.source_key, item.id]));
  const remapped = reordered.map((item) => originalIdsBySource.get(item.sourceKey));
  assert.deepEqual(remapped, ["FR-002", "FR-001"]);
});

test("stable IDs survive an intentional source-title reconciliation", () => {
  const registry = createRegistry(sample);
  const reconciledSource = sample.replace("Existing baseline item", "Excluded: existing baseline item");
  const parsed = parseRequirements(reconciledSource);
  const item = registry.requirements[0];
  item.title = parsed[0].title;
  item.source_reference.source_key = parsed[0].sourceKey;
  item.source_reference.line = parsed[0].sourceLine;
  assert.equal(item.id, "FR-001");
  assert.deepEqual(validateRegistry(registry, parsed, task()), []);
});

test("rejects missing dependencies and dependency cycles", () => {
  const registry = createRegistry(sample);
  registry.requirements[0].dependencies = ["FR-999"];
  registry.requirements[1].dependencies = ["FR-001"];
  registry.requirements[0].dependencies = ["FR-002"];
  const errors = validateRegistry(registry, parseRequirements(sample), task());
  assert.ok(errors.some((error) => error.includes("Dependency cycle")));

  registry.requirements[0].dependencies = ["FR-999"];
  registry.requirements[1].dependencies = [];
  const unknownErrors = validateRegistry(registry, parseRequirements(sample), task());
  assert.ok(unknownErrors.some((error) => error.includes("unknown dependency FR-999")));
});

test("owner can record a static per-requirement finding without claiming verification", () => {
  const registry = createRegistry(sample);
  const item = registry.requirements[0];
  item.assessment.status = "IN_REVIEW";
  item.assessment.finding = "ABSENT";
  item.assessment.summary = "No user chat route, conversation persistence, or dashboard chat page found in the inspected source paths.";
  item.assessment.evidence = [
    { kind: "CODE", path: "backend/internal/server/server.go", detail: "Registered API routes contain no chat/conversation route." },
    { kind: "STATIC_AUDIT", path: "docs/audit/mnemoniqa-platform-assessment/MNEMONIQA-FUNCTIONAL-REQUIREMENTS-ASSESSMENT.md", detail: "Section 3.1 reports no user chat route or persisted chat history." },
  ];
  item.assessment.open_questions = ["Runtime behavior remains unverified."];
  item.implementation.backend = {
    status: "NOT_IMPLEMENTED",
    evidence: [{ kind: "CODE", path: "backend/internal/server/server.go", detail: "No user chat handler is registered in the inspected API route group." }],
    rationale: "Static repository inspection only; absence outside this source revision is not assessed.",
  };
  assert.ok(FINDING_STATUSES.has(item.assessment.finding));
  const errors = validateRegistry(registry, parseRequirements(sample), task());
  assert.deepEqual(errors, []);
  assert.equal(isRequirementComplete(item, new Map([[item.id, item]])), false);
});

test("requires an explicit open question whenever an owner decision is required", () => {
  const registry = createRegistry(sample);
  registry.requirements[0].assessment.owner_decision_required = true;
  registry.requirements[0].assessment.open_questions = [];
  const errors = validateRegistry(registry, parseRequirements(sample), task());
  assert.ok(errors.some((error) => error.includes("owner_decision_required=true must include an open owner question")));
});

test("validates product decision traceability and explicit exclusions", () => {
  const registry = createRegistry(sample);
  registry.product_reconciliation = {
    decision_ids: ["PD-01"],
    decision_matrix: [{ id: "PD-01", title: "Organization scope", requirement_ids: ["FR-001"] }],
  };
  registry.requirements[0].product_reconciliation = {
    disposition: "EXCLUDED",
    decision_ids: ["PD-01"],
    scope_summary: "Excluded from reconciled product scope.",
    exclusion_rationale: "Approved decision excludes this user feature.",
    prior_evidence_applies_to_reconciled_scope: false,
  };
  registry.requirements[1].product_reconciliation = {
    disposition: "UNCHANGED",
    decision_ids: [],
    scope_summary: "No direct decision impact; original requirement retained.",
    prior_evidence_applies_to_reconciled_scope: true,
  };
  assert.deepEqual(validateRegistry(registry, parseRequirements(sample), task()), []);

  delete registry.requirements[0].product_reconciliation.exclusion_rationale;
  const errors = validateRegistry(registry, parseRequirements(sample), task());
  assert.ok(errors.some((error) => error.includes("excluded requirement needs an explicit exclusion_rationale")));
});

test("excluded requirements never pass the registry completeness gate", () => {
  const registry = createRegistry(sample);
  const item = registry.requirements[0];
  item.assessment.status = "REVIEWED";
  item.assessment.finding = "EXISTS";
  item.assessment.evidence = [{ kind: "RUNTIME", path: "docs/check.md", detail: "Scenario verified." }];
  item.product_reconciliation = { disposition: "EXCLUDED", decision_ids: ["PD-01"], scope_summary: "Excluded from scope.", exclusion_rationale: "Excluded by owner decision.", prior_evidence_applies_to_reconciled_scope: false };
  for (const dimension of DIMENSIONS) {
    item.implementation[dimension] = { status: "VERIFIED", evidence: [{ kind: "TEST", path: "docs/check.md", detail: "check passed" }], rationale: "" };
  }
  assert.equal(isRequirementComplete(item, new Map([[item.id, item]])), false);
});

test("rejects undeclared or unknown product decision references", () => {
  const registry = createRegistry(sample);
  registry.product_reconciliation = {
    decision_ids: ["PD-01"],
    decision_matrix: [{ id: "PD-01", title: "Organization scope", requirement_ids: ["FR-999"] }],
  };
  registry.requirements[0].product_reconciliation = {
    disposition: "MODIFIED",
    decision_ids: ["PD-02"],
    scope_summary: "Modified by linked decision.",
    prior_evidence_applies_to_reconciled_scope: true,
  };
  const errors = validateRegistry(registry, parseRequirements(sample), task());
  assert.ok(errors.some((error) => error.includes("reference declared product decisions")));
  assert.ok(errors.some((error) => error.includes("unknown requirement FR-999")));
  assert.ok(errors.some((error) => error.includes("must explicitly state that prior evidence is not proof")));
});

test("rejects incomplete active tasks", () => {
  const registry = createRegistry(sample);
  const invalidTask = {
    status: "IN_PROGRESS",
    task_id: "TASK-1",
    goal: "",
    scope: [],
    requirement_ids: ["FR-999"],
    constraints: [],
    interfaces: [],
    acceptance_criteria: [],
    checks: [],
  };
  const errors = validateRegistry(registry, parseRequirements(sample), invalidTask);
  assert.ok(errors.some((error) => error.includes("non-empty goal")));
  assert.ok(errors.some((error) => error.includes("unknown requirement FR-999")));
  assert.ok(errors.some((error) => error.includes("Active task scope must not be empty")));
});

test("init creates the registry and never overwrites an existing registry", () => {
  const root = mkdtempSync(path.join(os.tmpdir(), "mnemoniqa-requirements-"));
  try {
    mkdirSync(path.join(root, "scripts"), { recursive: true });
    mkdirSync(path.join(root, "docs", "audit", "mnemoniqa-platform-assessment"), { recursive: true });
    copyFileSync(new URL("./requirements.mjs", import.meta.url), path.join(root, "scripts", "requirements.mjs"));
    writeFileSync(path.join(root, "MNEMONIQA_FUNCTIONAL_REQUIREMENTS.md"), sample);
    writeFileSync(path.join(root, "CURRENT_TASK.md"), [
      "<!-- current-task:start -->",
      "```json",
      JSON.stringify({ status: "NOT_STARTED" }),
      "```",
      "<!-- current-task:end -->",
    ].join("\n"));
    writeFileSync(path.join(root, "docs", "audit", "mnemoniqa-platform-assessment", "MNEMONIQA-FUNCTIONAL-REQUIREMENTS-ASSESSMENT.md"), "# Audit\n");
    for (const auditFile of ["26-ux-and-maturity.md"]) {
      writeFileSync(path.join(root, "docs", "audit", "mnemoniqa-platform-assessment", auditFile), "# Audit\n");
    }

    const script = path.join(root, "scripts", "requirements.mjs");
    const first = spawnSync(process.execPath, [script, "init"], { cwd: root, encoding: "utf8" });
    assert.equal(first.status, 0, first.stderr);
    const registryPath = path.join(root, "docs", "product", "feature-registry.json");
    const original = readFileSync(registryPath, "utf8");
    const second = spawnSync(process.execPath, [script, "init"], { cwd: root, encoding: "utf8" });
    assert.equal(second.status, 1);
    assert.match(second.stderr, /never overwrites a registry/u);
    assert.equal(readFileSync(registryPath, "utf8"), original);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
});