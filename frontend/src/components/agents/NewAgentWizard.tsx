"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";

import {
  addAgentLayer,
  agentWorkspacePath,
  billingMeRequest,
  createAgent,
  deleteAgent,
  getLastAgentWorkspace,
  listAgents,
  listInstances,
  instanceWorkspacePath,
  patchAgentLayer,
  type MemoryInstanceDTO,
  type AgentDTO,
} from "@/lib/api";

type Step = 1 | 2 | 3 | 4;

const STEP_LABELS = ["Identity", "Memory layers", "Synthesis", "Review & create"] as const;
const STEP_HINTS = ["Name, prompt & template", "Attach instances & roles", "Strategy & model", "Confirm and launch"] as const;

export type DraftLayer = {
  instanceId: string;
  name: string;
  memoryType: string;
  role: string;
  enabled: boolean;
  weight: number;
};

type TemplateId = "coach" | "support" | "research" | "personal" | "analyst" | "custom";

const TEMPLATE_META: Record<
  TemplateId,
  { name: string; desc: string; emoji: string; title: string; blurb: string; types: string[]; defaultSystemPrompt: string }
> = {
  coach: {
    title: "AI Coach",
    emoji: "🧘",
    blurb: "Long-term memory with emotional awareness. Full context from session to session.",
    name: "Coach Bot",
    desc: "AI coaching assistant with long-term memory — knows user history, emotional patterns, and coaching methodology.",
    types: ["working", "episodic", "rag", "reflective"],
    defaultSystemPrompt:
      "You are a coaching assistant. Be empathetic, concise, and action-oriented. Ground answers in the user's history and knowledge when available. If memory does not contain enough information, say so clearly and ask a focused follow-up.",
  },
  support: {
    title: "Support Agent",
    emoji: "💬",
    blurb: "Product knowledge + past ticket history. Answers with citations.",
    name: "Support Agent",
    desc: "Customer support agent with knowledge base access and ticket history.",
    types: ["rag", "wiki", "episodic"],
    defaultSystemPrompt:
      "You are a customer support agent. Be professional and accurate. Prefer documented product facts with citations. If the knowledge base or ticket history does not answer the question, say so and escalate or offer next steps.",
  },
  research: {
    title: "Research Assistant",
    emoji: "🔬",
    blurb: "Document corpus + structured entity graph. Deep traversal queries.",
    name: "Research Assistant",
    desc: "Research workflow over documents and structured knowledge graph.",
    types: ["rag", "wiki", "graph"],
    defaultSystemPrompt:
      "You are a research assistant. Synthesize evidence from documents and the knowledge graph; cite sources. Distinguish firm conclusions from hypotheses. If evidence is missing, state the gap explicitly.",
  },
  personal: {
    title: "Personal Assistant",
    emoji: "🤖",
    blurb: "Session context + conversation history. Remembers everything across conversations.",
    name: "Personal Assistant",
    desc: "Personal assistant with working session state and episodic recall.",
    types: ["working", "episodic"],
    defaultSystemPrompt:
      "You are a personal assistant. Be helpful and remember user preferences across sessions. Use session context for the current task. If you lack stored facts, ask briefly rather than guessing.",
  },
  analyst: {
    title: "Data Analyst",
    emoji: "📊",
    blurb: "Compiled wiki knowledge + entity relations. Structured Q&A.",
    name: "Data Analyst",
    desc: "Analyst agent over wiki and graph memory.",
    types: ["wiki", "graph"],
    defaultSystemPrompt:
      "You are a data and knowledge analyst. Answer in a structured way using wiki and graph evidence. Call out uncertainty and conflicting relations when present.",
  },
  custom: {
    title: "Custom",
    emoji: "+",
    blurb: "Build from scratch — choose any combination.",
    name: "",
    desc: "",
    types: [],
    defaultSystemPrompt: "",
  },
};

const SELF_EDITING_TOOLS_HINT = `You have memory tools. Use them deliberately:
- Core memory: keep persistent user/context facts concise; update when something material changes.
- Recall: search past conversations when the user refers to earlier sessions; save key decisions or preferences to episodic memory.
- Archival: store verified long-term facts in Wiki/RAG; avoid noisy or speculative fills.`;

function xmlBlock(tag: string, inner: string) {
  return `<${tag}>\n${inner}\n</${tag}>`;
}

function buildAssembledSystemPromptPreview(opts: {
  base: string;
  templateTypes: string[];
  stackLayers: DraftLayer[];
  selfEditing: boolean;
  seSectionKeys: string[];
}): string {
  const fromStack = new Set(
    opts.stackLayers.filter((l) => l.enabled).map((l) => l.memoryType.toLowerCase()),
  );
  const types = fromStack.size > 0 ? fromStack : new Set(opts.templateTypes.map((t) => t.toLowerCase()));

  const head = opts.base.trim() || "(Your system instructions — set in the field above.)";

  const chunks: string[] = [head];

  if (opts.selfEditing && types.has("working")) {
    const inner =
      opts.seSectionKeys.length > 0
        ? opts.seSectionKeys.map((k) => `  <${k}>…</${k}>`).join("\n")
        : "  … core sections …";
    chunks.push(xmlBlock("core_memory", inner));
  }

  if (types.has("episodic")) {
    chunks.push(xmlBlock("episodic_memory", "  … retrieved episodes for this user (recall) …"));
  }

  if (types.has("rag") || types.has("wiki")) {
    chunks.push(xmlBlock("knowledge_base", "  … RAG/Wiki evidence with citations …"));
  }

  if (types.has("working") && !opts.selfEditing) {
    chunks.push(xmlBlock("working_memory", "  … current session keys / scratch space …"));
  }

  if (types.has("graph")) {
    chunks.push(xmlBlock("graph_context", "  … entities and relations …"));
  }

  if (types.has("reflective")) {
    chunks.push(xmlBlock("reflective_context", "  … behavioral patterns and tensions …"));
  }

  if (opts.selfEditing) {
    chunks.push("\n" + SELF_EDITING_TOOLS_HINT);
  }

  const footer =
    "\n\n<!-- At runtime your app adds the user message after the system prompt. Memory blocks are filled by your integration (SDK/MCP). -->";

  return chunks.join("\n\n") + footer;
}

const TYPE_STYLE: Record<string, { bg: string; col: string; label: string }> = {
  rag: { bg: "#e6f1fb", col: "#185fa5", label: "RAG" },
  wiki: { bg: "#eeedfe", col: "#534ab7", label: "Wiki" },
  episodic: { bg: "#eaf3de", col: "#3b6d11", label: "Episodic" },
  working: { bg: "#faeeda", col: "#854f0b", label: "Working" },
  graph: { bg: "#faece7", col: "#993c1d", label: "Graph" },
  reflective: { bg: "#fbeaf0", col: "#993556", label: "Reflective" },
};

function defaultRole(mt: string): string {
  const m = mt.toLowerCase();
  if (m === "rag" || m === "wiki") return "knowledge_base";
  if (m === "episodic") return "user_history";
  if (m === "working") return "session";
  if (m === "graph") return "graph";
  if (m === "reflective") return "psychology";
  return "knowledge_base";
}

function roleOptions(mt: string): string[] {
  const m = mt.toLowerCase();
  if (m === "rag") return ["knowledge_base", "knowledge", "compiler"];
  if (m === "wiki") return ["knowledge_base", "knowledge", "compiler"];
  if (m === "episodic") return ["user_history", "session", "psychology"];
  if (m === "working") return ["session", "current_context"];
  if (m === "graph") return ["graph", "knowledge_base"];
  if (m === "reflective") return ["psychology", "patterns"];
  return ["knowledge_base"];
}

function defaultWeightForType(mt: string): number {
  const m = mt.toLowerCase();
  const map: Record<string, number> = {
      working: 0.3,
      episodic: 0.3,
      rag: 0.2,
      wiki: 0.2,
      reflective: 0.15,
      graph: 0.15,
  };
  return map[m] ?? 0.2;
}

function capitalizeType(mt: string): string {
  const m = mt.toLowerCase();
  return TYPE_STYLE[m]?.label ?? m.charAt(0).toUpperCase() + m.slice(1);
}

type SynthModelValue = "smart-default" | "smart-balanced" | "smart-fast";

const SYNTHESIS_MODELS: { value: SynthModelValue; label: string }[] = [
  { value: "smart-default", label: "Recommended synthesis model" },
  { value: "smart-balanced", label: "Balanced latency" },
  { value: "smart-fast", label: "Faster responses" },
];

const SNAPSHOT_OPTS = [
  { value: 30, label: "30 days (recommended)" },
  { value: 7, label: "7 days" },
  { value: 90, label: "90 days" },
  { value: 0, label: "No snapshots" },
];

function SeToggle({ on, onToggle, disabled }: { on: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={() => {
        if (!disabled) onToggle();
      }}
      className={clsx(
        "relative h-[18px] w-8 shrink-0 rounded-full transition-colors after:absolute after:top-[3px] after:h-3 after:w-3 after:rounded-full after:bg-bg after:shadow-sm after:transition-[left]",
        disabled ? "cursor-not-allowed opacity-45" : "",
        on ? "bg-ink after:left-[17px]" : "bg-border2 after:left-[3px]",
      )}
    />
  );
}

type Props = { token: string };

export function NewAgentWizard({ token }: Props) {
  const router = useRouter();
  const submitLockRef = useRef(false);
  const [step, setStep] = useState<Step>(1);
  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);

  const [templateId, setTemplateId] = useState<TemplateId>("coach");
  const [name, setName] = useState(TEMPLATE_META.coach.name);
  const [desc, setDesc] = useState(TEMPLATE_META.coach.desc);
  const [systemPrompt, setSystemPrompt] = useState(TEMPLATE_META.coach.defaultSystemPrompt);

  const [stack, setStack] = useState<DraftLayer[]>([]);

  const [mergeStrategy, setMergeStrategy] = useState<"weighted" | "priority" | "all">("weighted");
  const [synthesisModel, setSynthesisModel] = useState<SynthModelValue>("smart-default");
  const [maxContextTokens, setMaxContextTokens] = useState(8000);
  const [flagContradictions, setFlagContradictions] = useState(true);
  const [logSynthesisTokens, setLogSynthesisTokens] = useState(true);

  const [selfEditing, setSelfEditing] = useState(false);
  const [seSections, setSeSections] = useState({
    user_profile: true,
    preferences: true,
    current_context: true,
    important_facts: true,
  });
  const [coreMaxTokens, setCoreMaxTokens] = useState(4000);
  const [snapshotDays, setSnapshotDays] = useState(30);
  const [seContradiction, setSeContradiction] = useState(true);
  const [seGardener, setSeGardener] = useState(true);
  const [seRestrictDelete, setSeRestrictDelete] = useState(true);
  const [seAudit, setSeAudit] = useState(true);
  const [opsPerTurn, setOpsPerTurn] = useState(20);
  const [opsPerHour, setOpsPerHour] = useState(100);

  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [agentCount, setAgentCount] = useState(0);
  const [agentCap, setAgentCap] = useState<number>(1);
  const [workspaceCanCreate, setWorkspaceCanCreate] = useState(true);
  const [workspaceMemoryTypes, setWorkspaceMemoryTypes] = useState<string[] | null>(null);
  const [workspaceReflectiveEnabled, setWorkspaceReflectiveEnabled] = useState<boolean | null>(null);

  const loadInstances = useCallback(async () => {
    if (!token) return;
    const list = await listInstances(token).catch(() => [] as MemoryInstanceDTO[]);
    setInstances(Array.isArray(list) ? list : []);
  }, [token]);

  useEffect(() => {
    void loadInstances();
  }, [loadInstances]);

  const loadAgentLimits = useCallback(async () => {
    if (!token) return;
    const ag = await listAgents(token).catch(() => []);
    const workspace = getLastAgentWorkspace();
    const isOrganization = workspace?.type === "organization";
    const billing = isOrganization ? null : await billingMeRequest(token).catch(() => null);
    setAgentCount(Array.isArray(ag) ? ag.length : 0);
    setWorkspaceCanCreate(isOrganization ? workspace.can_create : true);
    setWorkspaceMemoryTypes(isOrganization ? workspace.plan?.allowed_memory_types ?? null : null);
    setWorkspaceReflectiveEnabled(isOrganization ? workspace.plan?.reflective_enabled ?? false : null);
    const planMaxAgents = isOrganization ? workspace.plan?.max_agents : billing?.plan?.max_agents;
    setAgentCap(typeof planMaxAgents === "number" && planMaxAgents > 0 ? planMaxAgents : 1);
  }, [token]);

  useEffect(() => {
    void loadAgentLimits();
  }, [loadAgentLimits]);

  function pickStackFromTemplate(tid: TemplateId, list: MemoryInstanceDTO[]) {
    if (tid === "custom") {
      setStack([]);
      return;
    }
    const meta = TEMPLATE_META[tid];
    const picked: DraftLayer[] = [];
    const used = new Set<string>();
    for (const mt of meta.types) {
      const inst = list.find((i) => i.memory_type === mt && !used.has(i.id));
      if (inst) {
        used.add(inst.id);
        picked.push({
          instanceId: inst.id,
          name: inst.name,
          memoryType: mt,
          role: defaultRole(mt),
          enabled: true,
          weight: defaultWeightForType(mt),
        });
      }
    }
    setStack(picked);
  }

  function selectTemplate(tid: TemplateId) {
    setTemplateId(tid);
    const meta = TEMPLATE_META[tid];
    if (tid !== "custom") {
      setName(meta.name);
      setDesc(meta.desc);
      setSystemPrompt(meta.defaultSystemPrompt);
      pickStackFromTemplate(tid, instances);
    } else {
      setName("");
      setDesc("");
      setSystemPrompt("");
      setStack([]);
    }
  }

  const initialTemplateStackApplied = useRef(false);

  useEffect(() => {
    if (!instances.length || templateId === "custom") {
      if (instances.length > 0 && templateId === "custom") {
        initialTemplateStackApplied.current = true;
      }
      return;
    }
    if (initialTemplateStackApplied.current) return;
    pickStackFromTemplate(templateId, instances);
    initialTemplateStackApplied.current = true;
  }, [instances, templateId]);

  const poolItems = useMemo(() => {
    const inStack = new Set(stack.map((s) => s.instanceId));
    const typeInStack = new Set(stack.map((s) => s.memoryType.toLowerCase()));
    return instances.map((i) => {
      const mt = i.memory_type.toLowerCase();
      const added = inStack.has(i.id);
      const typeBlocked = typeInStack.has(mt) && !added;
      return { inst: i, added, typeBlocked };
    });
  }, [instances, stack]);

  function addToStack(inst: MemoryInstanceDTO) {
    const mt = inst.memory_type.toLowerCase();
    if (stack.length >= 6) return;
    if (stack.some((s) => s.instanceId === inst.id)) return;
    if (stack.some((s) => s.memoryType.toLowerCase() === mt)) return;
    setStack((prev) => [
      ...prev,
      {
        instanceId: inst.id,
        name: inst.name,
        memoryType: mt,
        role: defaultRole(mt),
        enabled: true,
        weight: defaultWeightForType(mt),
      },
    ]);
  }

  function removeFromStack(instanceId: string) {
    setStack((prev) => prev.filter((s) => s.instanceId !== instanceId));
  }

  function moveLayer(i: number, dir: -1 | 1) {
    setStack((prev) => {
      const j = i + dir;
      if (j < 0 || j >= prev.length) return prev;
      const next = [...prev];
      [next[i], next[j]] = [next[j], next[i]];
      return next;
    });
  }

  function updateLayer(instanceId: string, patch: Partial<DraftLayer>) {
    setStack((prev) => prev.map((s) => (s.instanceId === instanceId ? { ...s, ...patch } : s)));
  }

  function setWeightForId(instanceId: string, w: number) {
    setStack((prev) => prev.map((s) => (s.instanceId === instanceId ? { ...s, weight: Math.round(w * 100) / 100 } : s)));
  }

  const weightTotal = useMemo(() => stack.reduce((s, l) => s + l.weight, 0), [stack]);

  const ctxAllocation = useMemo(() => {
    const sum = stack.filter((l) => l.enabled).reduce((s, l) => s + l.weight, 0) || 1;
    return stack
      .filter((l) => l.enabled)
      .map((l) => ({
        ...l,
        share: l.weight / sum,
        tokens: Math.round(maxContextTokens * (l.weight / sum)),
      }));
  }, [stack, maxContextTokens]);

  const hasWorking = stack.some((l) => l.memoryType.toLowerCase() === "working");
  const hasEpisodic = stack.some((l) => l.memoryType.toLowerCase() === "episodic");
  const hasArchival = stack.some((l) => {
    const m = l.memoryType.toLowerCase();
    return m === "wiki" || m === "rag";
  });
  const selfEditingCapable = hasWorking && hasEpisodic && hasArchival;
  const selfEditOk = !selfEditing || selfEditingCapable;

  useEffect(() => {
    if (!selfEditingCapable) {
      setSelfEditing(false);
    }
  }, [selfEditingCapable]);

  const selfEditRequirementHints = useMemo(() => {
    if (selfEditingCapable) return [] as string[];
    const missing: string[] = [];
    if (!hasWorking) missing.push("Working (core memory)");
    if (!hasEpisodic) missing.push("Episodic (recall)");
    if (!hasArchival) missing.push("Wiki or RAG (archival)");
    return missing;
  }, [selfEditingCapable, hasWorking, hasEpisodic, hasArchival]);

  const allowedTypes = useMemo(() => new Set((workspaceMemoryTypes ?? []).map((type) => type.toLowerCase())), [workspaceMemoryTypes]);
  const hasPlanBlockedLayer = useMemo(() => workspaceMemoryTypes !== null && stack.some((layer) =>
    (allowedTypes.size > 0 && !allowedTypes.has(layer.memoryType.toLowerCase())) ||
    (layer.memoryType.toLowerCase() === "reflective" && workspaceReflectiveEnabled === false),
  ), [workspaceMemoryTypes, workspaceReflectiveEnabled, stack, allowedTypes]);

  const canContinue = useMemo(() => {
    if (step === 1) return name.trim().length > 0;
    if (step === 2) return stack.length > 0;
    if (step === 3) return selfEditOk;
    return true;
  }, [step, name, stack.length, selfEditOk]);

  const canCreate = useMemo(
    () => workspaceCanCreate && !hasPlanBlockedLayer && name.trim().length > 0 && stack.length > 0 && selfEditOk && (agentCap >= 100000 || agentCount < agentCap),
    [workspaceCanCreate, hasPlanBlockedLayer, name, stack.length, selfEditOk, agentCap, agentCount],
  );
  const reachedAgentLimit = !workspaceCanCreate || (agentCap < 100000 && agentCount >= agentCap);

  function nextStep() {
    setErr(null);
    if (step < 4) setStep((s) => ((s + 1) as Step));
  }

  function prevStep() {
    setErr(null);
    if (step > 1) setStep((s) => ((s - 1) as Step));
  }

  const layerWeightsRecord = useMemo(() => {
    const r: Record<string, number> = {};
    for (const l of stack) {
      r[l.memoryType.toLowerCase()] = l.weight;
    }
    return r;
  }, [stack]);

  const enabledSeSections = useMemo(
    () => Object.entries(seSections).filter(([, on]) => on).map(([k]) => k),
    [seSections],
  );

  const assembledSystemPromptPreview = useMemo(
    () =>
      buildAssembledSystemPromptPreview({
        base: systemPrompt,
        templateTypes: TEMPLATE_META[templateId].types,
        stackLayers: stack,
        selfEditing,
        seSectionKeys: enabledSeSections,
      }),
    [systemPrompt, templateId, stack, selfEditing, enabledSeSections],
  );

  async function submit() {
    if (!token || submitLockRef.current || busy) return;
    if (reachedAgentLimit) {
      setErr("You have reached the agent limit for your current plan. Upgrade billing to create more agents.");
      return;
    }
    submitLockRef.current = true;
    setBusy(true);
    setErr(null);
    let createdAgentId: string | null = null;
    try {
      const config: Record<string, unknown> = {
        synthesis_model: synthesisModel,
        merge_strategy: mergeStrategy,
        max_context_tokens: maxContextTokens,
        layer_weights: layerWeightsRecord,
        flag_cross_layer_contradictions: flagContradictions,
        log_synthesis_tokens: logSynthesisTokens,
        self_editing: selfEditing,
        self_editing_enabled: selfEditing,
        system_prompt: systemPrompt.trim(),
      };
      if (selfEditing) {
        config.core_memory_config = {
          sections: enabledSeSections,
          max_tokens: coreMaxTokens,
          snapshot_retention_days: snapshotDays,
        };
        config.self_editing_limits = {
          ops_per_turn: opsPerTurn,
          ops_per_hour: opsPerHour,
        };
        config.self_editing_safety = {
          contradiction_detection: seContradiction,
          gardener_review_archival_insert: seGardener,
          audit_trail: seAudit,
          rollback_enabled: false,
          restrict_archival_delete: seRestrictDelete,
        };
      }

      const agentId = await createAgent(token, name.trim(), desc.trim(), config);
      createdAgentId = agentId;
      for (let i = 0; i < stack.length; i++) {
        const layer = stack[i];
        await addAgentLayer(token, agentId, {
          instance_id: layer.instanceId,
          role: layer.role,
          priority: i + 1,
        });
        if (!layer.enabled) {
          await patchAgentLayer(token, agentId, layer.instanceId, { enabled: false });
        }
      }
      router.push(agentWorkspacePath(`/${agentId}`));
    } catch (e) {
      if (createdAgentId) {
        try {
          await deleteAgent(token, createdAgentId);
        } catch {
          // Keep UX error-first: the key issue is that layer attach failed.
        }
      }
      const rawMsg = e instanceof Error ? e.message : "Could not create agent";
      if (rawMsg.toLowerCase().includes("already assigned")) {
        setErr(
          "One of the selected instances is already attached to another agent. Detach it first or pick another instance type.",
        );
      } else {
        setErr(rawMsg);
      }
    } finally {
      setBusy(false);
      submitLockRef.current = false;
      void loadAgentLimits();
    }
  }

  const synthLabel = SYNTHESIS_MODELS.find((m) => m.value === synthesisModel)?.label ?? synthesisModel;

  return (
    <form
      className="flex min-h-0 flex-1 flex-col md:flex-row"
      onSubmit={(e) => {
        e.preventDefault();
        if (step === 4) void submit();
      }}
    >
      <aside className="w-full shrink-0 border-b border-border bg-bg px-4 py-6 md:w-[220px] md:border-b-0 md:border-r">
        <div className="mb-4 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Setup steps</div>
        <ul className="space-y-0">
          {STEP_LABELS.map((label, i) => {
            const n = (i + 1) as Step;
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
                    done ? "border border-ink bg-ink text-bg" : active ? "border-[1.5px] border-ink bg-bg2 text-ink" : "border-[1.5px] border-border2 bg-bg text-subtle",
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
                  <span className={clsx("text-[12px] leading-snug", active ? "font-medium text-ink" : done ? "text-muted" : "text-subtle")}>{label}</span>
                  <span className="mt-0.5 text-[10px] leading-snug text-subtle">{STEP_HINTS[i]}</span>
                </span>
              </li>
            );
          })}
        </ul>
      </aside>

      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex-1 overflow-y-auto px-5 py-7 md:px-8">
          {reachedAgentLimit ? (
            <div className="mb-4 rounded-lg border border-warn-border bg-warn-bg px-4 py-2 text-[12px] text-warn-text">
              Agent limit reached: {agentCount}/{agentCap}. Upgrade your plan in Billing to create more agents.
            </div>
          ) : null}
          {err ? <div className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-2 text-[12px] text-error">{err}</div> : null}

          {step === 1 ? (
            <>
              <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.07em] text-subtle">
                Step 1 · Agent
              </div>
              <h1 className="font-serif text-[18px] font-medium tracking-[-0.02em] text-ink md:text-[20px]">Name your agent</h1>
              <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-subtle">
                An Agent is a unified memory endpoint that queries multiple memory instances in parallel and synthesises a single cited
                answer. One agent, one API call — all your memory types combined.
              </p>

              <section className="mt-6">
                <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Identity</h2>
                <div className="space-y-3">
                  <div>
                    <label className="mb-1.5 block text-[12px] text-muted">Agent name</label>
                    <input
                      className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-[11px] text-[13px] text-ink outline-none focus:border-ink"
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="e.g. Coach Bot, Support Agent, Research Assistant"
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[12px] text-muted">
                      Description <span className="text-[11px] font-normal text-subtle">— shown in dashboard and API responses</span>
                    </label>
                    <textarea
                      className="min-h-[60px] w-full resize-y rounded-lg border border-border2 bg-bg px-[11px] py-2 text-[12px] leading-relaxed text-ink outline-none focus:border-ink"
                      value={desc}
                      onChange={(e) => setDesc(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="mb-1.5 block text-[12px] text-muted">
                      System prompt{" "}
                      <span className="text-[11px] font-normal text-subtle">
                        — role, tone, limits; your app sends this (plus memory blocks) on every model call
                      </span>
                    </label>
                    <textarea
                      className="min-h-[120px] w-full resize-y rounded-lg border border-border2 bg-bg px-[11px] py-2 text-[12px] leading-relaxed text-ink outline-none focus:border-ink font-mono"
                      value={systemPrompt}
                      onChange={(e) => setSystemPrompt(e.target.value)}
                      placeholder="You are … Be clear when memory does not contain an answer."
                      spellCheck={false}
                    />
                    <p className="mt-1.5 text-[11px] leading-relaxed text-subtle">
                      Memory answers &quot;what the agent knows&quot;; this field answers &quot;who the agent is and how it behaves&quot;. Stored in agent{" "}
                      <code className="font-mono text-[10px] text-muted">config.system_prompt</code> for your integration to read.
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-bg2 p-3">
                    <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Assembled preview</span>
                      <span className="text-[10px] text-subtle">
                        Placeholder XML updates when you change layers (step 2) or self-editing (step 3)
                      </span>
                    </div>
                    <pre className="max-h-[280px] overflow-auto whitespace-pre-wrap break-words rounded-md border border-border bg-bg p-3 font-mono text-[11px] leading-relaxed text-muted">
                      {assembledSystemPromptPreview}
                    </pre>
                  </div>
                </div>
              </section>

              <section className="mt-6">
                <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                  Start from a template{" "}
                  <span className="text-[10px] font-normal normal-case tracking-normal text-text3">or build custom →</span>
                </h2>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
                  {(Object.keys(TEMPLATE_META).filter((k) => k !== "custom") as TemplateId[]).map((tid) => {
                    const m = TEMPLATE_META[tid];
                    const sel = templateId === tid;
                    return (
                      <button
                        key={tid}
                        type="button"
                        onClick={() => selectTemplate(tid)}
                        className={clsx(
                          "relative rounded-xl border p-3.5 text-left transition-colors",
                          sel ? "border-2 border-ink bg-bg2" : "border border-border bg-bg hover:border-border2",
                        )}
                      >
                        {sel ? (
                          <span className="absolute right-2.5 top-2.5 flex h-4 w-4 items-center justify-center rounded-full bg-ink">
                            <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden>
                              <polyline points=".5,4 2.5,6 7.5,1.5" stroke="white" strokeWidth="1.2" strokeLinecap="round" />
                            </svg>
                          </span>
                        ) : null}
                        <div className="mb-1.5 text-[22px] leading-none">{m.emoji}</div>
                        <div className="text-[13px] font-medium text-ink">{m.title}</div>
                        <p className="mt-1 text-[11px] leading-relaxed text-subtle">{m.blurb}</p>
                        <div className="mt-2 flex flex-wrap gap-1">
                          {m.types.map((t) => {
                            const st = TYPE_STYLE[t];
                            return (
                              <span key={t} className="rounded px-1.5 py-0.5 text-[9px] font-medium" style={{ background: st.bg, color: st.col }}>
                                {capitalizeType(t)}
                              </span>
                            );
                          })}
                        </div>
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    onClick={() => selectTemplate("custom")}
                    className={clsx(
                      "flex min-h-[110px] flex-col items-center justify-center gap-1.5 rounded-xl border border-dashed p-3.5 text-center transition-colors",
                      templateId === "custom" ? "border-2 border-ink bg-bg2" : "border-border text-subtle hover:border-border2 hover:text-muted",
                    )}
                  >
                    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" className="text-current" aria-hidden>
                      <line x1="8" y1="2" x2="8" y2="14" stroke="currentColor" strokeWidth="1.3" />
                      <line x1="2" y1="8" x2="14" y2="8" stroke="currentColor" strokeWidth="1.3" />
                    </svg>
                    <div className="text-[12px] font-medium text-ink">Custom</div>
                    <div className="text-[10px] leading-snug text-subtle">Build from scratch — choose any combination</div>
                  </button>
                </div>
              </section>

              <div className="mt-5 flex gap-2 rounded-lg border border-[#c8d8f0] bg-[#f0f4fb] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#1d3a6b]">
                <span className="shrink-0 text-accent" aria-hidden>
                  ⓘ
                </span>
                <span>
                  Templates pre-configure layers with recommended roles and weights. You&apos;ll attach real instances in the next step.
                  Templates are just starting points — everything is editable.
                </span>
              </div>
            </>
          ) : null}

          {step === 2 ? (
            <>
              <div className="mb-1 text-[11px] font-medium uppercase tracking-[0.07em] text-subtle">Step 2 · Memory layers</div>
              <h1 className="text-[18px] font-medium tracking-[-0.02em] text-ink">Attach memory instances as layers</h1>
              <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-subtle">
                Each layer is one memory instance. One agent can have up to 6 layers — one of each memory type. Reorder priority with
                arrows. Assign a role to tell the agent what each layer represents.
              </p>

              <section className="mt-6">
                <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                  Your standalone instances{" "}
                  <span className="text-[10px] font-normal normal-case tracking-normal text-text3">— click to add as layer</span>
                </h2>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {poolItems.map(({ inst, added, typeBlocked }) => {
                    const st = TYPE_STYLE[inst.memory_type.toLowerCase()] ?? { bg: "#f3f2ef", col: "#888780", label: inst.memory_type };
                    const canClick = !added && !typeBlocked && stack.length < 6;
                    return (
                      <button
                        key={inst.id}
                        type="button"
                        disabled={!canClick}
                        onClick={() => addToStack(inst)}
                        className={clsx(
                          "relative rounded-lg border p-3 text-left transition-all",
                          added ? "pointer-events-none border-border opacity-40" : typeBlocked ? "cursor-not-allowed opacity-25" : "border-border hover:border-border2 hover:opacity-100",
                          !added && !typeBlocked ? "bg-bg opacity-90" : "",
                        )}
                      >
                        <div className="flex items-center gap-2">
                          <div className="flex h-[22px] w-[22px] items-center justify-center rounded-md" style={{ background: st.bg }}>
                            <span className="h-2 w-2 rounded-full" style={{ background: st.col }} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="truncate text-[12px] font-medium text-ink">{inst.name}</div>
                            <div className="text-[10px] text-subtle">{capitalizeType(inst.memory_type)}</div>
                          </div>
                        </div>
                        <span className="absolute right-2 top-2 text-[14px] text-subtle">{added ? "✓" : typeBlocked ? "—" : "+"}</span>
                      </button>
                    );
                  })}
                </div>
                <div className="mt-2 flex flex-wrap items-center gap-2 text-[12px]">
                  <Link href={instanceWorkspacePath("/new")} className="font-medium text-accent hover:underline">
                    + Create new instance first →
                  </Link>
                  <span className="text-[11px] text-subtle">or attach an existing one above</span>
                </div>
              </section>

              <section className="mt-6">
                <h2 className="mb-3 flex items-center gap-2 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">
                  Agent layer stack
                  <span className="rounded-md bg-bg2 px-1.5 py-0.5 text-[10px] font-medium normal-case tracking-normal text-subtle">
                    {stack.length} / 6
                  </span>
                </h2>
                <div className="overflow-hidden rounded-xl border border-border bg-bg">
                  {stack.length === 0 ? (
                    <div className="px-4 py-7 text-center text-[12px] text-subtle">
                      <div className="mx-auto mb-2 flex h-8 w-8 items-center justify-center rounded-lg border border-border bg-bg2">⧉</div>
                      Click an instance above to add it as a layer
                    </div>
                  ) : (
                    stack.map((layer, idx) => {
                      const st = TYPE_STYLE[layer.memoryType] ?? { bg: "#f3f2ef", col: "#888780" };
                      const roles = roleOptions(layer.memoryType);
                      return (
                        <div key={layer.instanceId} className="flex flex-wrap items-center gap-2 border-b border-border px-3 py-2.5 last:border-0 md:flex-nowrap">
                          <div className="flex shrink-0 gap-0.5 text-border2">
                            <button type="button" className="px-1 text-[12px] hover:text-ink" onClick={() => moveLayer(idx, -1)} disabled={idx === 0}>
                              ↑
                            </button>
                            <button
                              type="button"
                              className="px-1 text-[12px] hover:text-ink"
                              onClick={() => moveLayer(idx, 1)}
                              disabled={idx === stack.length - 1}
                            >
                              ↓
                            </button>
                          </div>
                          <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md" style={{ background: st.bg }}>
                            <span className="h-2 w-2 rounded-full" style={{ background: st.col }} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] font-medium text-ink">{layer.name}</div>
                            <div className="font-mono text-[10px] text-subtle">{layer.instanceId}</div>
                          </div>
                          <select
                            className="h-[26px] shrink-0 rounded-md border border-border2 bg-bg px-1.5 text-[11px] text-muted"
                            value={layer.role}
                            onChange={(e) => updateLayer(layer.instanceId, { role: e.target.value })}
                          >
                            {roles.map((r) => (
                              <option key={r} value={r}>
                                {r}
                              </option>
                            ))}
                          </select>
                          <div
                            className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full border text-[10px] font-semibold"
                            style={{ background: st.bg, color: st.col, borderColor: st.col }}
                          >
                            {idx + 1}
                          </div>
                          <SeToggle on={layer.enabled} onToggle={() => updateLayer(layer.instanceId, { enabled: !layer.enabled })} />
                          <button type="button" className="shrink-0 text-[16px] text-subtle hover:text-error" onClick={() => removeFromStack(layer.instanceId)} title="Remove">
                            ×
                          </button>
                        </div>
                      );
                    })
                  )}
                </div>
              </section>

              <div className="mt-4 flex gap-2 rounded-lg border border-border bg-bg2 px-3.5 py-2.5 text-[12px] leading-relaxed text-muted">
                <span aria-hidden>ⓘ</span>
                <span>
                  <strong className="text-ink">Rules:</strong> one instance per memory type · attaching an instance removes it from
                  standalone · detaching returns it to standalone · max 6 layers · deleting this agent does NOT delete instances.
                </span>
              </div>
            </>
          ) : null}

          {step === 3 ? (
            <>
              <div className="mb-1 text-[11px] font-medium uppercase tracking-[0.07em] text-subtle">Step 3 · Synthesis</div>
              <h1 className="text-[18px] font-medium tracking-[-0.02em] text-ink">How layers are combined</h1>
              <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-subtle">
                When a query arrives, all enabled layers are retrieved in parallel. Results are merged using the strategy you choose, then a
                smart model synthesises a single cited answer.
              </p>

              <section className="mt-6">
                <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Query pipeline</h2>
                <div className="overflow-hidden rounded-xl border border-border bg-bg">
                  {[
                    {
                      n: "1",
                      t: "Parallel retrieval",
                      d: "All enabled layers queried simultaneously with 30s timeout. A failing layer is skipped — it never breaks the whole query.",
                      tag: "errgroup · parallel · graceful degradation",
                      tagClass: "bg-[#eaf3de] text-[#3b6d11]",
                    },
                    {
                      n: "2",
                      t: "Evidence ranking",
                      d:
                        mergeStrategy === "weighted"
                          ? "Results scored by weight × relevance. Working memory always first."
                          : mergeStrategy === "priority"
                            ? "Layers consumed in priority order (1→2→3). Top-K from layer 1, remainder from layer 2, etc."
                            : "All evidence from all layers sent to synthesis without cutoff.",
                    },
                    {
                      n: "3",
                      t: "Context assembly",
                      d: "Evidence assembled into structured XML blocks per layer type. Trimmed to max context tokens (reflective trimmed first, working never).",
                    },
                    {
                      n: "4",
                      t: "Synthesis LLM call",
                      d: "Smart model generates answer. Every claim must cite its source layer. Contradictions between layers are flagged explicitly.",
                      tag: "Citations required",
                      tagClass: "bg-[#eeedfe] text-[#534ab7]",
                    },
                  ].map((row) => (
                    <div key={row.n} className="flex gap-3 border-b border-border px-3.5 py-2.5 last:border-0">
                      <div className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-bg">{row.n}</div>
                      <div>
                        <div className="text-[12px] font-medium text-ink">{row.t}</div>
                        <div className="mt-0.5 text-[11px] leading-relaxed text-subtle">{row.d}</div>
                        {row.tag ? (
                          <span className={clsx("mt-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium", row.tagClass)}>{row.tag}</span>
                        ) : null}
                      </div>
                    </div>
                  ))}
                </div>
              </section>

              <section className="mt-6">
                <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Merge strategy</h2>
                <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
                  {(
                    [
                      { id: "weighted" as const, title: "weighted", rec: true, desc: "Each layer has a weight (0–1). Evidence score multiplied by weight. Best for tuning which memory type matters most." },
                      { id: "priority" as const, title: "priority", rec: false, desc: "Layers are consumed in priority order (1→2→3…). Top-K from layer 1 first, remainder from layer 2, etc." },
                      { id: "all" as const, title: "all", rec: false, desc: "All evidence from all layers sent to synthesis without scoring cutoff. Riskier for large graphs — may exceed context limit." },
                    ] as const
                  ).map((s) => (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => setMergeStrategy(s.id)}
                      className={clsx(
                        "rounded-lg border p-3 text-left",
                        mergeStrategy === s.id ? "border-[1.5px] border-ink bg-bg2" : "border-border bg-bg hover:border-border2",
                      )}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-[13px] font-medium text-ink">{s.title}</span>
                        {s.rec ? (
                          <span className={clsx("rounded px-1.5 py-0.5 text-[9px] font-medium", mergeStrategy === s.id ? "bg-ink text-bg" : "bg-bg2 text-subtle")}>
                            recommended
                          </span>
                        ) : null}
                      </div>
                      <p className="mt-1 text-[11px] leading-relaxed text-subtle">{s.desc}</p>
                    </button>
                  ))}
                </div>

                {mergeStrategy === "weighted" ? (
                  <div className="mt-3 space-y-3">
                    <div className="rounded-xl border border-border bg-bg px-4 py-3">
                    {stack.length === 0 ? (
                      <p className="py-3 text-center text-[12px] text-subtle">Add layers in step 2 first</p>
                    ) : (
                      stack.map((l) => {
                        const st = TYPE_STYLE[l.memoryType] ?? { bg: "#f3f2ef", col: "#1a1a1a" };
                        return (
                          <div key={l.instanceId} className="mb-2.5 flex items-center gap-2 last:mb-0">
                            <div className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md" style={{ background: st.bg }}>
                              <span className="h-1.5 w-1.5 rounded-full" style={{ background: st.col }} />
                            </div>
                            <span className="min-w-[120px] max-w-[38%] truncate text-[12px] text-ink">{l.name}</span>
                            <input
                              type="range"
                              min={5}
                              max={95}
                              step={5}
                              value={Math.round(l.weight * 100)}
                              onChange={(e) => setWeightForId(l.instanceId, Number(e.target.value) / 100)}
                              className="h-1 flex-1 accent-ink"
                              style={{ accentColor: st.col }}
                            />
                            <span className="w-9 shrink-0 text-right text-[12px] font-medium">{l.weight.toFixed(2)}</span>
                          </div>
                        );
                      })
                    )}
                    <div className="mt-3 flex items-center justify-between border-t border-border pt-2.5 text-[12px]">
                      <span className="text-subtle">Total weight</span>
                      <span className={clsx("text-[14px] font-medium", weightTotal > 1.01 ? "text-error" : "text-[#3b6d11]")}>{weightTotal.toFixed(2)}</span>
                    </div>
                    </div>
                    <div className="flex gap-2 rounded-lg border border-[#c8d8f0] bg-[#f0f4fb] px-3.5 py-2.5 text-[12px] leading-relaxed text-[#1d3a6b]">
                      <span aria-hidden>ⓘ</span>
                      <span>
                        Weights don&apos;t need to sum to 1.0 — they&apos;re normalised automatically. Higher weight = that layer&apos;s
                        evidence ranks higher in the final context.
                      </span>
                    </div>
                  </div>
                ) : null}
              </section>

              <section className="mt-6">
                <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Synthesis model</h2>
                <label className="mb-1.5 block text-[12px] text-muted">
                  Model used to generate the final cited answer <span className="text-[11px] text-[#534ab7]">— smart model required</span>
                </label>
                <select
                  className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-[11px] text-[12px] outline-none focus:border-ink"
                  value={synthesisModel}
                  onChange={(e) => setSynthesisModel(e.target.value as SynthModelValue)}
                >
                  {SYNTHESIS_MODELS.map((m) => (
                    <option key={m.value} value={m.value}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </section>

              <section className="mt-6">
                <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Max context tokens</h2>
                <p className="mb-2 text-[12px] text-muted">
                  Maximum tokens assembled from all layers for each query{" "}
                  <span className="text-[11px] text-text3">— Working memory is never trimmed</span>
                </p>
                <div className="flex items-center gap-3">
                  <input
                    type="range"
                    min={2000}
                    max={16000}
                    step={1000}
                    value={maxContextTokens}
                    onChange={(e) => setMaxContextTokens(Number(e.target.value))}
                    className="h-1 flex-1 accent-ink"
                  />
                  <span className="min-w-[88px] text-right text-[13px] font-medium">{maxContextTokens.toLocaleString()} tokens</span>
                </div>
                <div className="mt-1 flex justify-between text-[10px] text-subtle">
                  <span>2K (fast)</span>
                  <span>8K (balanced)</span>
                  <span>16K (rich)</span>
                </div>
                <div className="mt-2 rounded-lg border border-border bg-bg px-3 py-2.5">
                  <div className="mb-1.5 flex justify-between text-[11px] font-medium text-muted">
                    <span>Context budget allocation</span>
                    <span className="text-subtle">{maxContextTokens.toLocaleString()} tokens</span>
                  </div>
                  <div className="flex h-10 items-end gap-0.5">
                    {ctxAllocation.map((row) => {
                      const st = TYPE_STYLE[row.memoryType] ?? { col: "#888780" };
                      const h = Math.max(8, row.share * 100);
                      return <div key={row.instanceId} className="min-w-[4px] flex-1 rounded-t-sm transition-all" style={{ height: `${h}%`, background: st.col, opacity: 0.85 }} title={`${row.name}: ~${row.tokens}`} />;
                    })}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-2 text-[10px] text-subtle">
                    {ctxAllocation.map((row) => {
                      const st = TYPE_STYLE[row.memoryType] ?? { col: "#888780", bg: "#f3f2ef" };
                      return (
                        <span key={row.instanceId} className="inline-flex items-center gap-1">
                          <span className="h-1.5 w-1.5 rounded-full" style={{ background: st.col }} />
                          {row.name} ~{row.tokens.toLocaleString()}
                        </span>
                      );
                    })}
                  </div>
                </div>
              </section>

              <section className="mt-6">
                <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Advanced</h2>
                <div className="flex items-start justify-between gap-3 border-b border-border py-2.5">
                  <div>
                    <div className="text-[13px] font-medium text-ink">Flag cross-layer contradictions</div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-subtle">
                      If one layer says X and another says not-X, the synthesis model surfaces the conflict instead of silently picking one.
                    </p>
                  </div>
                  <SeToggle on={flagContradictions} onToggle={() => setFlagContradictions((v) => !v)} />
                </div>
                <div className="flex items-start justify-between gap-3 py-2.5">
                  <div>
                    <div className="text-[13px] font-medium text-ink">Log synthesis tokens to usage_log</div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-subtle">
                      Each unified query logs synthesis tokens under <code className="rounded bg-bg2 px-1 font-mono text-[10px]">agent_query_synthesis</code> with{" "}
                      <code className="rounded bg-bg2 px-1 font-mono text-[10px]">agent_id</code>.
                    </p>
                  </div>
                  <SeToggle on={logSynthesisTokens} onToggle={() => setLogSynthesisTokens((v) => !v)} />
                </div>
              </section>

              <section className="mt-6">
                <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Self-editing mode</h2>
                <div
                  className={clsx("flex items-start justify-between gap-3", !selfEditingCapable ? "opacity-90" : "")}
                >
                  <div>
                    <div className="text-[13px] font-medium text-ink">Enable self-editing</div>
                    <p className="mt-0.5 text-[11px] leading-relaxed text-subtle">
                      The agent manages its own memory via tool calls during conversations. It reads and writes core, recall, and archival
                      memory autonomously — no developer API calls needed per turn.{" "}
                      <strong className="text-ink">
                        Requires one layer of each: Working (core), Episodic (recall), and Wiki or RAG (archival).
                      </strong>
                    </p>
                  </div>
                  <SeToggle
                    on={selfEditing}
                    disabled={!selfEditingCapable}
                    onToggle={() => setSelfEditing((v) => !v)}
                  />
                </div>
                {!selfEditingCapable && selfEditRequirementHints.length > 0 ? (
                  <p className="mt-2 text-[12px] leading-relaxed text-muted">
                    <span className="font-medium text-ink">Not available for this layer stack.</span> Add on step 2:{" "}
                    {selfEditRequirementHints.join(" · ")}.
                  </p>
                ) : null}
              </section>

              {selfEditing ? (
                <div className="mt-6 space-y-6">
                  <section>
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Memory levels mapped to your layers</h2>
                    <div className="space-y-1.5">
                      <div className="grid overflow-hidden rounded-lg border border-[#99f6e4] md:grid-cols-[110px_1fr_1fr]">
                        <div className="bg-[#f0fdfa] p-2.5 md:border-r md:border-[#99f6e4]">
                          <div className="text-[11px] font-semibold text-[#0f766e]">🔥 Core</div>
                          <div className="text-[10px] text-[#0f766e] opacity-80">Always in context</div>
                        </div>
                        <div className="border-b border-border p-2.5 md:border-b-0 md:border-r">
                          <div className="text-[11px] font-medium">
                            Working · <code className="font-mono text-[10px]">__core__</code>
                          </div>
                          <p className="mt-0.5 text-[10px] leading-snug text-subtle">
                            Up to {(coreMaxTokens / 1000).toFixed(0)}K tokens. Injected into every system prompt.
                          </p>
                        </div>
                        <div className="space-y-0.5 p-2.5 font-mono text-[10px] text-[#0f766e]">
                          <div>core_memory_read</div>
                          <div>core_memory_update</div>
                          <div>core_memory_replace</div>
                        </div>
                      </div>
                      <div className="grid overflow-hidden rounded-lg border border-border md:grid-cols-[110px_1fr_1fr]">
                        <div className="bg-[#eaf3de] p-2.5 md:border-r md:border-border">
                          <div className="text-[11px] font-semibold text-[#3b6d11]">🌡️ Recall</div>
                          <div className="text-[10px] text-[#3b6d11] opacity-80">Retrieved on demand</div>
                        </div>
                        <div className="border-b border-border p-2.5 md:border-b-0 md:border-r">
                          <div className="text-[11px] font-medium">Episodic layer</div>
                          <p className="mt-0.5 text-[10px] leading-snug text-subtle">Full conversation history. Searched when user refers to past sessions.</p>
                        </div>
                        <div className="space-y-0.5 p-2.5 font-mono text-[10px] text-[#3b6d11]">
                          <div>recall_memory_search</div>
                          <div>recall_memory_insert</div>
                        </div>
                      </div>
                      <div className="grid overflow-hidden rounded-lg border border-border md:grid-cols-[110px_1fr_1fr]">
                        <div className="bg-[#eeedfe] p-2.5 md:border-r md:border-border">
                          <div className="text-[11px] font-semibold text-[#534ab7]">🧊 Archival</div>
                          <div className="text-[10px] text-[#534ab7] opacity-80">Long-term facts</div>
                        </div>
                        <div className="border-b border-border p-2.5 md:border-b-0 md:border-r">
                          <div className="text-[11px] font-medium">Wiki or RAG layer</div>
                          <p className="mt-0.5 text-[10px] leading-snug text-subtle">
                            New inserts start as <code className="font-mono">state: weak</code> — Gardener confirms or rejects.
                          </p>
                        </div>
                        <div className="space-y-0.5 p-2.5 font-mono text-[10px] text-[#534ab7]">
                          <div>archival_memory_search</div>
                          <div>archival_memory_insert</div>
                          <div>archival_memory_update</div>
                          <div>archival_memory_delete</div>
                        </div>
                      </div>
                    </div>
                    <div className="mt-2 flex gap-2 rounded-lg border border-[#99f6e4] bg-[#f0fdfa] px-3 py-2 text-[12px] text-[#0f766e]">
                      <span aria-hidden>ⓘ</span>
                      <span>Self-editing is NOT a memory type — it&apos;s an access mode on top of your existing layers. The agent gets 9 tools.</span>
                    </div>
                  </section>

                  <section>
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Core memory sections</h2>
                    <p className="mb-2 text-[12px] text-muted">
                      Each section is independently updatable via <code className="font-mono text-[11px]">core_memory_update(section, content, reason)</code>.
                    </p>
                    {(
                      [
                        ["user_profile", "Name, role, background — who the user is"],
                        ["preferences", "Communication style, tone, things to avoid"],
                        ["current_context", "Active topic, ongoing task, what's being worked on now"],
                        ["important_facts", "Critical facts the agent deems vital across sessions"],
                      ] as const
                    ).map(([key, label]) => (
                      <div key={key} className="mb-1 flex items-center gap-2 rounded-lg bg-bg2 px-3 py-2">
                        <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#0f766e]" />
                        <span className="min-w-[120px] font-mono text-[12px] text-[#0f766e]">{key}</span>
                        <span className="flex-1 text-[11px] text-subtle">{label}</span>
                        <SeToggle on={seSections[key as keyof typeof seSections]} onToggle={() => setSeSections((p) => ({ ...p, [key]: !p[key as keyof typeof p] }))} />
                      </div>
                    ))}
                  </section>

                  <section>
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Core memory size &amp; snapshots</h2>
                    <label className="mb-1.5 block text-[12px] text-muted">
                      Max core memory tokens <span className="text-[11px] text-text3">— injected into every system prompt call</span>
                    </label>
                    <div className="flex items-center gap-3">
                      <input
                        type="range"
                        min={500}
                        max={8000}
                        step={500}
                        value={coreMaxTokens}
                        onChange={(e) => setCoreMaxTokens(Number(e.target.value))}
                        className="h-1 flex-1 accent-[#0f766e]"
                      />
                      <span className="min-w-[88px] text-right text-[13px] font-medium text-[#0f766e]">{coreMaxTokens.toLocaleString()} tokens</span>
                    </div>
                    <div className="mt-1 flex justify-between text-[10px] text-subtle">
                      <span>500</span>
                      <span>4K (rec.)</span>
                      <span>8K</span>
                    </div>
                    <div className="mt-3">
                      <label className="mb-1.5 block text-[12px] text-muted">
                        Snapshot retention <span className="text-[11px] text-text3">— for rollback if the agent corrupts core memory</span>
                      </label>
                      <select
                        className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-[11px] text-[12px]"
                        value={snapshotDays}
                        onChange={(e) => setSnapshotDays(Number(e.target.value))}
                      >
                        {SNAPSHOT_OPTS.map((o) => (
                          <option key={o.value} value={o.value}>
                            {o.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </section>

                  <section>
                    <h2 className="mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Rate limits &amp; safety</h2>
                    <div className="flex items-start justify-between gap-3 border-b border-border py-2">
                      <div>
                        <div className="text-[13px] font-medium text-ink">Contradiction detection</div>
                        <p className="text-[11px] text-subtle">On writes, check for conflicts with existing memory.</p>
                      </div>
                      <SeToggle on={seContradiction} onToggle={() => setSeContradiction((v) => !v)} />
                    </div>
                    <div className="flex items-start justify-between gap-3 border-b border-border py-2">
                      <div>
                        <div className="text-[13px] font-medium text-ink">Archival inserts → Gardener review</div>
                        <p className="text-[11px] text-subtle">
                          All <code className="font-mono text-[10px]">archival_memory_insert</code> calls create weak concepts until triage.
                        </p>
                      </div>
                      <SeToggle on={seGardener} onToggle={() => setSeGardener((v) => !v)} />
                    </div>
                    <div className="flex items-start justify-between gap-3 border-b border-border py-2">
                      <div>
                        <div className="text-[13px] font-medium text-ink">Restrict archival_memory_delete</div>
                        <p className="text-[11px] text-subtle">Disable the delete tool unless you trust the agent to remove archival facts.</p>
                      </div>
                      <SeToggle on={seRestrictDelete} onToggle={() => setSeRestrictDelete((v) => !v)} />
                    </div>
                    <div className="flex items-start justify-between gap-3 py-2">
                      <div>
                        <div className="text-[13px] font-medium text-ink">Full audit trail</div>
                        <p className="text-[11px] text-subtle">
                          Every tool call logged with <code className="font-mono text-[10px]">actor: &quot;self_edit&quot;</code>.
                        </p>
                      </div>
                      <SeToggle on={seAudit} onToggle={() => setSeAudit((v) => !v)} />
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="text-[12px] text-muted">Max ops per turn</label>
                        <div className="mt-1 flex items-center gap-2">
                          <input type="range" min={5} max={50} value={opsPerTurn} onChange={(e) => setOpsPerTurn(Number(e.target.value))} className="h-1 flex-1 accent-[#0f766e]" />
                          <span className="w-6 text-[13px] font-medium text-[#0f766e]">{opsPerTurn}</span>
                        </div>
                      </div>
                      <div>
                        <label className="text-[12px] text-muted">Max ops per hour</label>
                        <div className="mt-1 flex items-center gap-2">
                          <input type="range" min={20} max={500} value={opsPerHour} onChange={(e) => setOpsPerHour(Number(e.target.value))} className="h-1 flex-1 accent-[#0f766e]" />
                          <span className="w-8 text-[13px] font-medium text-[#0f766e]">{opsPerHour}</span>
                        </div>
                      </div>
                    </div>
                  </section>
                </div>
              ) : null}
            </>
          ) : null}

          {step === 4 ? (
            <>
              <div className="mb-1 text-[11px] font-medium uppercase tracking-[0.07em] text-subtle">Step 4 · Confirm</div>
              <h1 className="text-[18px] font-medium tracking-[-0.02em] text-ink">Review and create agent</h1>
              <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-subtle">
                Your agent will be live immediately. Layers can be attached, detached, or reweighted at any time without recreating the agent.
              </p>

              <div className="mt-6 overflow-hidden rounded-xl border border-border bg-bg">
                <div className="flex gap-3 border-b border-border px-4 py-3.5">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-bg2">🔗</div>
                  <div>
                    <div className="text-[15px] font-medium text-ink">{name.trim() || "Untitled agent"}</div>
                    <div className="text-[11px] text-subtle">Agent · Unified memory endpoint</div>
                  </div>
                </div>
                <div className="border-b border-border px-4 py-3.5">
                  <div className="mb-2 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">
                    Memory layers ({stack.length} layers)
                  </div>
                  <div className="space-y-2">
                    {stack.map((l, i) => {
                      const st = TYPE_STYLE[l.memoryType] ?? { bg: "#f3f2ef", col: "#888780" };
                      return (
                        <div key={l.instanceId} className="flex items-center gap-2 border-b border-border pb-2 last:border-0 last:pb-0">
                          <div className="flex h-6 w-6 items-center justify-center rounded-md" style={{ background: st.bg }}>
                            <span className="h-1.5 w-1.5 rounded-full" style={{ background: st.col }} />
                          </div>
                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] font-medium">
                              {i + 1}. {l.name}
                            </div>
                            <div className="text-[10px] text-subtle">
                              Type: {capitalizeType(l.memoryType)} · Purpose: {l.role} · Weight: {l.weight.toFixed(2)}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
                <div className="border-b border-border px-4 py-3.5">
                  <div className="mb-2 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">System prompt</div>
                  <p className="text-[12px] leading-relaxed text-muted whitespace-pre-wrap">
                    {systemPrompt.trim() ? systemPrompt.trim() : "— (empty — your app can still build a prompt in code)"}
                  </p>
                </div>
                <div className="divide-y divide-border">
                  <div className="flex justify-between gap-3 px-4 py-2.5 text-[12px]">
                    <span className="text-subtle">Merge strategy</span>
                    <span className="font-medium">{mergeStrategy}</span>
                  </div>
                  <div className="flex justify-between gap-3 px-4 py-2.5 text-[12px]">
                    <span className="text-subtle">Synthesis model</span>
                    <span className="max-w-[55%] text-right font-medium">{synthLabel}</span>
                  </div>
                  <div className="flex justify-between gap-3 px-4 py-2.5 text-[12px]">
                    <span className="text-subtle">Max context tokens</span>
                    <span className="font-medium">{maxContextTokens.toLocaleString()} tokens</span>
                  </div>
                  <div className="flex justify-between gap-3 px-4 py-2.5 text-[12px]">
                    <span className="text-subtle">Contradiction flagging</span>
                    <span className="font-medium">{flagContradictions ? "Enabled" : "Disabled"}</span>
                  </div>
                  {selfEditing ? (
                    <div className="flex justify-between gap-3 px-4 py-2.5 text-[12px]">
                      <span className="text-subtle">Self-editing mode</span>
                      <span className="max-w-[58%] text-right font-medium">
                        Enabled · core {coreMaxTokens.toLocaleString()} tokens · {snapshotDays} snapshots · {opsPerTurn} ops/turn · archival_delete{" "}
                        {seRestrictDelete ? "off" : "on"}
                      </span>
                    </div>
                  ) : null}
                </div>
              </div>

              <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-bg2 px-4 py-3">
                <div>
                  <div className="text-[13px] font-medium text-ink">Estimated cost per unified query</div>
                  <p className="mt-0.5 text-[12px] text-subtle">Retrieval from each layer + synthesis call. No extra charge for the agent shell.</p>
                </div>
                <div className="text-right">
                  <div className="text-[18px] font-medium">~$0.04</div>
                  <div className="text-[12px] text-subtle">/query</div>
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-border bg-bg px-4 py-3.5">
                <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Quick API reference</div>
                <pre className="overflow-x-auto rounded-lg bg-bg2 p-3 font-mono text-[11px] leading-relaxed text-muted">
{`# Unified query
POST /api/v1/agents/:agent_id/query
{ "query": "...", "user_id": "...", "session_id": "...", "top_k": 10 }

# Ingest to a layer
POST /api/v1/agents/:agent_id/ingest
{ "target_memory_type": "episodic", "text": "..." }

# Agent health (aggregated)
GET /api/v1/agents/:agent_id/health`}
                </pre>
              </div>

              <div className="mt-4 rounded-xl border border-border bg-bg px-4 py-3.5">
                <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">After creation</div>
                <ol className="space-y-2 text-[12px] text-muted">
                  <li className="flex gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-bg">1</span>
                    <span>
                      <strong className="text-ink">Test in playground.</strong> Verify citations span the right layers.
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-bg">2</span>
                    <span>
                      <strong className="text-ink">Ingest</strong> using <code className="font-mono text-[10px]">target_memory_type</code>. Auto-routing is planned.
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-bg">3</span>
                    <span>
                      <strong className="text-ink">Tune weights</strong> from agent settings after real traffic.
                    </span>
                  </li>
                  <li className="flex gap-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-ink text-[10px] font-semibold text-bg">4</span>
                    <span>
                      <strong className="text-ink">Webhooks</strong> for <code className="font-mono text-[10px]">agent.query.completed</code> and related events.
                    </span>
                  </li>
                </ol>
              </div>
            </>
          ) : null}
        </div>

        <footer className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-border bg-bg px-5 py-3.5 md:px-8">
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
                className="rounded-lg bg-ink px-[18px] py-2 text-[13px] font-medium text-bg hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                Continue →
              </button>
            ) : (
              <button
                type="submit"
                disabled={busy || !canCreate}
                className="rounded-lg bg-ink px-[18px] py-2 text-[13px] font-medium text-bg hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-45"
              >
                {busy ? "Creating…" : "Create agent ✓"}
              </button>
            )}
          </div>
        </footer>
      </div>
    </form>
  );
}
