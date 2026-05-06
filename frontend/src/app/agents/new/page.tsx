"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import {
  addAgentLayer,
  billingMeRequest,
  createAgent,
  listAgents,
  listInstances,
  meRequest,
  type MeUser,
  type MemoryInstanceDTO,
} from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";
import clsx from "clsx";

type Step = 1 | 2 | 3 | 4;

type SectionKey =
  | "user_profile"
  | "preferences"
  | "current_context"
  | "important_facts"
  | "goals"
  | "health_notes"
  | "custom";

const STEP_LABELS = ["Identity", "Core memory", "Tools & safety", "Review & create"] as const;
const STEP_HINTS = ["Name & memory concept", "Sections & size limit", "Rate limits & protection", "Confirm and launch"] as const;

const SYNTHESIS_MODELS = [
  { value: "smart-default", label: "Smart model — recommended" },
  { value: "smart-balanced", label: "Smart model — balanced latency" },
  { value: "smart-fast", label: "Smart model — faster responses" },
] as const;

const SNAPSHOT_RETENTION_OPTIONS = [
  { value: 30, label: "30 days (recommended)" },
  { value: 7, label: "7 days" },
  { value: 90, label: "90 days" },
  { value: 0, label: "No snapshots" },
] as const;

function Toggle({
  id,
  on,
  onToggle,
}: {
  id: string;
  on: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      className={clsx("relative h-[18px] w-8 shrink-0 rounded-full transition-colors", on ? "bg-[#0f766e]" : "bg-border2")}
    >
      <span
        className={clsx("absolute top-[3px] h-3 w-3 rounded-full bg-bg shadow-sm transition-[left]", on ? "left-[17px]" : "left-[3px]")}
      />
    </button>
  );
}

function getSynthesisLabel(v: string): string {
  return SYNTHESIS_MODELS.find((m) => m.value === v)?.label ?? "Smart model";
}

function pickFirstInstance(instances: MemoryInstanceDTO[], type: string): string {
  return instances.find((i) => i.memory_type === type)?.id ?? "";
}

function pickFirstArchivalInstance(instances: MemoryInstanceDTO[]): string {
  return instances.find((i) => i.memory_type === "wiki")?.id ?? instances.find((i) => i.memory_type === "rag")?.id ?? "";
}

export default function NewAgentPage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [step, setStep] = useState<Step>(1);

  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);

  const [name, setName] = useState("Personal Assistant");
  const [desc, setDesc] = useState(
    "Adaptive personal assistant that remembers user preferences, conversation history, and important facts — and updates its own memory as it learns new things.",
  );
  const [synthesisModel, setSynthesisModel] = useState<(typeof SYNTHESIS_MODELS)[number]["value"]>("smart-default");

  const [workingInstanceId, setWorkingInstanceId] = useState("");
  const [recallInstanceId, setRecallInstanceId] = useState("");
  const [archivalInstanceId, setArchivalInstanceId] = useState("");

  const [sections, setSections] = useState<Record<SectionKey, boolean>>({
    user_profile: true,
    preferences: true,
    current_context: true,
    important_facts: true,
    goals: false,
    health_notes: false,
    custom: false,
  });
  const [coreMaxTokens, setCoreMaxTokens] = useState(4000);
  const [snapshotRetentionDays, setSnapshotRetentionDays] = useState(30);
  const [mcpAutoInject, setMcpAutoInject] = useState(true);
  const [sdkManualInject, setSdkManualInject] = useState(true);

  const [opsPerTurn, setOpsPerTurn] = useState(20);
  const [opsPerHour, setOpsPerHour] = useState(100);
  const [contradictionDetection, setContradictionDetection] = useState(true);
  const [gardenerReview, setGardenerReview] = useState(true);
  const [auditTrail, setAuditTrail] = useState(true);
  const [rollbackEnabled, setRollbackEnabled] = useState(true);
  const [restrictArchivalDelete, setRestrictArchivalDelete] = useState(false);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    Promise.all([
      meRequest(token),
      listInstances(token).catch(() => []),
      listAgents(token).catch(() => []),
      billingMeRequest(token).catch(() => null),
    ])
      .then(([me, list, agents, billing]) => {
        setUser(me);
        setInstances(list);
        setInstanceCount(list.length);
        setAgentCount(agents.length);
        if (billing?.plan) setPlanLabel(`${billing.plan.name} plan`);
      })
      .catch(() => {
        clearToken();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    if (!loading && !getToken()) {
      router.replace("/login");
    }
  }, [loading, router]);

  useEffect(() => {
    if (!instances.length) return;
    setWorkingInstanceId((prev) => prev || pickFirstInstance(instances, "working"));
    setRecallInstanceId((prev) => prev || pickFirstInstance(instances, "episodic"));
    setArchivalInstanceId((prev) => prev || pickFirstArchivalInstance(instances));
  }, [instances]);

  const workingInstances = useMemo(() => instances.filter((i) => i.memory_type === "working"), [instances]);
  const recallInstances = useMemo(() => instances.filter((i) => i.memory_type === "episodic"), [instances]);
  const archivalInstances = useMemo(
    () => instances.filter((i) => i.memory_type === "wiki" || i.memory_type === "rag"),
    [instances],
  );

  const enabledSections = useMemo(
    () => Object.entries(sections).filter(([, on]) => on).map(([k]) => k),
    [sections],
  );

  const toolsSummary = useMemo(
    () => `9 tools · archival_delete ${restrictArchivalDelete ? "enabled" : "disabled"}`,
    [restrictArchivalDelete],
  );

  const canContinue = useMemo(() => {
    if (step === 1) return name.trim().length > 0 && workingInstanceId.length > 0;
    return true;
  }, [step, name, workingInstanceId]);

  const canCreate = useMemo(() => name.trim().length > 0 && workingInstanceId.length > 0, [name, workingInstanceId]);

  function nextStep() {
    setErr(null);
    setStep((s) => (s < 4 ? ((s + 1) as Step) : s));
  }

  function prevStep() {
    setErr(null);
    setStep((s) => (s > 1 ? ((s - 1) as Step) : s));
  }

  const configPayload = useMemo(() => {
    return {
      synthesis_model: synthesisModel,
      merge_strategy: "weighted",
      self_editing: true,
      self_editing_enabled: true,
      core_memory_config: {
        sections: enabledSections,
        max_tokens: coreMaxTokens,
        snapshot_retention_days: snapshotRetentionDays,
      },
      self_editing_limits: {
        ops_per_turn: opsPerTurn,
        ops_per_hour: opsPerHour,
      },
      self_editing_safety: {
        contradiction_detection: contradictionDetection,
        gardener_review_archival_insert: gardenerReview,
        audit_trail: auditTrail,
        rollback_enabled: rollbackEnabled,
        restrict_archival_delete: !restrictArchivalDelete,
      },
      prompt_injection: {
        mcp_auto_inject: mcpAutoInject,
        sdk_manual_inject: sdkManualInject,
      },
    } satisfies Record<string, unknown>;
  }, [
    synthesisModel,
    enabledSections,
    coreMaxTokens,
    snapshotRetentionDays,
    opsPerTurn,
    opsPerHour,
    contradictionDetection,
    gardenerReview,
    auditTrail,
    rollbackEnabled,
    restrictArchivalDelete,
    mcpAutoInject,
    sdkManualInject,
  ]);

  async function submit(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (!workingInstanceId) {
      setErr("Working memory instance is required.");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      const id = await createAgent(token, name.trim(), desc.trim(), configPayload);
      await addAgentLayer(token, id, {
        instance_id: workingInstanceId,
        role: "core_memory",
        priority: 1,
      });
      if (recallInstanceId) {
        await addAgentLayer(token, id, {
          instance_id: recallInstanceId,
          role: "recall_memory",
          priority: 2,
        });
      }
      if (archivalInstanceId) {
        await addAgentLayer(token, id, {
          instance_id: archivalInstanceId,
          role: "archival_memory",
          priority: 3,
        });
      }
      router.push(`/agents/${id}`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create");
    } finally {
      setBusy(false);
    }
  }

  if (!user || loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3">
        <p className="text-sm text-muted">Loading…</p>
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-bg3 pl-[220px]">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instanceCount}
        agentCount={agentCount}
        isSuperadmin={user.role === "superadmin"}
        onLogout={() => {
          clearToken();
          setUser(null);
          router.refresh();
        }}
      />
      <div className="flex min-h-screen flex-col">
        <header className="sticky top-0 z-10 flex h-[52px] items-center justify-between border-b border-border bg-bg px-7">
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
            <Link href="/agents" className="hover:text-ink">
              Agents
            </Link>
            <span className="text-border2">›</span>
            <span>New agent</span>
            <span className="text-border2">›</span>
            <span className="font-medium text-ink">Self-editing</span>
          </div>
          <button
            type="button"
            className="text-[12px] font-medium text-muted hover:text-ink"
            onClick={() => {
              if (window.confirm("Discard this draft and return to the agent list?")) router.push("/agents");
            }}
          >
            ✕ Discard
          </button>
        </header>

        <form className="flex min-h-0 flex-1 flex-col md:flex-row" onSubmit={(e) => void submit(e)}>
          <aside className="w-full shrink-0 border-b border-border bg-bg px-4 py-6 md:w-[220px] md:border-b-0 md:border-r">
            <div className="mb-4 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Setup steps</div>
            <ul className="space-y-0">
              {STEP_LABELS.map((label, i) => {
                const n = i + 1;
                const done = step > n;
                const active = step === n;
                return (
                  <li key={label} className={clsx("relative flex gap-2.5", i < STEP_LABELS.length - 1 ? "pb-6" : "")}>
                    {i < STEP_LABELS.length - 1 ? (
                      <span className="absolute left-[10px] top-[28px] h-[calc(100%-12px)] w-px bg-border" aria-hidden />
                    ) : null}
                    <div
                      className={clsx(
                        "flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-[10px] font-medium",
                        done
                          ? "border border-[#0f766e] bg-[#0f766e] text-white"
                          : active
                            ? "border-[1.5px] border-[#14b8a6] bg-[#f0fdfa] text-[#0f766e]"
                            : "border-[1.5px] border-border2 bg-bg text-subtle",
                      )}
                    >
                      {done ? (
                        <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden>
                          <polyline points=".5,4 2.5,6 7.5,1.5" stroke="white" strokeWidth="1.2" strokeLinecap="round" />
                        </svg>
                      ) : (
                        n
                      )}
                    </div>
                    <span className="flex min-w-0 flex-1 flex-col pt-[3px]">
                      <span className={clsx("text-[12px] leading-snug", active ? "font-medium text-ink" : done ? "text-muted" : "text-subtle")}>
                        {label}
                      </span>
                      <span className="mt-0.5 text-[10px] leading-snug text-subtle">{STEP_HINTS[i]}</span>
                    </span>
                  </li>
                );
              })}
            </ul>
          </aside>

          <div className="flex min-w-0 flex-1 flex-col">
            <div className="flex-1 overflow-y-auto px-5 py-7 md:px-8">
              {step === 1 ? (
                <>
                  <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.07em] text-[#0f766e]">
                    Step 1 · Self-editing agent
                  </div>
                  <h1 className="text-[18px] font-medium tracking-[-0.02em] text-ink">The agent manages its own memory</h1>
                  <p className="mt-1.5 max-w-4xl text-[13px] leading-relaxed text-subtle">
                    In self-editing mode, the AI agent reads and writes its own memory in real time during conversations using tool calls.
                    No developer API calls are needed per turn.
                  </p>

                  <section className="mt-6">
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                      Three memory levels
                    </h2>
                    <div className="grid grid-cols-1 gap-2.5 xl:grid-cols-3">
                      <div className="rounded-xl border border-[#99f6e4] bg-[#f0fdfa] p-3.5">
                        <div className="mb-2 text-[13px] font-medium text-ink">🔥 Core memory</div>
                        <div className="mb-2 inline-flex rounded px-1.5 py-0.5 text-[10px] font-medium text-[#0f766e] bg-[#d6fbf5]">
                          Working · __core__
                        </div>
                        <p className="mb-2 text-[11px] leading-snug text-subtle">Always in every system prompt. Up to 4K tokens.</p>
                        <div className="space-y-1 text-[10px] font-mono text-muted">
                          <div className="rounded bg-bg2 px-2 py-1">core_memory_read</div>
                          <div className="rounded bg-bg2 px-2 py-1">core_memory_update</div>
                          <div className="rounded bg-bg2 px-2 py-1">core_memory_replace</div>
                        </div>
                      </div>
                      <div className="rounded-xl border border-border bg-bg p-3.5">
                        <div className="mb-2 text-[13px] font-medium text-ink">🌡️ Recall memory</div>
                        <div className="mb-2 inline-flex rounded bg-[#eaf3de] px-1.5 py-0.5 text-[10px] font-medium text-[#3b6d11]">
                          Episodic
                        </div>
                        <p className="mb-2 text-[11px] leading-snug text-subtle">History search on demand, not always in prompt.</p>
                        <div className="space-y-1 text-[10px] font-mono text-muted">
                          <div className="rounded bg-bg2 px-2 py-1">recall_memory_search</div>
                          <div className="rounded bg-bg2 px-2 py-1">recall_memory_insert</div>
                        </div>
                      </div>
                      <div className="rounded-xl border border-border bg-bg p-3.5">
                        <div className="mb-2 text-[13px] font-medium text-ink">🧊 Archival memory</div>
                        <div className="mb-2 inline-flex rounded bg-[#eeedfe] px-1.5 py-0.5 text-[10px] font-medium text-[#534ab7]">
                          Wiki / RAG
                        </div>
                        <p className="mb-2 text-[11px] leading-snug text-subtle">Long-term memory, inserts start as weak and are reviewed.</p>
                        <div className="space-y-1 text-[10px] font-mono text-muted">
                          <div className="rounded bg-bg2 px-2 py-1">archival_memory_search</div>
                          <div className="rounded bg-bg2 px-2 py-1">archival_memory_insert</div>
                          <div className="rounded bg-bg2 px-2 py-1">archival_memory_update</div>
                          <div className="rounded bg-bg2 px-2 py-1">archival_memory_delete</div>
                        </div>
                      </div>
                    </div>
                    <div className="mt-2.5 rounded-lg border border-[#99f6e4] bg-[#f0fdfa] px-3.5 py-2.5 text-[12px] text-[#0f766e]">
                      <strong>Self-editing is not a memory type.</strong> It is an access mode layered on top of Working + Episodic + Wiki/RAG.
                    </div>
                  </section>

                  <section className="mt-6">
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Identity</h2>
                    <div className="space-y-3.5">
                      <div>
                        <label className="mb-1.5 block text-[12px] text-muted">Agent name</label>
                        <input
                          className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-[11px] text-[13px] text-ink outline-none focus:border-[#14b8a6]"
                          value={name}
                          onChange={(e) => setName(e.target.value)}
                          maxLength={128}
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-[12px] text-muted">Description</label>
                        <textarea
                          className="min-h-[62px] w-full resize-y rounded-lg border border-border2 bg-bg px-[11px] py-2 text-[12px] leading-relaxed text-ink outline-none focus:border-[#14b8a6]"
                          value={desc}
                          onChange={(e) => setDesc(e.target.value)}
                        />
                      </div>
                      <div>
                        <label className="mb-1.5 block text-[12px] text-muted">
                          Synthesis model <span className="text-[11px] text-[#534ab7]">— smart model required</span>
                        </label>
                        <select
                          className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-[11px] text-[12px] outline-none focus:border-[#14b8a6]"
                          value={synthesisModel}
                          onChange={(e) => setSynthesisModel(e.target.value as (typeof SYNTHESIS_MODELS)[number]["value"])}
                        >
                          {SYNTHESIS_MODELS.map((m) => (
                            <option key={m.value} value={m.value}>
                              {m.label}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                  </section>

                  <section className="mt-6">
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                      Pre-attached memory instances
                    </h2>
                    <div className="space-y-2">
                      <div className="grid grid-cols-1 items-center gap-2 rounded-lg border border-[#99f6e4] bg-[#f0fdfa] p-3 md:grid-cols-[1fr_auto]">
                        <div>
                          <div className="text-[12px] font-medium text-ink">Session Context (core memory)</div>
                          <div className="text-[10px] text-[#0f766e]">Working · role: core_memory · priority 1</div>
                        </div>
                        <select
                          className="h-[32px] min-w-[240px] rounded-md border border-border2 bg-bg px-2.5 text-[11px] outline-none focus:border-[#14b8a6]"
                          value={workingInstanceId}
                          onChange={(e) => setWorkingInstanceId(e.target.value)}
                        >
                          <option value="">Select Working instance</option>
                          {workingInstances.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-1 items-center gap-2 rounded-lg border border-border bg-bg2 p-3 md:grid-cols-[1fr_auto]">
                        <div>
                          <div className="text-[12px] font-medium text-ink">Conversation History (recall)</div>
                          <div className="text-[10px] text-subtle">Episodic · role: recall_memory · priority 2</div>
                        </div>
                        <select
                          className="h-[32px] min-w-[240px] rounded-md border border-border2 bg-bg px-2.5 text-[11px] outline-none focus:border-[#14b8a6]"
                          value={recallInstanceId}
                          onChange={(e) => setRecallInstanceId(e.target.value)}
                        >
                          <option value="">None (optional)</option>
                          {recallInstances.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name}
                            </option>
                          ))}
                        </select>
                      </div>
                      <div className="grid grid-cols-1 items-center gap-2 rounded-lg border border-border bg-bg2 p-3 md:grid-cols-[1fr_auto]">
                        <div>
                          <div className="text-[12px] font-medium text-ink">Long-term Knowledge (archival)</div>
                          <div className="text-[10px] text-subtle">Wiki / RAG · role: archival_memory · priority 3</div>
                        </div>
                        <select
                          className="h-[32px] min-w-[240px] rounded-md border border-border2 bg-bg px-2.5 text-[11px] outline-none focus:border-[#14b8a6]"
                          value={archivalInstanceId}
                          onChange={(e) => setArchivalInstanceId(e.target.value)}
                        >
                          <option value="">None (optional)</option>
                          {archivalInstances.map((i) => (
                            <option key={i.id} value={i.id}>
                              {i.name} ({i.memory_type.toUpperCase()})
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>
                    <div className="mt-2 rounded-lg border border-border bg-bg2 px-3 py-2 text-[11px] text-subtle">
                      Working instance is required. Episodic and Wiki/RAG are optional but recommended.
                    </div>
                  </section>
                </>
              ) : null}

              {step === 2 ? (
                <>
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-[0.07em] text-[#0f766e]">Step 2 · Core memory</div>
                  <h1 className="text-[18px] font-medium tracking-[-0.02em] text-ink">What the agent always knows</h1>
                  <p className="mt-1.5 max-w-4xl text-[13px] leading-relaxed text-subtle">
                    Core memory is injected into every system prompt. It is stored as <code>__core__</code> in Working memory.
                  </p>

                  <section className="mt-6">
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                      Live example
                    </h2>
                    <pre className="overflow-x-auto rounded-lg bg-[#0f172a] px-4 py-3 font-mono text-[11px] leading-[1.7] text-[#86efac]">
{`<core_memory>
  <user_profile>Alexey, 34, senior marketer at a SaaS company.</user_profile>
  <preferences>Prefers concise answers. Loves code examples. Allergic to nuts.</preferences>
  <current_context>Discussing Q3 content strategy. Budget 2M RUB, KPI 500 leads/mo.</current_context>
  <important_facts>Recently changed jobs to Yandex. Mentioned anxiety about deadlines.</important_facts>
</core_memory>`}
                    </pre>
                  </section>

                  <section className="mt-6">
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                      Core memory sections
                    </h2>
                    <div className="space-y-1.5">
                      {(
                        [
                          ["user_profile", "Name, age, role, background"],
                          ["preferences", "Communication style and constraints"],
                          ["current_context", "Current topic and active task"],
                          ["important_facts", "Critical facts to keep"],
                          ["goals", "User goals and objectives"],
                          ["health_notes", "Health context with consent"],
                          ["custom", "Custom section"],
                        ] as const
                      ).map(([key, label]) => (
                        <div
                          key={key}
                          className={clsx(
                            "grid grid-cols-[1fr_auto] items-center gap-2 rounded-lg px-3 py-2",
                            sections[key as SectionKey] ? "bg-bg2" : "bg-bg3/80",
                          )}
                        >
                          <div className="min-w-0">
                            <div className="font-mono text-[11px] text-[#0f766e]">{key}</div>
                            <div className="text-[11px] text-subtle">{label}</div>
                          </div>
                          <Toggle
                            id={`sec-${key}`}
                            on={sections[key as SectionKey]}
                            onToggle={() => setSections((prev) => ({ ...prev, [key]: !prev[key as SectionKey] }))}
                          />
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="mt-6">
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Size limit</h2>
                    <div className="mb-1 flex items-center justify-between text-[12px] text-muted">
                      <span>Maximum core memory size</span>
                      <span className="font-medium text-[#0f766e]">{coreMaxTokens.toLocaleString()} tokens</span>
                    </div>
                    <input
                      type="range"
                      min={500}
                      max={8000}
                      step={500}
                      value={coreMaxTokens}
                      onChange={(e) => setCoreMaxTokens(Number(e.target.value))}
                      className="w-full accent-[#0f766e]"
                    />
                    <div className="mt-1 flex justify-between text-[10px] text-subtle">
                      <span>500</span>
                      <span>2K</span>
                      <span>4K (recommended)</span>
                      <span>8K</span>
                    </div>
                    <div className="mt-2 rounded-lg border border-border bg-bg px-3 py-2 text-[11px] leading-relaxed text-subtle">
                      If core memory exceeds the limit, the agent receives an explicit tool error and must clean outdated sections before writing new facts.
                    </div>

                    <div className="mt-3">
                      <label className="mb-1.5 block text-[12px] text-muted">Snapshot retention</label>
                      <select
                        className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-[11px] text-[12px] outline-none focus:border-[#14b8a6]"
                        value={snapshotRetentionDays}
                        onChange={(e) => setSnapshotRetentionDays(Number(e.target.value))}
                      >
                        {SNAPSHOT_RETENTION_OPTIONS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </section>

                  <section className="mt-6">
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                      System prompt injection
                    </h2>
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-3 border-b border-border py-2">
                        <div>
                          <div className="text-[13px] font-medium text-ink">Auto-inject via MCP</div>
                          <div className="text-[11px] text-subtle">Core memory is prepended automatically before each model call.</div>
                        </div>
                        <Toggle id="mcp-auto" on={mcpAutoInject} onToggle={() => setMcpAutoInject((v) => !v)} />
                      </div>
                      <div className="flex items-start justify-between gap-3 py-2">
                        <div>
                          <div className="text-[13px] font-medium text-ink">Manual injection via SDK</div>
                          <div className="text-[11px] text-subtle">Use SDK helper and include core memory block in prompt.</div>
                        </div>
                        <Toggle id="sdk-manual" on={sdkManualInject} onToggle={() => setSdkManualInject((v) => !v)} />
                      </div>
                    </div>
                  </section>
                </>
              ) : null}

              {step === 3 ? (
                <>
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-[0.07em] text-[#0f766e]">Step 3 · Tools & safety</div>
                  <h1 className="text-[18px] font-medium tracking-[-0.02em] text-ink">Configure the 9 self-editing tools</h1>
                  <p className="mt-1.5 max-w-4xl text-[13px] leading-relaxed text-subtle">
                    Every tool call is logged, rate-limited, and protected by guardrails.
                  </p>

                  <section className="mt-6">
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Tool permissions</h2>
                    <div className="overflow-hidden rounded-xl border border-border bg-bg">
                      <div className="grid grid-cols-[160px_1fr_90px] bg-bg2 px-3.5 py-2 text-[10px] font-medium uppercase tracking-[0.05em] text-subtle">
                        <div>Tool</div>
                        <div>Description</div>
                        <div>Cost</div>
                      </div>
                      {[
                        { tool: "core_memory_read", description: "Read current core memory", cost: "free", core: true },
                        { tool: "core_memory_update", description: "Update a core section", cost: "free", core: true },
                        { tool: "core_memory_replace", description: "Find and replace in core memory", cost: "free", core: true },
                        { tool: "recall_memory_search", description: "Search episodic history", cost: "embedding", core: false },
                        { tool: "recall_memory_insert", description: "Insert episodic memory item", cost: "embedding", core: false },
                        { tool: "archival_memory_search", description: "Search long-term memory", cost: "llm+emb", core: false },
                        { tool: "archival_memory_insert", description: "Insert archival fact as weak concept", cost: "llm+extr", core: false },
                        { tool: "archival_memory_update", description: "Update archival fact", cost: "free", core: false },
                        { tool: "archival_memory_delete", description: "Delete archival fact", cost: "free", core: false },
                      ].map(({ tool, description, cost, core }) => (
                        <div
                          key={tool}
                          className={clsx(
                            "grid grid-cols-[160px_1fr_90px] items-start border-t border-border px-3.5 py-2 text-[11px]",
                            core && "bg-[#f0fdfa]",
                            tool === "archival_memory_delete" && !restrictArchivalDelete && "opacity-35",
                          )}
                        >
                          <div className="font-mono text-[#0f766e]">{tool}</div>
                          <div className="pr-2 text-subtle">{description}</div>
                          <div>
                            <span
                              className={clsx(
                                "rounded px-1.5 py-0.5 text-[10px] font-medium",
                                cost === "free"
                                  ? "bg-[#eaf3de] text-[#3b6d11]"
                                  : cost === "embedding"
                                    ? "bg-[#faeeda] text-[#854f0b]"
                                    : "bg-[#eeedfe] text-[#534ab7]",
                              )}
                            >
                              {cost}
                            </span>
                          </div>
                        </div>
                      ))}
                    </div>
                  </section>

                  <section className="mt-6">
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Rate limits</h2>
                    <div className="rounded-xl border border-border bg-bg px-3.5 py-3">
                      <div className="mb-2 text-[12px] text-muted">All self-edit operations</div>
                      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
                        <div>
                          <div className="mb-1 flex items-center justify-between text-[11px] text-subtle">
                            <span>Per turn</span>
                            <span className="font-medium text-[#0f766e]">{opsPerTurn}</span>
                          </div>
                          <input
                            type="range"
                            min={5}
                            max={50}
                            value={opsPerTurn}
                            onChange={(e) => setOpsPerTurn(Number(e.target.value))}
                            className="w-full accent-[#0f766e]"
                          />
                        </div>
                        <div>
                          <div className="mb-1 flex items-center justify-between text-[11px] text-subtle">
                            <span>Per hour</span>
                            <span className="font-medium text-[#0f766e]">{opsPerHour}</span>
                          </div>
                          <input
                            type="range"
                            min={20}
                            max={500}
                            value={opsPerHour}
                            onChange={(e) => setOpsPerHour(Number(e.target.value))}
                            className="w-full accent-[#0f766e]"
                          />
                        </div>
                      </div>
                    </div>
                  </section>

                  <section className="mt-6">
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                      Safety guardrails
                    </h2>
                    <div className="space-y-1">
                      {(
                        [
                          ["Contradiction detection", contradictionDetection, setContradictionDetection],
                          ["Archival insert → Gardener review", gardenerReview, setGardenerReview],
                          ["Full audit trail", auditTrail, setAuditTrail],
                          ["Core memory rollback", rollbackEnabled, setRollbackEnabled],
                          ["Restrict archival_memory_delete", restrictArchivalDelete, setRestrictArchivalDelete],
                        ] as const
                      ).map(([label, on, setOn], idx) => (
                        <div key={label} className="flex items-center justify-between border-b border-border py-2 last:border-b-0">
                          <div className={clsx("text-[13px]", idx === 4 && !on ? "text-subtle" : "text-ink")}>{label}</div>
                          <Toggle id={`safety-${idx}`} on={on} onToggle={() => setOn(!on)} />
                        </div>
                      ))}
                    </div>
                  </section>
                </>
              ) : null}

              {step === 4 ? (
                <>
                  <div className="mb-1 text-[11px] font-medium uppercase tracking-[0.07em] text-[#0f766e]">Step 4 · Confirm</div>
                  <h1 className="text-[18px] font-medium tracking-[-0.02em] text-ink">Review and create</h1>
                  <p className="mt-1.5 max-w-4xl text-[13px] leading-relaxed text-subtle">
                    Your self-editing agent will be ready immediately after creation.
                  </p>

                  <section className="mt-6 overflow-hidden rounded-xl border border-border bg-bg">
                    <div className="flex items-start gap-3 border-b border-border px-4 py-3.5">
                      <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#f0fdfa] text-[#0f766e]">🧠</div>
                      <div>
                        <div className="text-[15px] font-medium text-ink">{name.trim() || "Self-editing Agent"}</div>
                        <div className="mt-0.5 text-[11px] text-subtle">Self-editing · auto-memory updates enabled</div>
                      </div>
                    </div>
                    {(
                      [
                        ["Synthesis model", getSynthesisLabel(synthesisModel)],
                        ["Memory layers", "Working (core) · Episodic (recall) · Wiki/RAG (archival)"],
                        ["Core memory sections", enabledSections.join(", ") || "none"],
                        ["Core memory size limit", `${coreMaxTokens.toLocaleString()} tokens`],
                        [
                          "Snapshot retention",
                          SNAPSHOT_RETENTION_OPTIONS.find((s) => s.value === snapshotRetentionDays)?.label ?? "Custom",
                        ],
                        ["Self-editing tools", toolsSummary],
                        ["Rate limits", `${opsPerTurn} ops/turn · ${opsPerHour} ops/hour`],
                        ["Safety", "Contradiction detection · Gardener review · Audit trail · Rollback"],
                      ] as const
                    ).map(([k, v]) => (
                      <div key={k} className="flex items-start justify-between gap-3 border-b border-border px-4 py-2.5 text-[12px] last:border-b-0">
                        <span className="text-subtle">{k}</span>
                        <span className="max-w-[60%] text-right font-medium leading-snug text-ink">{v}</span>
                      </div>
                    ))}
                  </section>

                  <section className="mt-3 flex items-center justify-between rounded-xl border border-[#99f6e4] bg-[#f0fdfa] px-4 py-3">
                    <div>
                      <div className="text-[13px] font-medium text-[#0f766e]">Cost estimate per conversation turn</div>
                      <div className="mt-1 text-[12px] text-[#0f766e]">
                        Core ops: free · Recall: low embedding cost · Archival insert: extraction cost · Synthesis: smart model call
                      </div>
                    </div>
                    <div className="text-right">
                      <div className="text-[20px] font-medium text-[#0f766e]">~$0.04</div>
                      <div className="text-[12px] text-subtle">/turn avg</div>
                    </div>
                  </section>

                  <section className="mt-3 rounded-xl border border-border bg-bg px-4 py-3.5">
                    <div className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Python SDK example</div>
                    <pre className="overflow-x-auto rounded-lg bg-bg2 p-3 font-mono text-[11px] leading-[1.65] text-muted">
{`from memoryservice import SelfEditingLoop

loop = SelfEditingLoop(
  agent_id="agent_abc",
  user_id="user_alice",
  api_key="ms_live_xxx"
)

response = loop.chat("I just started a new job at Yandex")
print(loop.last_memory_ops)`}
                    </pre>
                  </section>

                  <section className="mt-3 rounded-xl border border-border bg-bg px-4 py-3.5">
                    <div className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">MCP configuration</div>
                    <pre className="overflow-x-auto rounded-lg bg-bg2 p-3 font-mono text-[11px] leading-[1.65] text-muted">
{`{
  "mcpServers": {
    "mnemoniqa": {
      "url": "https://mnemoniqa.com/mcp",
      "apiKey": "ms_live_xxx",
      "agentId": "agent_abc"
    }
  }
}`}
                    </pre>
                  </section>
                </>
              ) : null}

              {err ? (
                <div className="mt-4 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-xs text-error">{err}</div>
              ) : null}
            </div>

            <footer className="flex shrink-0 items-center justify-between border-t border-border bg-bg px-5 py-3.5 md:px-8">
              <span className="text-[12px] text-subtle">
                Step {step} of 4 — {STEP_LABELS[step - 1]}
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={prevStep}
                  disabled={step === 1}
                  className="rounded-lg border border-border2 bg-transparent px-4 py-2 text-[13px] text-muted hover:bg-bg2 disabled:pointer-events-none disabled:opacity-40"
                >
                  ← Back
                </button>
                {step < 4 ? (
                  <button
                    type="button"
                    onClick={nextStep}
                    disabled={!canContinue}
                    className="rounded-lg bg-[#0f766e] px-[18px] py-2 text-[13px] font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    Continue →
                  </button>
                ) : (
                  <button
                    type="submit"
                    disabled={busy || !canCreate}
                    className="rounded-lg bg-[#0f766e] px-[18px] py-2 text-[13px] font-medium text-white hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    {busy ? "Creating…" : "Create agent ✓"}
                  </button>
                )}
              </div>
            </footer>
          </div>
        </form>
      </div>
    </div>
  );
}
