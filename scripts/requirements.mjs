#!/usr/bin/env node

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const REQUIREMENTS_PATH = "MNEMONIQA_FUNCTIONAL_REQUIREMENTS.md";
export const REGISTRY_PATH = "docs/product/feature-registry.json";
export const TASK_PATH = "CURRENT_TASK.md";

export const DIMENSIONS = [
  "database",
  "backend",
  "api",
  "user_interface",
  "organization_admin",
  "platform_superadmin",
  "security_access",
  "commercial_entitlements",
  "localization",
  "testing",
  "documentation",
];

export const DIMENSION_STATUSES = new Set([
  "NOT_ASSESSED",
  "NOT_IMPLEMENTED",
  "PARTIAL",
  "IMPLEMENTED_UNVERIFIED",
  "NEEDS_VERIFICATION",
  "VERIFIED",
  "NOT_APPLICABLE",
  "NEEDS_OWNER_DECISION",
]);

export const FINDING_STATUSES = new Set([
  "NOT_REVIEWED_INDIVIDUALLY",
  "EXISTS",
  "PARTIAL",
  "ABSENT",
  "NEEDS_VERIFICATION",
  "NEEDS_OWNER_DECISION",
  "MIXED",
  "CONFLICTING_EVIDENCE",
]);

const SOURCE_STATUS_MAP = new Map([
  ["ЕСТЬ", "EXISTS_CLAIMED"],
  ["ДОРАБОТАТЬ", "IMPROVE_CLAIMED"],
  ["ДОБАВИТЬ", "ADD_CLAIMED"],
]);
const VALID_SOURCE_STATUSES = new Set(SOURCE_STATUS_MAP.values());
const EVIDENCE_KINDS = new Set([
  "CODE",
  "TEST",
  "RUNTIME",
  "MANUAL_REVIEW",
  "STATIC_AUDIT",
  "OWNER_DECISION",
  "DOCUMENTATION",
]);
const VERIFICATION_EVIDENCE_KINDS = new Set(["TEST", "RUNTIME", "MANUAL_REVIEW"]);

const AUDIT_REFS = {
  1: ["26-ux-and-maturity.md"],
  2: ["02-product-capabilities.md"],
  3: ["17-llm-and-byok.md"],
  4: ["15-agents.md", "26-ux-and-maturity.md"],
  5: ["16-file-ingestion.md", "09-rag-memory.md"],
  6: ["03-architecture.md", "08-data-and-migrations.md"],
  7: ["26-ux-and-maturity.md"],
  8: ["25-quality-verification.md"],
  9: ["27-integrations-roadmap.md"],
  10: ["16-file-ingestion.md", "27-integrations-roadmap.md"],
  11: ["27-integrations-roadmap.md", "07-api-catalog.md"],
  12: ["23-reliability-background-work.md"],
  13: ["19-identity-and-auth.md", "20-security-findings.md"],
  14: ["24-operations-observability.md", "26-ux-and-maturity.md"],
  15: ["18-billing.md"],
  16: ["20-security-findings.md", "21-privacy-data-lifecycle.md"],
  17: ["22-deployment.md", "26-ux-and-maturity.md"],
};

const AUDIT_ROOT = "docs/audit/mnemoniqa-platform-assessment";
const REQUIREMENTS_ASSESSMENT = `${AUDIT_ROOT}/MNEMONIQA-FUNCTIONAL-REQUIREMENTS-ASSESSMENT.md`;

function sha256(text) {
  return createHash("sha256").update(text, "utf8").digest("hex");
}

function sourceKeyFor(item) {
  const identity = [
    item.category.number,
    (item.subsection ?? "").trim().toLocaleLowerCase("ru"),
    item.title.trim().replace(/\s+/gu, " ").toLocaleLowerCase("ru"),
  ];
  return sha256(JSON.stringify(identity));
}

export function parseRequirements(markdown) {
  const requirements = [];
  let category = null;
  let subsection = "";
  const lines = markdown.replace(/^\uFEFF/, "").split(/\r?\n/u);

  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const categoryMatch = line.match(/^##\s+(\d+)\.\s+(.+?)\s*$/u);
    if (categoryMatch) {
      const number = Number(categoryMatch[1]);
      category = number >= 1 && number <= 17
        ? { number, title: categoryMatch[2].trim() }
        : null;
      subsection = "";
      continue;
    }

    if (!category) continue;

    const subsectionMatch = line.match(/^###\s+(.+?)\s*$/u);
    if (subsectionMatch) {
      subsection = subsectionMatch[1].trim();
      continue;
    }

    const itemMatch = line.match(/^-\s+\*\*(ЕСТЬ|ДОРАБОТАТЬ|ДОБАВИТЬ)\*\*\s+—\s+(.+?)\s*$/u);
    if (!itemMatch) continue;

    const ordinal = requirements.length + 1;
    requirements.push({
      id: `FR-${String(ordinal).padStart(3, "0")}`,
      title: itemMatch[2].trim(),
      category: { ...category },
      ...(subsection ? { subsection } : {}),
      sourceStatus: itemMatch[1],
      sourceLine: index + 1,
      sourceKey: sourceKeyFor({ category, subsection, title: itemMatch[2] }),
    });
  }

  return requirements;
}

function createAuditReferences(categoryNumber) {
  const detailed = AUDIT_REFS[categoryNumber] ?? [];
  return [
    {
      path: REQUIREMENTS_ASSESSMENT,
      section: `3.${categoryNumber}`,
      confidence: "PRELIMINARY_STATIC",
      note: "Section-level comparison only; verify this individual requirement before relying on it.",
    },
    ...detailed.map((name) => ({
      path: `${AUDIT_ROOT}/${name}`,
      confidence: "PRELIMINARY_STATIC",
      note: "Supporting static audit; not independent runtime verification of this requirement.",
    })),
  ];
}

export function createRegistry(markdown) {
  const parsed = parseRequirements(markdown);
  return {
    schema_version: 1,
    title: "Mnemoniqa functional requirements and implementation completeness register",
    source: {
      path: REQUIREMENTS_PATH,
      sha256: sha256(markdown.replace(/^\uFEFF/, "")),
      authority: "AGREED_BASELINE",
      note: "Requirement labels are source claims, not verified implementation status. P0–P3 priorities are proposals, not approved roadmap decisions.",
    },
    assessment_policy: {
      audit_role: "PRELIMINARY_EVIDENCE_ONLY",
      complete_when: "Requirement assessment is reviewed and every applicable dimension is VERIFIED with evidence, every non-applicable dimension has a rationale, and every dependency is complete.",
      dimension_statuses: [...DIMENSION_STATUSES],
      dimensions: DIMENSIONS,
    },
    counts_at_import: {
      requirements: parsed.length,
      source_statuses: Object.fromEntries(
        [...SOURCE_STATUS_MAP.values()].map((status) => [status, 0]),
      ),
    },
    requirements: parsed.map((item) => {
      const sourceStatus = SOURCE_STATUS_MAP.get(item.sourceStatus);
      return {
        id: item.id,
        title: item.title,
        workstream: `WS-${String(item.category.number).padStart(2, "0")}`,
        source_category: item.category,
        ...(item.subsection ? { source_subsection: item.subsection } : {}),
        source_status: sourceStatus,
        source_reference: {
          path: REQUIREMENTS_PATH,
          line: item.sourceLine,
          source_key: item.sourceKey,
        },
        proposed_priority: "UNASSIGNED_OWNER_DECISION",
        assessment: {
          status: "NOT_REVIEWED",
          finding: "NOT_REVIEWED_INDIVIDUALLY",
          summary: "No per-requirement implementation verification has been performed.",
          evidence: [],
          open_questions: ["Verify this individual requirement against relevant code and, where applicable, runtime behavior; the linked audit is section-level preliminary evidence."],
          owner_decision_required: false,
          preliminary_audit_references: createAuditReferences(item.category.number),
        },
        implementation: Object.fromEntries(DIMENSIONS.map((name) => [
          name,
          { status: "NOT_ASSESSED", evidence: [], rationale: "" },
        ])),
        dependencies: [],
      };
    }),
  };
}

export function readTaskBlock(markdown) {
  const block = markdown.match(/<!-- current-task:start -->\s*```json\s*([\s\S]*?)\s*```\s*<!-- current-task:end -->/u);
  if (!block) throw new Error(`${TASK_PATH} must contain a marked JSON task block.`);
  try {
    return JSON.parse(block[1]);
  } catch (error) {
    throw new Error(`${TASK_PATH} contains invalid task JSON: ${error.message}`);
  }
}

function validateEvidenceDimension(dimension, requirementId, label, errors) {
  if (!dimension || typeof dimension !== "object" || Array.isArray(dimension)) {
    errors.push(`${requirementId}: missing implementation dimension ${label}.`);
    return;
  }
  if (!DIMENSION_STATUSES.has(dimension.status)) {
    errors.push(`${requirementId}: invalid status for ${label}: ${String(dimension.status)}.`);
    return;
  }
  if (!Array.isArray(dimension.evidence)) {
    errors.push(`${requirementId}: ${label}.evidence must be an array.`);
    return;
  }

  if (dimension.status === "NOT_APPLICABLE") {
    if (typeof dimension.rationale !== "string" || !dimension.rationale.trim()) {
      errors.push(`${requirementId}: ${label} is NOT_APPLICABLE without a rationale.`);
    }
  }
  validateEvidenceList(dimension.evidence, requirementId, label, dimension.status, errors);
}

function validateEvidenceList(evidence, requirementId, label, status, errors) {
  for (let index = 0; index < evidence.length; index += 1) {
    const record = evidence[index];
    if (!record || typeof record !== "object" || Array.isArray(record)) {
      errors.push(`${requirementId}: ${label} evidence[${index}] must be an evidence object.`);
      continue;
    }
    if (!EVIDENCE_KINDS.has(record.kind)) errors.push(`${requirementId}: ${label} evidence[${index}] has an invalid kind.`);
    if (typeof record.detail !== "string" || !record.detail.trim()) errors.push(`${requirementId}: ${label} evidence[${index}] needs a short detail.`);
    if (!["path", "command", "decision_id", "url"].some((field) => typeof record[field] === "string" && record[field].trim())) {
      errors.push(`${requirementId}: ${label} evidence[${index}] needs a path, command, decision_id, or URL reference.`);
    }
  }
  if (["VERIFIED", "PARTIAL", "IMPLEMENTED_UNVERIFIED", "NOT_IMPLEMENTED", "NEEDS_VERIFICATION", "NEEDS_OWNER_DECISION"].includes(status)
      && evidence.length === 0) {
    errors.push(`${requirementId}: ${label} status ${status} requires evidence.`);
  }
  if (status === "VERIFIED" && !evidence.some((record) => VERIFICATION_EVIDENCE_KINDS.has(record?.kind))) {
    errors.push(`${requirementId}: ${label} status VERIFIED requires TEST, RUNTIME, or MANUAL_REVIEW evidence; code/static-audit presence alone is insufficient.`);
  }
}

function validateTask(task, ids, errors) {
  if (!task || typeof task !== "object" || Array.isArray(task)) {
    errors.push("Current task must be a JSON object.");
    return;
  }
  if (!["NOT_STARTED", "IN_PROGRESS", "COMPLETE", "BLOCKED"].includes(task.status)) {
    errors.push("Current task status must be NOT_STARTED, IN_PROGRESS, COMPLETE, or BLOCKED.");
    return;
  }

  if (task.status === "NOT_STARTED") return;

  for (const field of ["task_id", "goal"]) {
    if (typeof task[field] !== "string" || !task[field].trim()) {
      errors.push(`Current task needs a non-empty ${field}.`);
    }
  }

  for (const field of ["scope", "requirement_ids", "constraints", "interfaces", "acceptance_criteria", "checks"]) {
    if (!Array.isArray(task[field])) {
      errors.push(`Current task ${field} must be an array.`);
    }
  }

  for (const id of Array.isArray(task.requirement_ids) ? task.requirement_ids : []) {
    if (!ids.has(id)) errors.push(`Current task references unknown requirement ${id}.`);
  }

  if (task.status === "IN_PROGRESS") {
    for (const field of ["scope", "constraints", "interfaces", "acceptance_criteria", "checks"]) {
      if (Array.isArray(task[field]) && task[field].length === 0) {
        errors.push(`Active task ${field} must not be empty; state "none" explicitly if not applicable.`);
      }
    }
  }

  if (task.status === "COMPLETE" || task.status === "BLOCKED") {
    for (const field of ["completed", "verified", "unfinished", "issues"]) {
      if (!Array.isArray(task[field]) || task[field].length === 0) {
        errors.push(`Finished/blocked task ${field} must record at least one entry; state "none" explicitly if empty.`);
      }
    }
    if (typeof task.next_step !== "string" || !task.next_step.trim()) {
      errors.push("Finished/blocked task needs a non-empty next_step.");
    }
  }
}

function validateDependencies(requirements, byId, errors) {
  const visiting = new Set();
  const visited = new Set();

  function visit(item) {
    if (visiting.has(item.id)) {
      errors.push(`Dependency cycle includes ${item.id}.`);
      return;
    }
    if (visited.has(item.id)) return;
    visiting.add(item.id);
    for (const id of Array.isArray(item.dependencies) ? item.dependencies : []) {
      const dependency = byId.get(id);
      if (!dependency) errors.push(`${item.id} references unknown dependency ${id}.`);
      else visit(dependency);
    }
    visiting.delete(item.id);
    visited.add(item.id);
  }

  for (const item of requirements) visit(item);
}

export function isRequirementComplete(item, byId, seen = new Set()) {
  if (seen.has(item.id)) return false;
  if (item.product_reconciliation?.disposition === "EXCLUDED") return false;
  if (item.assessment?.status !== "REVIEWED"
      || item.assessment.finding !== "EXISTS"
      || item.assessment.owner_decision_required
      || !Array.isArray(item.assessment.evidence)
      || !item.assessment.evidence.some((record) => VERIFICATION_EVIDENCE_KINDS.has(record?.kind))) return false;
  seen.add(item.id);
  for (const dimensionName of DIMENSIONS) {
    const dimension = item.implementation?.[dimensionName];
    if (dimension?.status === "NOT_APPLICABLE") {
      if (typeof dimension.rationale !== "string" || !dimension.rationale.trim()) return false;
      continue;
    }
    if (dimension?.status !== "VERIFIED"
        || !Array.isArray(dimension.evidence)
        || !dimension.evidence.some((record) => VERIFICATION_EVIDENCE_KINDS.has(record?.kind))) {
      return false;
    }
  }
  for (const id of item.dependencies ?? []) {
    const dependency = byId.get(id);
    if (!dependency || !isRequirementComplete(dependency, byId, new Set(seen))) return false;
  }
  return true;
}

export function validateRegistry(registry, parsedRequirements, task) {
  const errors = [];
  if (registry?.schema_version !== 1) errors.push("Unsupported registry schema_version (expected 1).");
  if (!Array.isArray(registry?.requirements)) {
    errors.push("Registry requirements must be an array.");
    return errors;
  }

  const ids = new Set();
  for (const item of registry.requirements) {
    if (typeof item.id !== "string" || !/^FR-\d{3,}$/u.test(item.id)) {
      errors.push(`Invalid requirement ID: ${String(item.id)}.`);
    } else if (ids.has(item.id)) {
      errors.push(`Duplicate requirement ID: ${item.id}.`);
    }
    ids.add(item.id);

    if (!item.title?.trim()) errors.push(`${item.id}: title is required.`);
    if (!VALID_SOURCE_STATUSES.has(item.source_status)) {
      errors.push(`${item.id}: invalid source_status ${String(item.source_status)}.`);
    }
    if (!item.assessment || !["NOT_REVIEWED", "IN_REVIEW", "REVIEWED", "NEEDS_OWNER_DECISION"].includes(item.assessment.status)) {
      errors.push(`${item.id}: invalid or missing assessment status.`);
    }
    if (!item.assessment || !FINDING_STATUSES.has(item.assessment.finding)) {
      errors.push(`${item.id}: invalid or missing requirement finding.`);
    }
    if ((item.assessment?.finding === "NEEDS_OWNER_DECISION" || item.assessment?.status === "NEEDS_OWNER_DECISION")
        && !item.assessment.owner_decision_required) {
      errors.push(`${item.id}: owner-decision assessment must set owner_decision_required=true.`);
    }
    if ((item.assessment?.finding === "NEEDS_OWNER_DECISION" || item.assessment?.status === "NEEDS_OWNER_DECISION")
        && (!Array.isArray(item.assessment.open_questions) || item.assessment.open_questions.length === 0)) {
      errors.push(`${item.id}: NEEDS_OWNER_DECISION finding must state an open owner question.`);
    }
    if (item.assessment?.owner_decision_required
        && (!Array.isArray(item.assessment.open_questions) || item.assessment.open_questions.length === 0)) {
      errors.push(`${item.id}: owner_decision_required=true must include an open owner question.`);
    }
    if (!item.assessment || !Array.isArray(item.assessment.evidence)) errors.push(`${item.id}: assessment evidence must be an array.`);
    else {
      validateEvidenceList(item.assessment.evidence, item.id, "assessment", item.assessment.status, errors);
      if (item.assessment.status === "REVIEWED" && item.assessment.evidence.length === 0) {
        errors.push(`${item.id}: REVIEWED assessment requires evidence.`);
      }
    }
    if (!Array.isArray(item.dependencies)) errors.push(`${item.id}: dependencies must be an array.`);

    if (registry.product_reconciliation) {
      const reconciliation = item.product_reconciliation;
      if (!reconciliation || typeof reconciliation !== "object" || Array.isArray(reconciliation)) {
        errors.push(`${item.id}: product_reconciliation metadata is required when the registry declares a reconciliation.`);
      } else {
        if (!["UNCHANGED", "MODIFIED", "EXCLUDED", "NEW"].includes(reconciliation.disposition)) {
          errors.push(`${item.id}: invalid product reconciliation disposition.`);
        }
        if (!Array.isArray(reconciliation.decision_ids)
            || reconciliation.decision_ids.some((id) => !registry.product_reconciliation.decision_ids?.includes(id))) {
          errors.push(`${item.id}: product_reconciliation.decision_ids must reference declared product decisions.`);
        }
        if (typeof reconciliation.scope_summary !== "string" || !reconciliation.scope_summary.trim()) {
          errors.push(`${item.id}: product_reconciliation.scope_summary is required.`);
        }
        if (reconciliation.disposition === "EXCLUDED"
            && (typeof reconciliation.exclusion_rationale !== "string" || !reconciliation.exclusion_rationale.trim())) {
          errors.push(`${item.id}: excluded requirement needs an explicit exclusion_rationale.`);
        }
        if (["MODIFIED", "EXCLUDED"].includes(reconciliation.disposition)
            && reconciliation.prior_evidence_applies_to_reconciled_scope !== false) {
          errors.push(`${item.id}: changed/excluded scope must explicitly state that prior evidence is not proof for the reconciled scope.`);
        }
      }
    }

    if (!item.implementation || typeof item.implementation !== "object") {
      errors.push(`${item.id}: implementation matrix is required.`);
    }
    const dimensionKeys = item.implementation && typeof item.implementation === "object"
      ? Object.keys(item.implementation).sort()
      : [];
    const expectedDimensionKeys = [...DIMENSIONS].sort();
    if (JSON.stringify(dimensionKeys) !== JSON.stringify(expectedDimensionKeys)) {
      errors.push(`${item.id}: implementation matrix must contain exactly the 11 required dimensions (missing or unexpected directions found).`);
    }
    for (const dimension of DIMENSIONS) {
      validateEvidenceDimension(item.implementation?.[dimension], item.id, dimension, errors);
    }
  }

  if (registry.product_reconciliation) {
    const reconciliation = registry.product_reconciliation;
    if (!Array.isArray(reconciliation.decision_ids) || reconciliation.decision_ids.length === 0) {
      errors.push("Registry product_reconciliation.decision_ids must be a non-empty array.");
    } else {
      const seenDecisionIds = new Set();
      for (const id of reconciliation.decision_ids) {
        if (typeof id !== "string" || !/^PD-\d{2}$/u.test(id)) errors.push(`Invalid product decision ID: ${String(id)}.`);
        else if (seenDecisionIds.has(id)) errors.push(`Duplicate product decision ID: ${id}.`);
        seenDecisionIds.add(id);
      }
    }
    if (!Array.isArray(reconciliation.decision_matrix)) {
      errors.push("Registry product_reconciliation.decision_matrix must be an array.");
    } else {
      const matrixIds = new Set();
      const matrixRequirementsByDecision = new Map();
      for (const row of reconciliation.decision_matrix) {
        if (!row || typeof row !== "object" || !reconciliation.decision_ids?.includes(row.id)) {
          errors.push(`Invalid or undeclared product decision matrix row: ${String(row?.id)}.`);
          continue;
        }
        if (matrixIds.has(row.id)) errors.push(`Duplicate product decision matrix row: ${row.id}.`);
        matrixIds.add(row.id);
        if (typeof row.title !== "string" || !row.title.trim()) errors.push(`${row.id}: product decision title is required.`);
        if (!Array.isArray(row.requirement_ids) || row.requirement_ids.length === 0) {
          errors.push(`${row.id}: product decision must map to at least one FR ID.`);
        } else {
          for (const id of row.requirement_ids) {
            if (!ids.has(id)) errors.push(`${row.id} references unknown requirement ${id}.`);
            const linked = matrixRequirementsByDecision.get(id) ?? new Set();
            linked.add(row.id);
            matrixRequirementsByDecision.set(id, linked);
          }
        }
      }
      for (const id of reconciliation.decision_ids ?? []) {
        if (!matrixIds.has(id)) errors.push(`${id}: missing product decision matrix row.`);
      }
      for (const item of registry.requirements) {
        const expected = [...(matrixRequirementsByDecision.get(item.id) ?? [])].sort();
        const actual = [...(item.product_reconciliation?.decision_ids ?? [])].sort();
        if (JSON.stringify(actual) !== JSON.stringify(expected)) {
          errors.push(`${item.id}: product_reconciliation.decision_ids do not match the decision matrix links.`);
        }
      }
    }
  }

  if (Array.isArray(parsedRequirements)) {
    if (registry.requirements.length !== parsedRequirements.length) {
      errors.push(`Registry/source requirement count differs (${registry.requirements.length} vs ${parsedRequirements.length}); reconcile explicitly without reusing IDs.`);
    }
    const storedByKey = new Map();
    for (const stored of registry.requirements) {
      const key = stored.source_reference?.source_key;
      if (!key) {
        errors.push(`${stored.id}: source_reference.source_key is required for stable source reconciliation.`);
      } else if (storedByKey.has(key)) {
        errors.push(`${stored.id}: duplicate source_key ${key}.`);
      } else {
        storedByKey.set(key, stored);
      }
    }
    const sourceKeys = new Set();
    for (const source of parsedRequirements) {
      if (sourceKeys.has(source.sourceKey)) errors.push(`Baseline source has a duplicate requirement identity: ${source.title}.`);
      sourceKeys.add(source.sourceKey);
      const stored = storedByKey.get(source.sourceKey)
        ?? registry.requirements.find((item) => item.id === source.id);
      if (!stored) {
        errors.push(`Baseline requirement is missing from the registry: ${source.title} (source line ${source.sourceLine}); allocate a new ID without renumbering existing IDs.`);
        continue;
      }
      if (stored.title !== source.title || stored.source_status !== SOURCE_STATUS_MAP.get(source.sourceStatus)
          || stored.source_reference?.path !== REQUIREMENTS_PATH || stored.source_reference?.line !== source.sourceLine
          || stored.source_category?.number !== source.category.number || stored.source_category?.title !== source.category.title
          || (stored.source_subsection ?? "") !== (source.subsection ?? "")) {
        errors.push(`${stored.id}: source metadata differs for ${source.title}; reconcile deliberately without renumbering IDs.`);
      }
    }
    const sourceIds = new Set(parsedRequirements.map((source) => source.id));
    for (const stored of registry.requirements) {
      if (!sourceIds.has(stored.id)) errors.push(`${stored.id}: registry requirement is not present in the baseline source; reconcile or archive without reusing its ID.`);
    }
  }

  validateDependencies(registry.requirements, new Map(registry.requirements.map((item) => [item.id, item])), errors);
  validateTask(task, ids, errors);
  return errors;
}

export function summarizeRegistry(registry) {
  const byId = new Map(registry.requirements.map((item) => [item.id, item]));
  const complete = registry.requirements.filter((item) => isRequirementComplete(item, byId)).length;
  const reviewCounts = Object.fromEntries(
    ["NOT_REVIEWED", "IN_REVIEW", "REVIEWED", "NEEDS_OWNER_DECISION"].map((status) => [
      status,
      registry.requirements.filter((item) => item.assessment?.status === status).length,
    ]),
  );
  return { total: registry.requirements.length, complete, reviewCounts };
}

function readRegistry(root) {
  const file = path.join(root, REGISTRY_PATH);
  if (!existsSync(file)) throw new Error(`Registry not found: ${REGISTRY_PATH}. Run "node scripts/requirements.mjs init" once.`);
  return JSON.parse(readFileSync(file, "utf8"));
}

function assertReferencedFilesExist(root, registry) {
  const references = new Set([registry.source?.path]);
  for (const item of registry.requirements ?? []) {
    references.add(item.source_reference?.path);
    for (const reference of item.assessment?.evidence ?? []) references.add(reference.path);
    for (const reference of item.assessment?.preliminary_audit_references ?? []) references.add(reference.path);
    for (const dimension of Object.values(item.implementation ?? {})) {
      for (const reference of dimension.evidence ?? []) {
        if (typeof reference === "string") continue;
        references.add(reference.path);
      }
    }
  }
  const resolvedRoot = path.resolve(root);
  for (const reference of references) {
    if (typeof reference !== "string" || !reference) continue;
    if (path.isAbsolute(reference)) throw new Error(`Referenced path must be repository-relative: ${reference}`);
    const resolved = path.resolve(root, reference);
    if (resolved !== resolvedRoot && !resolved.startsWith(`${resolvedRoot}${path.sep}`)) {
      throw new Error(`Referenced path escapes the repository: ${reference}`);
    }
    if (!existsSync(resolved)) {
      throw new Error(`Referenced file does not exist: ${reference}`);
    }
  }
}

function init(root) {
  const destination = path.join(root, REGISTRY_PATH);
  if (existsSync(destination)) throw new Error(`${REGISTRY_PATH} already exists; init never overwrites a registry.`);
  const sourcePath = path.join(root, REQUIREMENTS_PATH);
  if (!existsSync(sourcePath)) throw new Error(`Baseline requirements not found: ${REQUIREMENTS_PATH}`);
  const markdown = readFileSync(sourcePath, "utf8");
  const registry = createRegistry(markdown);

  for (const item of registry.requirements) {
    registry.counts_at_import.source_statuses[item.source_status] += 1;
  }
  if (registry.requirements.length === 0) throw new Error("No requirements were parsed; registry was not written.");

  const parsed = parseRequirements(markdown);
  const task = readTaskBlock(readFileSync(path.join(root, TASK_PATH), "utf8"));
  const errors = validateRegistry(registry, parsed, task);
  if (errors.length) throw new Error(`Refusing to write invalid registry:\n- ${errors.join("\n- ")}`);

  mkdirSync(path.dirname(destination), { recursive: true });
  writeFileSync(destination, `${JSON.stringify(registry, null, 2)}\n`, "utf8");
  console.log(`Created ${REGISTRY_PATH}: ${registry.requirements.length} requirements; all ${DIMENSIONS.length} dimensions start NOT_ASSESSED.`);
}

function check(root) {
  const registry = readRegistry(root);
  const sourcePath = path.join(root, REQUIREMENTS_PATH);
  const taskPath = path.join(root, TASK_PATH);
  if (!existsSync(sourcePath)) throw new Error(`Baseline requirements not found: ${REQUIREMENTS_PATH}`);
  if (!existsSync(taskPath)) throw new Error(`Current task file not found: ${TASK_PATH}`);
  const markdown = readFileSync(sourcePath, "utf8").replace(/^\uFEFF/, "");
  const actualHash = sha256(markdown);
  if (registry.source?.sha256 !== actualHash) {
    throw new Error("Requirements source checksum changed. Reconcile source and registry deliberately; never renumber or reuse existing IDs.");
  }

  assertReferencedFilesExist(root, registry);
  const errors = validateRegistry(registry, parseRequirements(markdown), readTaskBlock(readFileSync(taskPath, "utf8")));
  if (errors.length) throw new Error(`Registry/task validation failed:\n- ${errors.join("\n- ")}`);

  const summary = summarizeRegistry(registry);
  console.log(`Registry valid: ${summary.total} requirements; ${summary.complete} complete.`);
  console.log(`Assessment: ${Object.entries(summary.reviewCounts).map(([name, count]) => `${name}=${count}`).join(", ")}.`);
  console.log(`Dimensions: ${DIMENSIONS.join(", ")}.`);
}

function record(root, assessmentPath) {
  if (!assessmentPath) throw new Error("Usage: node scripts/requirements.mjs record <assessment.json>");
  const file = path.resolve(root, assessmentPath);
  const resolvedRoot = path.resolve(root);
  if (file !== resolvedRoot && !file.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("Assessment input path must stay inside the repository.");
  }
  if (!existsSync(file)) throw new Error(`Assessment input not found: ${assessmentPath}`);

  const registry = readRegistry(root);
  const markdown = readFileSync(path.join(root, REQUIREMENTS_PATH), "utf8").replace(/^\uFEFF/, "");
  const task = readTaskBlock(readFileSync(path.join(root, TASK_PATH), "utf8"));
  const batch = JSON.parse(readFileSync(file, "utf8"));
  if (typeof batch.task_id !== "string" || !batch.task_id.trim()) throw new Error("Assessment input needs a task_id.");
  if (!Array.isArray(batch.updates) || batch.updates.length === 0) throw new Error("Assessment input needs a non-empty updates array.");

  const proposed = structuredClone(registry);
  const byId = new Map(proposed.requirements.map((item) => [item.id, item]));
  const seen = new Set();
  for (const update of batch.updates) {
    if (seen.has(update.id)) throw new Error(`Duplicate assessment update ${update.id}.`);
    seen.add(update.id);
    const target = byId.get(update.id);
    if (!target) throw new Error(`Unknown requirement ID: ${update.id}.`);
    if (!["NOT_REVIEWED", "IN_REVIEW"].includes(target.assessment.status)) {
      throw new Error(`${update.id} is already ${target.assessment.status}; refusing to overwrite its assessment.`);
    }
    for (const [name, value] of Object.entries(batch.implementation_defaults ?? {})) {
      if (!DIMENSIONS.includes(name)) throw new Error(`Unknown default implementation dimension ${name}.`);
      target.implementation[name] = { ...target.implementation[name], ...value };
    }
    if (!update.assessment || !FINDING_STATUSES.has(update.assessment.finding)) {
      throw new Error(`${update.id} needs an explicit finding.`);
    }
    target.assessment = {
      ...target.assessment,
      ...update.assessment,
      assessment_task_id: batch.task_id,
      evidence: update.assessment.evidence ?? [],
      open_questions: update.assessment.open_questions ?? [],
    };
    for (const [name, value] of Object.entries(update.implementation ?? {})) {
      if (!DIMENSIONS.includes(name)) throw new Error(`${update.id}: unknown implementation dimension ${name}.`);
      target.implementation[name] = { ...target.implementation[name], ...value };
    }
  }

  assertReferencedFilesExist(root, proposed);
  const errors = validateRegistry(proposed, parseRequirements(markdown), task);
  if (errors.length) throw new Error(`Refusing to write assessment batch:\n- ${errors.join("\n- ")}`);

  writeFileSync(path.join(root, REGISTRY_PATH), `${JSON.stringify(proposed, null, 2)}\n`, "utf8");
  console.log(`Recorded ${batch.updates.length} assessments from ${assessmentPath}; existing unrelated IDs and entries preserved.`);
}

export function renderContext(registry, task, requestedIds = []) {
  const ids = requestedIds.length ? requestedIds : task.requirement_ids;
  if (!ids.length) throw new Error("Pass one or more FR IDs, or add requirement_ids to CURRENT_TASK.md.");
  const byId = new Map(registry.requirements.map((item) => [item.id, item]));
  const unknown = ids.filter((id) => !byId.has(id));
  if (unknown.length) throw new Error(`Unknown requirement ID(s): ${unknown.join(", ")}.`);

  const output = [
    `# Task context (${[...new Set(ids)].join(", ")})`,
    `Task: ${task.task_id ?? "not set"} — ${task.goal ?? "no active task"}`,
    `Task status: ${task.status ?? "not set"}`,
  ];
  for (const field of ["scope", "requirement_ids", "constraints", "interfaces", "acceptance_criteria", "checks"]) {
    const values = task[field];
    if (Array.isArray(values) && values.length > 0) {
      output.push(`${field}: ${values.join("; ")}`);
    }
  }
  output.push("");
  for (const id of [...new Set(ids)]) {
    const item = byId.get(id);
    output.push(`## ${item.id}: ${item.title}`);
    output.push(`Workstream: ${item.workstream}; source category: ${item.source_category.number}. ${item.source_category.title}${item.source_subsection ? ` / ${item.source_subsection}` : ""}.`);
    output.push(`Original label: ${item.source_status} (not an implementation assessment); assessment: ${item.assessment.status}.`);
    output.push(`Summary: ${item.assessment.summary}`);
    if (item.product_reconciliation) {
      output.push(`Product reconciliation: ${item.product_reconciliation.disposition}; decisions ${item.product_reconciliation.decision_ids.join(", ") || "none"}.`);
      output.push(`Reconciled scope: ${item.product_reconciliation.scope_summary}`);
      if (item.product_reconciliation.exclusion_rationale) output.push(`Explicitly excluded: ${item.product_reconciliation.exclusion_rationale}`);
      if (item.product_reconciliation.prior_assessment_snapshot) {
        output.push("Prior assessment/evidence is retained as historical context and does not verify the reconciled scope.");
      }
    }
    output.push("Implementation matrix:");
    for (const name of DIMENSIONS) {
      const dimension = item.implementation[name];
      const suffix = dimension.rationale ? ` — ${dimension.rationale}` : "";
      output.push(`- ${name}: ${dimension.status}${suffix}`);
    }
    if (item.dependencies.length) output.push(`Dependencies: ${item.dependencies.join(", ")}.`);
    output.push(`Requirement source: ${item.source_reference.path}:${item.source_reference.line}.`);
    output.push("Preliminary audit pointers (not runtime proof):");
    for (const reference of item.assessment.preliminary_audit_references) {
      output.push(`- ${reference.path}${reference.section ? `, section ${reference.section}` : ""}. ${reference.note}`);
    }
    if (item.assessment.open_questions.length) {
      output.push("Open questions:");
      for (const question of item.assessment.open_questions) output.push(`- ${question}`);
    }
    output.push("");
  }
  return `${output.join("\n")}\n`;
}

function main() {
  const [command, ...args] = process.argv.slice(2);
  const root = process.cwd();
  try {
    if (command === "init") return init(root);
    if (command === "check") return check(root);
    if (command === "record") return record(root, args[0]);
    if (command === "context") {
      const registry = readRegistry(root);
      const task = readTaskBlock(readFileSync(path.join(root, TASK_PATH), "utf8"));
      process.stdout.write(renderContext(registry, task, args));
      return;
    }
    throw new Error("Usage: node scripts/requirements.mjs <init|check|record <assessment.json>|context [FR-ID ...]>");
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
