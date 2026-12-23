"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import clsx from "clsx";

import { AgentChatWorkspace } from "@/components/agents/AgentChatWorkspace";
import { AgentConversationsTab } from "@/components/agents/AgentConversationsTab";
import { AgentCoreMemoryTab } from "@/components/agents/AgentCoreMemoryTab";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { MEMORY_INSTANCE_PILL_SPECS, MemoryTypePillsRow } from "@/components/instances/MemoryTypePillsRow";
import {
  addAgentLayer,
  agentWorkspacePath,
  agentQuery,
  agentSnapshotFreshness,
  agentSnapshotHistory,
  agentSnapshotList,
  agentSnapshotRefresh,
  agentSnapshotRollback,
  deleteAgent,
  fetchAgentContext,
  getAgent,
  getAgentHealth,
  getLastAgentWorkspace,
  listAgents,
  listInstances,
  patchAgent,
  patchAgentLayer,
  removeAgentLayer,
  type AgentContextDTO,
  type AgentDTO,
  type AgentHealthDTO,
  type AgentHealthLayerDTO,
  type AgentLayerDTO,
  type AgentSnapshotDTO,
  type MemoryInstanceDTO,
  type MeUser,
  type SnapshotHistoryRowDTO,
} from "@/lib/api";
import { getToken } from "@/lib/token";

type TabId =
  | "playground"
  | "chat"
  | "conversations"
  | "context"
  | "snapshots"
  | "layers"
  | "core-memory"
  | "health"
  | "settings";

type QueryLayerRow = {
  instance_id: string;
  memory_type: string;
  role: string;
  message?: string;
  error?: string;
  tokens_used?: number;
  retrieval_score?: number;
  layer_synthesized?: boolean;
};

type QueryResult = {
  message: string;
  layers: QueryLayerRow[];
  layers_used: string[];
  layers_skipped: string[];
  tokens_used: number;
  merge_strategy?: string;
  synthesized?: boolean;
  synthesis_model?: string;
  max_context_tokens?: number;
};

function memoryDot(mt: string): { col: string; bg: string } {
  const s = MEMORY_INSTANCE_PILL_SPECS.find((p) => p.id === mt.toLowerCase());
  if (s) return { col: s.col, bg: s.bg };
  return { col: "#888780", bg: "#f3f2ef" };
}

function formatAgentDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return "—";
  }
}

function synthesisModelLabel(agent: AgentDTO): string {
  const c = agent.config ?? {};
  const raw = (c.synthesis_model as string) || (c.synthesisModel as string) || "";
  if (raw.startsWith("smart-")) {
    return "Smart synthesis model";
  }
  if (raw) return raw;
  return "claude-sonnet-4";
}

function mergeStrategyLabel(agent: AgentDTO): string {
  const m = (agent.config?.merge_strategy as string) || "weighted";
  return `${m} strategy`;
}

function parseQueryPayload(data: unknown): QueryResult | null {
  if (!data || typeof data !== "object") return null;
  const o = data as Record<string, unknown>;
  const layersRaw = o.layers;
  const layers: QueryLayerRow[] = Array.isArray(layersRaw)
    ? (layersRaw as unknown[]).map((row) => {
        const r = row as Record<string, unknown>;
        return {
          instance_id: String(r.instance_id ?? ""),
          memory_type: String(r.memory_type ?? ""),
          role: String(r.role ?? ""),
          message: typeof r.message === "string" ? r.message : undefined,
          error: typeof r.error === "string" ? r.error : undefined,
          tokens_used: typeof r.tokens_used === "number" ? r.tokens_used : undefined,
          retrieval_score: typeof r.retrieval_score === "number" ? r.retrieval_score : undefined,
          layer_synthesized: typeof r.layer_synthesized === "boolean" ? r.layer_synthesized : undefined,
        };
      })
    : [];
  return {
    message: typeof o.message === "string" ? o.message : "",
    layers,
    layers_used: Array.isArray(o.layers_used) ? (o.layers_used as string[]) : [],
    layers_skipped: Array.isArray(o.layers_skipped) ? (o.layers_skipped as string[]) : [],
    tokens_used: typeof o.tokens_used === "number" ? o.tokens_used : 0,
    merge_strategy: typeof o.merge_strategy === "string" ? o.merge_strategy : undefined,
    synthesized: typeof o.synthesized === "boolean" ? o.synthesized : undefined,
    synthesis_model: typeof o.synthesis_model === "string" ? o.synthesis_model : undefined,
    max_context_tokens: typeof o.max_context_tokens === "number" ? o.max_context_tokens : undefined,
  };
}

/** Color token for citation tags in unified answer text. */
function citationClass(tag: string): string {
  const t = tag.toLowerCase();
  if (t.includes("rag")) return "text-[#185fa5] font-mono text-[11px]";
  if (t.includes("wiki")) return "text-[#534ab7] font-mono text-[11px]";
  if (t.includes("ep") || t.includes("episodic")) return "text-[#3b6d11] font-mono text-[11px]";
  if (t.includes("working")) return "text-[#854f0b] font-mono text-[11px]";
  if (t.includes("ref") || t.includes("reflective")) return "text-[#993556] font-mono text-[11px]";
  return "text-accent font-mono text-[11px]";
}

function renderRichMessage(text: string): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /(\[[^\]]+\])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      parts.push(
        <span key={`t-${key++}`}>{text.slice(last, m.index)}</span>,
      );
    }
    const token = m[1];
    parts.push(
      <span key={`c-${key++}`} className={citationClass(token)}>
        {token}
      </span>,
    );
    last = m.index + token.length;
  }
  if (last < text.length) {
    parts.push(<span key={`t-${key++}`}>{text.slice(last)}</span>);
  }
  return parts.length ? parts : [text];
}

function impactLabel(v: string): string {
  const s = v.toLowerCase();
  if (s === "high") return "High influence";
  if (s === "medium") return "Medium influence";
  if (s === "low") return "Low influence";
  return "No influence";
}

function impactClass(v: string): string {
  const s = v.toLowerCase();
  if (s === "high") return "text-[#3b6d11]";
  if (s === "medium") return "text-[#185fa5]";
  if (s === "low") return "text-[#854f0b]";
  return "text-subtle";
}

function prettyMemoryName(mt: string): string {
  if (!mt) return "Memory";
  const s = mt.toLowerCase();
  if (s === "rag") return "RAG";
  if (s === "wiki") return "Wiki";
  if (s === "working") return "Working";
  if (s === "episodic") return "Episodic";
  if (s === "graph") return "Graph";
  if (s === "reflective") return "Reflective";
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function LayerToggle({
  on,
  disabled,
  onToggle,
}: {
  on: boolean;
  disabled?: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={onToggle}
      className={clsx(
        "relative h-[22px] w-[38px] shrink-0 rounded-full transition-colors disabled:opacity-50",
        on ? "bg-[#639922]" : "bg-border2",
      )}
    >
      <span
        className={clsx(
          "absolute top-[3px] h-4 w-4 rounded-full bg-bg shadow-sm transition-[left]",
          on ? "left-[18px]" : "left-[3px]",
        )}
      />
    </button>
  );
}

type Props = {
  user: MeUser;
  agentId: string;
  onLogout: () => void;
};

export function AgentInstanceView({ user, agentId, onLogout }: Props) {
  const router = useRouter();
  const searchParams = useSearchParams();
  const token = getToken() ?? "";

  const [planLabel, setPlanLabel] = useState("Free plan");
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);
  const [canManageWorkspace, setCanManageWorkspace] = useState(false);

  const [agent, setAgent] = useState<AgentDTO | null>(null);
  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);
  const [tab, setTab] = useState<TabId>("playground");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [q, setQ] = useState("What techniques have we discussed for managing stress?");
  const [userScope, setUserScope] = useState("");
  const [sessionScope, setSessionScope] = useState("");
  const [lastQuery, setLastQuery] = useState<QueryResult | null>(null);

  const [memoryScopeUser, setMemoryScopeUser] = useState("");
  const [memoryScopeSession, setMemoryScopeSession] = useState("");
  const [ctxResult, setCtxResult] = useState<AgentContextDTO | null>(null);
  const [ctxBusy, setCtxBusy] = useState(false);
  const [snapshots, setSnapshots] = useState<AgentSnapshotDTO[]>([]);
  const [snapBusy, setSnapBusy] = useState(false);
  const [selectedSnap, setSelectedSnap] = useState<AgentSnapshotDTO | null>(null);
  const [snapHistory, setSnapHistory] = useState<SnapshotHistoryRowDTO[] | null>(null);
  const [snapFresh, setSnapFresh] = useState<string | null>(null);
  const [rollbackVer, setRollbackVer] = useState("");

  useEffect(() => {
    const raw = (searchParams.get("tab") || "").toLowerCase();
    const allowed: TabId[] = [
      "playground",
      "chat",
      "conversations",
      "layers",
      "core-memory",
      "context",
      "snapshots",
      "health",
      "settings",
    ];
    if (allowed.includes(raw as TabId)) {
      setTab(raw as TabId);
    }
  }, [searchParams]);

  const navigateAgentTab = useCallback((t: TabId, opts?: { user_id?: string; session_id?: string }) => {
    if (opts?.user_id != null) setMemoryScopeUser(opts.user_id);
    if (opts?.session_id != null) setMemoryScopeSession(opts.session_id);
    setTab(t);
  }, []);

  const [attachId, setAttachId] = useState("");
  const [attachRole, setAttachRole] = useState("knowledge_base");
  const [attachPriority, setAttachPriority] = useState(1);

  const [layerWeights, setLayerWeights] = useState<Record<string, number>>({});
  const [agentHealth, setAgentHealth] = useState<AgentHealthDTO | null>(null);

  const load = useCallback(async () => {
    if (!token || !agentId) return;
    const [ag, inst, health] = await Promise.all([
      getAgent(token, agentId),
      listInstances(token).catch(() => [] as MemoryInstanceDTO[]),
      getAgentHealth(token, agentId).catch(() => null),
    ]);
    setAgent(ag);
    setInstances(inst);
    setAgentHealth(health);

    const cfg = (ag.config ?? {}) as Record<string, unknown>;
    const lw = cfg.layer_weights;
    if (lw && typeof lw === "object" && !Array.isArray(lw)) {
      const next: Record<string, number> = {};
      for (const [k, v] of Object.entries(lw as Record<string, unknown>)) {
        if (typeof v === "number") next[k.toLowerCase()] = v;
      }
      setLayerWeights(next);
    } else {
      setLayerWeights({});
    }
  }, [token, agentId]);

  useEffect(() => {
    if (!token) return;
    void (async () => {
      const [ic, ag] = await Promise.all([
        listInstances(token).catch(() => [] as MemoryInstanceDTO[]),
        listAgents(token).catch(() => [] as AgentDTO[]),
      ]);
      setInstanceCount(Array.isArray(ic) ? ic.length : 0);
      setAgentCount(Array.isArray(ag) ? ag.length : 0);
      const workspace = getLastAgentWorkspace();
      setCanManageWorkspace(workspace?.type === "organization" ? workspace.can_manage : true);
      if (workspace?.type === "organization") {
        setPlanLabel(workspace.plan_name ? `${workspace.plan_name} plan` : "Organization");
      }
    })();
  }, [token]);

  useEffect(() => {
    setErr(null);
    load().catch(() => setErr("Could not load agent"));
  }, [load]);

  const sortedLayers = useMemo(() => {
    const ly = agent?.layers ?? [];
    return [...ly].sort((a, b) => a.priority - b.priority);
  }, [agent?.layers]);

  const healthByInstance = useMemo(() => {
    const m = new Map<string, AgentHealthLayerDTO>();
    if (!agentHealth?.layers) return m;
    for (const h of agentHealth.layers) {
      m.set(h.instance_id, h);
    }
    return m;
  }, [agentHealth]);

  const avgLayerHealthScore = useMemo(() => {
    if (!agentHealth?.layers?.length) return null;
    const vals = agentHealth.layers
      .filter((l) => l.enabled && l.ok && typeof l.score === "number")
      .map((l) => l.score as number);
    if (!vals.length) return null;
    return vals.reduce((a, b) => a + b, 0) / vals.length;
  }, [agentHealth]);

  const defaultWeightForLayer = useCallback(
    (mt: string) => {
      const key = mt.toLowerCase();
      if (layerWeights[key] != null) return layerWeights[key];
      const n = Math.max(1, sortedLayers.filter((l) => l.enabled).length);
      return Math.round((1 / n) * 100) / 100;
    },
    [layerWeights, sortedLayers],
  );

  async function persistWeights(next: Record<string, number>) {
    if (!token || !agent || !canManageWorkspace) return;
    setLayerWeights(next);
    try {
      await patchAgent(token, agent.id, {
        config: { layer_weights: next },
      });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save weights");
    }
  }

  function setWeightForMemoryType(mt: string, v: number) {
    const key = mt.toLowerCase();
    persistWeights({ ...layerWeights, [key]: Math.round(v * 100) / 100 });
  }

  async function toggleLayer(layer: AgentLayerDTO, enabled: boolean) {
    if (!token || !agent) return;
    setBusy(true);
    setErr(null);
    try {
      await patchAgentLayer(token, agent.id, layer.instance_id, { enabled });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Update failed");
    } finally {
      setBusy(false);
    }
  }

  async function detachLayer(iid: string) {
    if (!token || !agent || !window.confirm("Detach this instance from the agent?")) return;
    setBusy(true);
    setErr(null);
    try {
      await removeAgentLayer(token, agent.id, iid);
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Detach failed");
    } finally {
      setBusy(false);
    }
  }

  async function attachLayer() {
    if (!token || !agent || !attachId) return;
    setBusy(true);
    setErr(null);
    try {
      await addAgentLayer(token, agent.id, {
        instance_id: attachId,
        role: attachRole,
        priority: attachPriority,
      });
      setAttachId("");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Attach failed");
    } finally {
      setBusy(false);
    }
  }

  async function runQuery() {
    if (!token || !agent || !q.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      const raw = await agentQuery(token, agent.id, {
        query: q,
        top_k: 5,
        user_id: userScope.trim() || undefined,
        session_id: sessionScope.trim() || undefined,
      });
      setLastQuery(parseQueryPayload(raw));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Query failed");
      setLastQuery(null);
    } finally {
      setBusy(false);
    }
  }

  async function loadLiveContext() {
    if (!token || !agent) return;
    const u = memoryScopeUser.trim();
    if (!u) {
      setErr("user_id is required to build context");
      return;
    }
    setCtxBusy(true);
    setErr(null);
    try {
      const r = await fetchAgentContext(token, agent.id, {
        user_id: u,
        session_id: memoryScopeSession.trim() || undefined,
      });
      setCtxResult(r);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Context failed");
      setCtxResult(null);
    } finally {
      setCtxBusy(false);
    }
  }

  async function refreshSnapshotsList() {
    if (!token || !agent) return;
    setSnapBusy(true);
    setErr(null);
    try {
      const list = await agentSnapshotList(token, agent.id);
      setSnapshots(list);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load snapshots");
    } finally {
      setSnapBusy(false);
    }
  }

  async function refreshSnapshotNow() {
    if (!token || !agent) return;
    const u = memoryScopeUser.trim();
    if (!u) {
      setErr("user_id is required for snapshots");
      return;
    }
    setSnapBusy(true);
    setErr(null);
    try {
      const snap = await agentSnapshotRefresh(token, agent.id, {
        user_id: u,
        session_id: memoryScopeSession.trim() || undefined,
      });
      setSelectedSnap(snap);
      await refreshSnapshotsList();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Snapshot refresh failed");
    } finally {
      setSnapBusy(false);
    }
  }

  async function loadSnapshotHistory(snapId: string) {
    if (!token) return;
    try {
      const h = await agentSnapshotHistory(token, snapId);
      setSnapHistory(h);
    } catch {
      setSnapHistory([]);
    }
  }

  async function checkSnapshotFresh(snapId: string) {
    if (!token) return;
    try {
      const f = await agentSnapshotFreshness(token, snapId, 300);
      setSnapFresh(f.is_fresh ? `Fresh (age ${f.age_seconds}s / max ${f.max_age_seconds}s)` : `Stale (age ${f.age_seconds}s)`);
    } catch {
      setSnapFresh("Could not check freshness");
    }
  }

  async function runSnapshotRollback(snapId: string) {
    if (!token) return;
    const v = Number(rollbackVer);
    if (!v || v < 1) {
      setErr("Enter a positive version to roll back to");
      return;
    }
    setSnapBusy(true);
    setErr(null);
    try {
      const s = await agentSnapshotRollback(token, snapId, { version: v });
      setSelectedSnap(s);
      await refreshSnapshotsList();
      await loadSnapshotHistory(snapId);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Rollback failed");
    } finally {
      setSnapBusy(false);
    }
  }

  useEffect(() => {
    if (tab !== "snapshots" || !token || !agent) return;
    let cancelled = false;
    setSnapBusy(true);
    agentSnapshotList(token, agent.id)
      .then((list) => {
        if (!cancelled) setSnapshots(list);
      })
      .catch((e) => {
        if (!cancelled) setErr(e instanceof Error ? e.message : "Could not load snapshots");
      })
      .finally(() => {
        if (!cancelled) setSnapBusy(false);
      });
    return () => {
      cancelled = true;
    };
  }, [tab, token, agent]);

  async function setAgentPaused(paused: boolean) {
    if (!token || !agent || !canManageWorkspace) return;
    setBusy(true);
    setErr(null);
    try {
      await patchAgent(token, agent.id, { status: paused ? "paused" : "active" });
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update status");
    } finally {
      setBusy(false);
    }
  }

  async function removeAgent() {
    if (!token || !agent || !canManageWorkspace) return;
    if (!window.confirm("Delete this agent permanently? Memory instances stay as standalone.")) return;
    setBusy(true);
    try {
      await deleteAgent(token, agent.id);
      router.push(agentWorkspacePath());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  const pausedCount = sortedLayers.filter((l) => !l.enabled).length;
  const isAgentPaused = agent?.status === "paused";

  const queryLayerMap = useMemo(() => {
    const m = new Map<string, QueryLayerRow>();
    lastQuery?.layers.forEach((row) => m.set(row.instance_id, row));
    return m;
  }, [lastQuery]);

  const attachCandidates = useMemo(() => {
    const usedIds = new Set(sortedLayers.map((l) => l.instance_id));
    const usedTypes = new Set(sortedLayers.map((l) => l.memory_type.toLowerCase()));
    return instances.filter((i) => !usedIds.has(i.id) && !usedTypes.has(i.memory_type.toLowerCase()));
  }, [instances, sortedLayers]);

  if (!agent) {
    return (
      <div className="min-h-screen bg-bg3 pl-[220px]">
        <DashboardSidebar
          userEmail={user.email}
          planLabel={planLabel}
          instanceCount={instanceCount}
          agentCount={agentCount}
          isSuperadmin={user.role === "superadmin"}
          onLogout={onLogout}
        />
        <div className="flex min-h-screen items-center justify-center">
          <p className="text-[13px] text-muted">{err ?? "Loading…"}</p>
        </div>
      </div>
    );
  }

  const selfEditingEnabled = Boolean(
    agent?.config?.self_editing ?? agent?.config?.self_editing_enabled,
  );

  const tabs: { id: TabId; label: string }[] = [
    { id: "playground", label: "Playground" },
    { id: "chat", label: "Chat" },
    { id: "conversations", label: "Conversations" },
    { id: "layers", label: "Layers" },
    { id: "core-memory", label: "Core memory" },
    { id: "context", label: "Context" },
    { id: "snapshots", label: "Snapshots" },
    { id: "health", label: "Health" },
    { id: "settings", label: "Settings" },
  ];
  const agentListPath = agentWorkspacePath();

  return (
    <div className="min-h-screen bg-bg3 pl-[220px]">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instanceCount}
        agentCount={agentCount}
        isSuperadmin={user.role === "superadmin"}
        onLogout={onLogout}
      />

      <div className="flex min-h-screen flex-col">
        <div className="border-b border-border bg-bg px-7 py-3">
          <MemoryTypePillsRow activeId="agent" />
        </div>

        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-bg px-7 py-4">
          <div className="text-[12px] text-muted">
            <Link href={agentListPath} className="hover:text-ink">
              Agents
            </Link>
            <span className="mx-1 text-border2">›</span>
            <span className="font-medium text-ink">{agent.name}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <span
              className={clsx(
                "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium",
                isAgentPaused
                  ? "border-border2 bg-bg2 text-subtle"
                  : "border-[#c5deb0] bg-[#eaf3de] text-[#3b6d11]",
              )}
            >
              <span
                className={clsx("h-1.5 w-1.5 rounded-full", isAgentPaused ? "bg-text3" : "bg-[#639922]")}
                aria-hidden
              />
              {isAgentPaused ? "Paused" : "Active"}
            </span>
            <button
              type="button"
              onClick={() => setTab("core-memory")}
              className={clsx(
                "rounded-lg border px-3 py-1.5 text-[12px] font-medium",
                tab === "core-memory"
                  ? "border-ink bg-bg2 text-ink"
                  : "border-border2 bg-bg text-ink hover:bg-bg2",
              )}
            >
              Core memory
            </button>
            {canManageWorkspace ? <button
              type="button"
              onClick={() => setTab("settings")}
              className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
            >
              Settings
            </button> : null}
            <button
              type="button"
              onClick={() => {
                setTab("playground");
                requestAnimationFrame(() => document.getElementById("unified-query-input")?.focus());
              }}
              className="rounded-lg bg-ink px-3.5 py-1.5 text-[12px] font-medium text-bg hover:opacity-90"
            >
              Unified query
            </button>
          </div>
        </header>

        {tab !== "core-memory" ? (
          <div className="grid grid-cols-2 gap-4 border-b border-border bg-bg px-4 py-6 sm:grid-cols-3 md:grid-cols-5 md:gap-0 md:divide-x md:divide-border md:px-0 lg:px-0">
            {[
              {
                value: String(sortedLayers.length),
                label: "LAYERS",
                sub: `${pausedCount} paused`,
              },
              {
                value: agentHealth != null ? String(agentHealth.queries_last_7d) : "—",
                label: "QUERIES/7D",
                sub: "unified POST /query",
              },
              {
                value: avgLayerHealthScore != null ? avgLayerHealthScore.toFixed(2) : "—",
                label: "LAYER HEALTH",
                sub: "avg score",
              },
              {
                value: lastQuery?.tokens_used != null && lastQuery.tokens_used > 0 ? String(lastQuery.tokens_used) : "—",
                label: "LAST QUERY",
                sub: "tokens",
              },
              {
                value: lastQuery?.synthesized ? "yes" : lastQuery ? "no" : "—",
                label: "SYNTHESIS",
                sub: lastQuery?.synthesis_model ? String(lastQuery.synthesis_model).slice(0, 24) : "final pass",
              },
            ].map((k) => (
              <div
                key={k.label}
                className="flex flex-col items-center justify-center px-3 text-center md:border-0 md:py-1"
              >
                <div className="flex flex-wrap items-baseline justify-center gap-x-1.5">
                  <span className="text-[22px] font-semibold leading-none tracking-[-0.02em] text-ink">{k.value}</span>
                  <span className="text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">{k.label}</span>
                </div>
                <div className="mt-1.5 text-[11px] text-subtle">{k.sub}</div>
              </div>
            ))}
          </div>
        ) : null}

        <div className="border-b border-border bg-bg px-7">
          <nav className="-mb-px flex gap-8 overflow-x-auto">
            {tabs.filter((t) => canManageWorkspace || t.id !== "settings").map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={clsx(
                  "shrink-0 border-b-2 py-3 text-[13px] transition-colors",
                  tab === t.id ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink",
                )}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>

        <div
          className={clsx(
            "flex min-h-0 flex-1 flex-col",
            tab === "chat" || tab === "conversations" ? "bg-bg3" : "px-5 py-7 md:px-7",
          )}
        >
          {err ? (
            <div className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-2 text-[12px] text-error">{err}</div>
          ) : null}

          {tab === "core-memory" ? (
            <AgentCoreMemoryTab token={token} agentId={agent.id} canManage={canManageWorkspace} />
          ) : null}

          {tab === "playground" ? (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <div className="space-y-4">
                <section className="rounded-xl border border-border bg-bg p-5 shadow-sm">
                  <h3 className="mb-3 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Unified query — all layers</h3>
                  <textarea
                    id="unified-query-input"
                    className="mb-4 min-h-[120px] w-full resize-y rounded-lg border border-border2 bg-bg px-3 py-2.5 text-[13px] leading-relaxed text-ink outline-none focus:border-ink"
                    value={q}
                    onChange={(e) => setQ(e.target.value)}
                  />
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                    <div className="flex flex-1 flex-wrap gap-2">
                      <input
                        className="h-[34px] flex-1 min-w-[100px] rounded-lg border border-border2 bg-bg px-2.5 font-mono text-[11px] outline-none focus:border-ink"
                        placeholder="user_id"
                        value={userScope}
                        onChange={(e) => setUserScope(e.target.value)}
                      />
                      <input
                        className="h-[34px] flex-1 min-w-[100px] rounded-lg border border-border2 bg-bg px-2.5 font-mono text-[11px] outline-none focus:border-ink"
                        placeholder="session_id"
                        value={sessionScope}
                        onChange={(e) => setSessionScope(e.target.value)}
                      />
                    </div>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void runQuery()}
                      className="h-[34px] shrink-0 rounded-lg bg-ink px-5 text-[12px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                    >
                      Query all
                    </button>
                  </div>
                </section>

                <section className="rounded-xl border border-border bg-bg p-5 shadow-sm">
                  <h3 className="mb-3 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Layer retrieval status</h3>
                  <ul className="space-y-2.5">
                    {sortedLayers.map((l) => {
                      const dot = memoryDot(l.memory_type);
                      const row = queryLayerMap.get(l.instance_id);
                      let right = "—";
                      if (!l.enabled) right = "✕ paused";
                      else if (row?.error) right = `✕ ${row.error.slice(0, 48)}`;
                      else if (row?.message) right = `✓ retrieved`;
                      const entriesHint =
                        row?.tokens_used != null
                          ? `${row.tokens_used} tok`
                          : row?.message
                            ? "has text"
                            : "";
                      const scoreHint =
                        row?.retrieval_score != null ? ` · r ${row.retrieval_score.toFixed(2)}` : "";
                      return (
                        <li
                          key={l.instance_id}
                          className="flex items-center justify-between gap-2 border-b border-border pb-2.5 text-[12px] last:border-0 last:pb-0"
                        >
                          <div className="flex min-w-0 items-center gap-2">
                            <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: dot.col }} />
                            <span className="font-medium capitalize text-ink">{l.memory_type}</span>
                            <span className="truncate text-subtle">· {l.role}</span>
                          </div>
                          <div className="shrink-0 text-right text-[11px] text-muted">
                            <span className="text-ink">{right}</span>
                            {entriesHint ? <span className="ml-1 text-subtle">{entriesHint}</span> : null}
                            {scoreHint ? <span className="text-subtle">{scoreHint}</span> : null}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-3 border-t border-border pt-3 text-[11px] text-subtle">
                    {lastQuery?.merge_strategy
                      ? `Merge: ${lastQuery.merge_strategy}`
                      : `Strategy: ${mergeStrategyLabel(agent)}`}
                    {lastQuery?.max_context_tokens != null ? ` · max ${lastQuery.max_context_tokens} ctx tok` : ""} ·{" "}
                    {synthesisModelLabel(agent)}
                    {lastQuery ? ` · ${lastQuery.tokens_used || 0} tokens` : ""}
                    {lastQuery?.synthesized != null ? ` · synthesized: ${lastQuery.synthesized ? "yes" : "no"}` : ""}
                  </p>
                </section>
              </div>
              <section className="rounded-xl border border-border bg-bg p-5 shadow-sm">
                <h3 className="mb-3 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Synthesized answer</h3>
                {lastQuery?.message ? (
                  <>
                    <div className="text-[13px] leading-relaxed text-ink">{renderRichMessage(lastQuery.message)}</div>
                    <ul className="mt-4 space-y-2 border-t border-border pt-4">
                      {lastQuery.layers.map((row, idx) => {
                        const dot = memoryDot(row.memory_type);
                        const snippet = (row.message ?? row.error ?? "").slice(0, 120);
                        if (!snippet) return null;
                        return (
                          <li key={`${row.instance_id}-${idx}`} className="flex items-start gap-2 text-[12px]">
                            <span
                              className="mt-0.5 rounded px-1.5 py-0.5 text-[10px] font-medium"
                              style={{ color: dot.col, backgroundColor: dot.bg }}
                            >
                              {row.memory_type.toUpperCase()}
                            </span>
                            <span className="text-subtle">{snippet}</span>
                            <span className="ml-auto shrink-0 font-mono text-[11px] text-muted">
                              {row.error ? "—" : (row.tokens_used ?? 0) > 0 ? `${row.tokens_used}` : ""}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                    <p className="mt-4 text-[11px] text-subtle">
                      {lastQuery.tokens_used || 0} tokens · merge {lastQuery.merge_strategy ?? "—"}
                      {lastQuery.layers_used?.length ? ` · used: ${lastQuery.layers_used.join(", ")}` : ""}
                    </p>
                  </>
                ) : (
                  <p className="text-[13px] text-subtle">Run a query to see the merged answer from all enabled layers.</p>
                )}
              </section>
            </div>
          ) : null}

          {tab === "conversations" ? (
            <AgentConversationsTab
              token={token}
              agentId={agent.id}
              selfEditingEnabled={selfEditingEnabled}
              canManage={canManageWorkspace}
              onNavigateTab={navigateAgentTab}
            />
          ) : null}

          {tab === "chat" ? (
            <AgentChatWorkspace
              agent={agent}
              token={token}
              sortedLayers={sortedLayers}
              canManage={canManageWorkspace}
              onNavigateTab={navigateAgentTab}
            />
          ) : null}

          {tab === "layers" ? (
            <div className="mx-auto max-w-3xl space-y-3">
              {sortedLayers.map((l, idx) => {
                const dot = memoryDot(l.memory_type);
                const w = defaultWeightForLayer(l.memory_type);
                const faded = !l.enabled;
                const layerHealth = healthByInstance.get(l.instance_id);
                const healthScore = layerHealth?.score;
                return (
                  <div
                    key={l.instance_id}
                    className={clsx(
                      "rounded-xl border bg-bg p-4 shadow-sm transition-opacity",
                      faded ? "border-border opacity-60" : "border-border",
                    )}
                  >
                    <div className="flex flex-wrap items-start gap-3">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-bg2 text-[12px] font-medium text-muted">
                        {idx + 1}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dot.col }} />
                          <span className="text-[14px] font-medium text-ink">{l.name}</span>
                        </div>
                        <div className="mt-0.5 text-[11px] capitalize text-subtle">
                          {l.memory_type} · role: {l.role}
                        </div>
                        {faded ? <div className="mt-2 text-[11px] font-medium text-[#a32d2d]">Layer paused</div> : null}

                        <div className="mt-3 flex flex-wrap items-center gap-3">
                          <span className="text-[11px] text-subtle">weight</span>
                          {canManageWorkspace ? <input
                            type="range"
                            min={0.05}
                            max={0.95}
                            step={0.05}
                            disabled={faded || busy}
                            value={w}
                            onChange={(e) => setWeightForMemoryType(l.memory_type, Number(e.target.value))}
                            className="h-1.5 max-w-[200px] flex-1 accent-[#185fa5]"
                          /> : null}
                          <span className="rounded border border-border bg-bg2 px-1.5 py-0.5 font-mono text-[11px] text-ink">
                            {w.toFixed(2)}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-col items-end gap-2">
                        {l.enabled ? (
                          <>
                            <span className="text-[12px] font-medium text-[#3b6d11]">
                              {typeof healthScore === "number" ? healthScore.toFixed(2) : "—"}
                            </span>
                            <span className="text-[11px] text-subtle">
                              {layerHealth?.error
                                ? layerHealth.error.slice(0, 40)
                                : agentHealth
                                  ? "score from metrics"
                                  : "open Health tab to refresh"}
                            </span>
                          </>
                        ) : (
                          <span className="text-[11px] text-subtle">paused</span>
                        )}
                        {canManageWorkspace ? <div className="flex items-center gap-2">
                          <LayerToggle on={l.enabled} disabled={busy} onToggle={() => void toggleLayer(l, !l.enabled)} />
                          {l.enabled ? (
                            <button
                              type="button"
                              disabled={busy}
                              onClick={() => void detachLayer(l.instance_id)}
                              className="rounded-lg border border-border2 bg-bg px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-bg2"
                            >
                              Detach
                            </button>
                          ) : null}
                        </div> : null}
                      </div>
                    </div>
                  </div>
                );
              })}

              {canManageWorkspace ? <div className="rounded-xl border border-dashed border-border2 bg-bg2/50 p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                  <div className="flex-1 space-y-1.5">
                    <label className="text-[11px] text-subtle">Instance</label>
                    <select
                      value={attachId}
                      onChange={(e) => setAttachId(e.target.value)}
                      className="h-[36px] w-full rounded-lg border border-border2 bg-bg px-2 text-[12px]"
                    >
                      <option value="">Select instance…</option>
                      {attachCandidates.map((m) => (
                        <option key={m.id} value={m.id}>
                          {m.name} ({m.memory_type})
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="w-full sm:w-36">
                    <label className="text-[11px] text-subtle">Role</label>
                    <input
                      className="mt-1 h-[36px] w-full rounded-lg border border-border2 bg-bg px-2 text-[12px]"
                      value={attachRole}
                      onChange={(e) => setAttachRole(e.target.value)}
                    />
                  </div>
                  <div className="w-full sm:w-20">
                    <label className="text-[11px] text-subtle">Priority</label>
                    <input
                      type="number"
                      min={1}
                      className="mt-1 h-[36px] w-full rounded-lg border border-border2 bg-bg px-2 text-[12px]"
                      value={attachPriority}
                      onChange={(e) => setAttachPriority(Number(e.target.value) || 1)}
                    />
                  </div>
                </div>
                <button
                  type="button"
                  disabled={busy || !attachId}
                  onClick={() => void attachLayer()}
                  className="mt-4 flex w-full items-center justify-center gap-2 rounded-lg bg-ink py-2.5 text-[12px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                >
                  <span className="text-lg leading-none">+</span> Attach instance as layer
                </button>
              </div> : null}
            </div>
          ) : null}

          {tab === "context" ? (
            <div className="mx-auto max-w-4xl space-y-5">
              <div className="rounded-xl border border-border bg-bg p-5 shadow-sm">
                <h3 className="mb-2 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Live context</h3>
                <p className="mb-4 text-[12px] leading-relaxed text-subtle">
                  Concatenated blocks from each enabled layer (latest rows per type). No language model — safe to paste into
                  your own prompt. For a cached copy with versioning, use{" "}
                  <button type="button" className="font-medium text-accent underline-offset-2 hover:underline" onClick={() => setTab("snapshots")}>
                    Snapshots
                  </button>
                  .{" "}
                  <Link href="/docs/agents-context" className="text-accent underline-offset-2 hover:underline">
                    API notes
                  </Link>
                  .
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    className="h-[34px] min-w-[140px] flex-1 rounded-lg border border-border2 bg-bg px-2.5 font-mono text-[11px] outline-none focus:border-ink"
                    placeholder="user_id (required)"
                    value={memoryScopeUser}
                    onChange={(e) => setMemoryScopeUser(e.target.value)}
                  />
                  <input
                    className="h-[34px] min-w-[140px] flex-1 rounded-lg border border-border2 bg-bg px-2.5 font-mono text-[11px] outline-none focus:border-ink"
                    placeholder="session_id (optional)"
                    value={memoryScopeSession}
                    onChange={(e) => setMemoryScopeSession(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={ctxBusy || !memoryScopeUser.trim()}
                    onClick={() => void loadLiveContext()}
                    className="h-[34px] shrink-0 rounded-lg bg-ink px-4 text-[12px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                  >
                    {ctxBusy ? "Loading…" : "Load context"}
                  </button>
                </div>
              </div>

              {ctxResult ? (
                <div className="space-y-4">
                  <div className="flex flex-wrap gap-2 text-[11px] text-subtle">
                    <span>
                      ~{ctxResult.total_tokens} tok (cap {ctxResult.max_context_tokens})
                      {ctxResult.truncated ? " · truncated" : ""}
                    </span>
                    <span>· layers: {ctxResult.layers_used.join(", ") || "—"}</span>
                    {ctxResult.layers_skipped.length ? (
                      <span className="text-[#a32d2d]">· skipped: {ctxResult.layers_skipped.join(", ")}</span>
                    ) : null}
                  </div>
                  <section className="rounded-xl border border-border bg-bg p-4 shadow-sm">
                    <h4 className="mb-2 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Combined</h4>
                    <pre className="max-h-[360px] overflow-auto whitespace-pre-wrap rounded-lg bg-bg2 p-3 font-mono text-[11px] leading-relaxed text-ink">
                      {ctxResult.combined_context || "—"}
                    </pre>
                  </section>
                  <section className="rounded-xl border border-border bg-bg p-4 shadow-sm">
                    <h4 className="mb-2 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">By layer</h4>
                    <ul className="space-y-3">
                      {ctxResult.layers.map((l) => {
                        const dot = memoryDot(l.memory_type);
                        return (
                          <li key={`${l.instance_id}-${l.memory_type}`} className="border-b border-border pb-3 text-[12px] last:border-0 last:pb-0">
                            <div className="mb-1 flex flex-wrap items-center gap-2">
                              <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dot.col }} />
                              <span className="font-medium capitalize text-ink">{l.memory_type}</span>
                              <span className="text-subtle">· {l.role}</span>
                              <span className="ml-auto font-mono text-[11px] text-muted">{l.tokens} tok</span>
                            </div>
                            <pre className="max-h-40 overflow-auto whitespace-pre-wrap rounded-lg bg-bg2 p-2 font-mono text-[11px] text-subtle">
                              {l.content}
                            </pre>
                          </li>
                        );
                      })}
                    </ul>
                  </section>
                </div>
              ) : (
                <p className="text-[13px] text-subtle">Enter user_id and load to preview prompt-ready context.</p>
              )}
            </div>
          ) : null}

          {tab === "snapshots" ? (
            <div className="mx-auto max-w-4xl space-y-5">
              <div className="rounded-xl border border-border bg-bg p-5 shadow-sm">
                <h3 className="mb-2 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Context snapshots</h3>
                <p className="mb-4 text-[12px] text-subtle">
                  Cached copies of the same pipeline as{" "}
                  <button type="button" className="font-medium text-accent underline-offset-2 hover:underline" onClick={() => setTab("context")}>
                    Live context
                  </button>
                  . Refresh creates or updates the row for this user + session scope.{" "}
                  <Link href="/docs/agents-context" className="text-accent underline-offset-2 hover:underline">
                    When to use which
                  </Link>
                  .
                </p>
                <div className="flex flex-wrap gap-2">
                  <input
                    className="h-[34px] min-w-[140px] flex-1 rounded-lg border border-border2 bg-bg px-2.5 font-mono text-[11px] outline-none focus:border-ink"
                    placeholder="user_id (required)"
                    value={memoryScopeUser}
                    onChange={(e) => setMemoryScopeUser(e.target.value)}
                  />
                  <input
                    className="h-[34px] min-w-[140px] flex-1 rounded-lg border border-border2 bg-bg px-2.5 font-mono text-[11px] outline-none focus:border-ink"
                    placeholder="session_id (optional)"
                    value={memoryScopeSession}
                    onChange={(e) => setMemoryScopeSession(e.target.value)}
                  />
                  <button
                    type="button"
                    disabled={snapBusy || !memoryScopeUser.trim()}
                    onClick={() => void refreshSnapshotNow()}
                    className="h-[34px] shrink-0 rounded-lg bg-ink px-4 text-[12px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                  >
                    {snapBusy ? "Working…" : "Refresh snapshot"}
                  </button>
                  <button
                    type="button"
                    disabled={snapBusy}
                    onClick={() => void refreshSnapshotsList()}
                    className="h-[34px] shrink-0 rounded-lg border border-border2 bg-bg px-3 text-[12px] font-medium text-ink hover:bg-bg2 disabled:opacity-50"
                  >
                    Reload list
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-4 lg:grid-cols-5">
                <section className="rounded-xl border border-border bg-bg p-4 shadow-sm lg:col-span-2">
                  <h4 className="mb-3 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">All scopes</h4>
                  {snapBusy && !snapshots.length ? (
                    <p className="text-[12px] text-subtle">Loading…</p>
                  ) : snapshots.length === 0 ? (
                    <p className="text-[12px] text-subtle">No snapshots yet — refresh for a scope.</p>
                  ) : (
                    <ul className="max-h-[420px] space-y-1 overflow-y-auto text-[12px]">
                      {snapshots.map((s) => (
                        <li key={s.id}>
                          <button
                            type="button"
                            onClick={() => {
                              setSelectedSnap(s);
                              setSnapHistory(null);
                              setSnapFresh(null);
                              setRollbackVer(String(s.version > 1 ? s.version - 1 : 1));
                            }}
                            className={clsx(
                              "w-full rounded-lg border px-2.5 py-2 text-left transition-colors",
                              selectedSnap?.id === s.id ? "border-ink bg-bg2" : "border-border hover:bg-bg2",
                            )}
                          >
                            <div className="font-mono text-[11px] text-ink">{s.scope_user_id || "—"}</div>
                            <div className="truncate text-[11px] text-subtle">sess: {s.scope_session_id || "∅"}</div>
                            <div className="mt-1 flex justify-between text-[10px] text-muted">
                              <span>v{s.version}</span>
                              <span>{s.is_stale ? <span className="text-[#ba7517]">stale</span> : <span className="text-[#639922]">ok</span>}</span>
                            </div>
                          </button>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section className="rounded-xl border border-border bg-bg p-4 shadow-sm lg:col-span-3">
                  {selectedSnap ? (
                    <div className="space-y-3">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-[12px] font-medium text-ink">Snapshot {selectedSnap.id.slice(0, 8)}…</span>
                        <button
                          type="button"
                          className="rounded border border-border2 px-2 py-1 text-[11px] text-ink hover:bg-bg2"
                          onClick={() => void checkSnapshotFresh(selectedSnap.id)}
                        >
                          Freshness
                        </button>
                        <button
                          type="button"
                          className="rounded border border-border2 px-2 py-1 text-[11px] text-ink hover:bg-bg2"
                          onClick={() => void loadSnapshotHistory(selectedSnap.id)}
                        >
                          History
                        </button>
                      </div>
                      {snapFresh ? <p className="text-[11px] text-subtle">{snapFresh}</p> : null}
                      {canManageWorkspace ? <div className="flex flex-wrap items-end gap-2">
                        <div>
                          <label className="text-[10px] uppercase tracking-[0.08em] text-subtle">Rollback to version</label>
                          <input
                            className="mt-1 h-8 w-24 rounded-lg border border-border2 bg-bg px-2 font-mono text-[11px]"
                            value={rollbackVer}
                            onChange={(e) => setRollbackVer(e.target.value)}
                          />
                        </div>
                        <button
                          type="button"
                          disabled={snapBusy}
                          className="h-8 rounded-lg border border-[#a32d2d] bg-error-bg px-3 text-[11px] font-medium text-[#a32d2d] hover:opacity-90 disabled:opacity-50"
                          onClick={() => void runSnapshotRollback(selectedSnap.id)}
                        >
                          Roll back
                        </button>
                      </div> : null}
                      <pre className="max-h-[280px] overflow-auto whitespace-pre-wrap rounded-lg bg-bg2 p-3 font-mono text-[11px] text-ink">
                        {selectedSnap.combined_context}
                      </pre>
                      {snapHistory && snapHistory.length > 0 ? (
                        <details open className="rounded-lg border border-border bg-bg2 p-3">
                          <summary className="cursor-pointer text-[11px] font-medium text-ink">Version history</summary>
                          <ul className="mt-2 space-y-2 text-[11px] text-subtle">
                            {snapHistory.map((h) => (
                              <li key={h.version} className="border-b border-border pb-2 last:border-0">
                                <div className="font-mono text-ink">v{h.version}</div>
                                <div>
                                  {h.preview}
                                  {h.rollback_reason ? ` — ${h.rollback_reason}` : ""}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </details>
                      ) : null}
                    </div>
                  ) : (
                    <p className="text-[12px] text-subtle">Select a snapshot or refresh for the current scope.</p>
                  )}
                </section>
              </div>
            </div>
          ) : null}

          {tab === "health" ? (
            <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
              <div className="space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <p className="text-[12px] text-subtle">
                    {agentHealth?.summary ?? "Metrics are loaded from each layer instance (RAG, Wiki, Episodic, …)."}
                  </p>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void load()}
                    className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2 disabled:opacity-50"
                  >
                    Refresh
                  </button>
                </div>
                <section className="rounded-xl border border-border bg-bg p-5 shadow-sm">
                  <h3 className="mb-4 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Layer health</h3>
                  <ul className="space-y-4">
                    {sortedLayers.map((l) => {
                      const dot = memoryDot(l.memory_type);
                      const h = healthByInstance.get(l.instance_id);
                      const sc = typeof h?.score === "number" ? h.score : null;
                      const barPct = sc != null ? Math.min(100, Math.max(0, sc * 100)) : 0;
                      return (
                        <li key={l.instance_id} className="border-b border-border pb-4 text-[12px] last:border-0 last:pb-0">
                          <div className="mb-2 flex items-center gap-1.5">
                            <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: dot.col }} />
                            <span className="font-medium capitalize text-ink">{l.memory_type}</span>
                            <span className="text-subtle">· {l.role}</span>
                            {!l.enabled ? (
                              <span className="ml-1 rounded bg-bg2 px-1.5 py-0.5 text-[10px] text-subtle">paused</span>
                            ) : null}
                          </div>
                          {h?.error ? (
                            <p className="text-[11px] text-[#a32d2d]">{h.error}</p>
                          ) : l.enabled ? (
                            <div className="flex items-center gap-3">
                              <div className="h-2 min-w-0 flex-1 overflow-hidden rounded-full bg-bg2">
                                <div
                                  className={clsx("h-full rounded-full", h?.ok ? "bg-[#639922]" : "bg-border2")}
                                  style={{ width: `${barPct}%` }}
                                />
                              </div>
                              <span className="shrink-0 font-mono text-[12px] text-[#3b6d11]">
                                {sc != null ? sc.toFixed(2) : "—"}
                              </span>
                            </div>
                          ) : (
                            <span className="text-[11px] text-subtle">Layer disabled — not queried.</span>
                          )}
                          {h?.detail && Object.keys(h.detail).length > 0 ? (
                            <details className="mt-2">
                              <summary className="cursor-pointer text-[11px] text-accent underline-offset-2 hover:underline">
                                Raw metrics
                              </summary>
                              <pre className="mt-2 max-h-48 overflow-auto rounded-lg bg-bg2 p-2 text-[10px] leading-snug text-ink">
                                {JSON.stringify(h.detail, null, 2)}
                              </pre>
                            </details>
                          ) : null}
                        </li>
                      );
                    })}
                  </ul>
                </section>

                <section className="rounded-xl border border-border bg-bg p-5 shadow-sm">
                  <h3 className="mb-3 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Synthesis</h3>
                  <dl className="divide-y divide-border text-[12px]">
                    {[
                      ["Model", synthesisModelLabel(agent)],
                      ["Strategy", (agent.config?.merge_strategy as string) || "weighted"],
                      ["Max context", `${(agent.config?.max_context_tokens as number) || 8000} tokens`],
                      [
                        "Final synthesize",
                        String((agent.config?.final_synthesize as boolean) ?? (agent.config?.finalSynthesize as boolean) ?? true),
                      ],
                    ].map(([k, v]) => (
                      <div key={k as string} className="flex justify-between gap-3 py-2.5">
                        <dt className="text-subtle">{k}</dt>
                        <dd className="text-right font-medium text-ink">{v}</dd>
                      </div>
                    ))}
                  </dl>
                </section>
              </div>

              <section className="rounded-xl border border-border bg-bg p-5 shadow-sm">
                <h3 className="mb-3 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">About these scores</h3>
                <p className="text-[12px] leading-relaxed text-subtle">
                  Each score is a heuristic 0–1 snapshot from the underlying instance: RAG chunk coverage, Wiki purity ×
                  stale ratio, episodic volume, graph average confidence (penalized for repair/disputed), working key
                  mass, reflective average intensity. They are meant for quick comparison between layers, not a formal
                  SLA.
                </p>
                <dl className="mt-4 divide-y divide-border border-t border-border text-[12px]">
                  <div className="flex justify-between gap-3 py-2.5">
                    <dt className="text-subtle">Unified queries (24h)</dt>
                    <dd className="font-mono font-medium text-ink">{agentHealth?.queries_last_24h ?? "—"}</dd>
                  </div>
                  <div className="flex justify-between gap-3 py-2.5">
                    <dt className="text-subtle">Unified queries (7d)</dt>
                    <dd className="font-mono font-medium text-ink">{agentHealth?.queries_last_7d ?? "—"}</dd>
                  </div>
                </dl>
                <p className="mt-4 text-[12px] leading-relaxed text-subtle">
                  Each successful <span className="font-mono text-[11px]">POST …/agents/:id/query</span> is recorded for
                  this agent (tokens and merge strategy at time of call). Latency histograms are not stored yet.
                </p>
                {avgLayerHealthScore != null ? (
                  <p className="mt-4 border-t border-border pt-3 text-[12px] font-medium text-ink">
                    Average enabled-layer score: {avgLayerHealthScore.toFixed(2)}
                  </p>
                ) : null}
              </section>
            </div>
          ) : null}

          {tab === "settings" && canManageWorkspace ? (
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
              <section className="rounded-xl border border-border bg-bg p-5 shadow-sm">
                <h3 className="mb-4 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Basic</h3>
                <dl className="divide-y divide-border text-[12px]">
                  {[
                    ["Name", agent.name],
                    ["Type", "Agent (unified)"],
                    ["Created", formatAgentDate(agent.created_at)],
                    ["Agent ID", agent.id],
                  ].map(([k, v]) => (
                    <div key={k as string} className="flex justify-between gap-3 py-2.5">
                      <dt className="text-muted">{k}</dt>
                      <dd className="max-w-[55%] text-right font-medium text-ink">{v}</dd>
                    </div>
                  ))}
                </dl>
              </section>

              <section className="rounded-xl border border-border bg-bg p-5 shadow-sm">
                <h3 className="mb-2 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Danger zone</h3>
                <p className="mb-4 text-[12px] text-subtle">Pausing stops unified query. Deleting an agent cannot be undone.</p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void setAgentPaused(!isAgentPaused)}
                    className="rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px] font-medium text-ink hover:bg-bg2"
                  >
                    {isAgentPaused ? "Resume agent" : "Pause agent"}
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void removeAgent()}
                    className="rounded-lg border border-error-border bg-bg px-3 py-2 text-[12px] font-medium text-error hover:bg-error-bg"
                  >
                    Delete agent
                  </button>
                </div>
              </section>
            </div>
          ) : tab === "settings" ? (
            <div className="rounded-lg border border-border bg-bg2 p-3 text-xs text-muted">Agent settings are managed by organization owners and admins.</div>
          ) : null}
        </div>
      </div>
    </div>
  );
}
