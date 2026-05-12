"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import clsx from "clsx";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { MEMORY_INSTANCE_PILL_SPECS, MemoryTypePillsRow } from "@/components/instances/MemoryTypePillsRow";
import {
  addAgentLayer,
  agentQuery,
  billingMeRequest,
  clearAgentChatMessages,
  createAgentChat,
  deleteAgent,
  deleteAgentChat,
  getAgent,
  getAgentHealth,
  listAgentChats,
  listAgentChatMessages,
  listAgents,
  listInstances,
  patchAgent,
  patchAgentLayer,
  postAgentChatMessage,
  saveAgentChatTurnEpisode,
  removeAgentLayer,
  type AgentChatDTO,
  type AgentChatMessageDTO,
  type AgentDTO,
  type AgentHealthDTO,
  type AgentHealthLayerDTO,
  type AgentLayerDTO,
  type MemoryInstanceDTO,
  type MeUser,
} from "@/lib/api";
import { getToken } from "@/lib/token";

type TabId = "playground" | "chat" | "layers" | "health" | "settings";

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
  const token = getToken() ?? "";

  const [planLabel, setPlanLabel] = useState("Free plan");
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);

  const [agent, setAgent] = useState<AgentDTO | null>(null);
  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);
  const [tab, setTab] = useState<TabId>("playground");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const [q, setQ] = useState("Какие техники мы обсуждали для борьбы со стрессом?");
  const [userScope, setUserScope] = useState("");
  const [sessionScope, setSessionScope] = useState("");
  const [lastQuery, setLastQuery] = useState<QueryResult | null>(null);

  const [chats, setChats] = useState<AgentChatDTO[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<AgentChatMessageDTO[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatUserScope, setChatUserScope] = useState("");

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
    billingMeRequest(token)
      .then((b) => setPlanLabel(b.plan ? `${b.plan.name} plan` : "Free plan"))
      .catch(() => setPlanLabel("Free plan"));
    Promise.all([listInstances(token).catch(() => []), listAgents(token).catch(() => [])]).then(([ic, ag]) => {
      setInstanceCount(Array.isArray(ic) ? ic.length : 0);
      setAgentCount(Array.isArray(ag) ? ag.length : 0);
    });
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
    if (!token || !agent) return;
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

  const loadChats = useCallback(async () => {
    if (!token || !agentId) return;
    const list = await listAgentChats(token, agentId);
    setChats(list);
  }, [token, agentId]);

  const loadChatMessages = useCallback(
    async (cid: string) => {
      if (!token || !agentId) return;
      const msgs = await listAgentChatMessages(token, agentId, cid, 300);
      setChatMessages(msgs);
    },
    [token, agentId],
  );

  useEffect(() => {
    if (tab !== "chat" || !token || !agentId) return;
    setErr(null);
    loadChats().catch(() => setErr("Could not load chats"));
  }, [tab, token, agentId, loadChats]);

  useEffect(() => {
    if (!chatId || tab !== "chat" || !token || !agentId) return;
    loadChatMessages(chatId).catch(() => setErr("Could not load messages"));
  }, [chatId, tab, token, agentId, loadChatMessages]);

  const chatTurnTrace = useMemo(() => {
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      const m = chatMessages[i];
      if (m.role === "assistant" && m.meta != null && typeof m.meta === "object") {
        return m.meta as Record<string, unknown>;
      }
    }
    return null;
  }, [chatMessages]);

  const lastCompletedTurn = useMemo(() => {
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      const asst = chatMessages[i];
      if (asst.role !== "assistant") continue;
      let userMsg: AgentChatMessageDTO | null = null;
      for (let j = i - 1; j >= 0; j--) {
        if (chatMessages[j].role === "user") {
          userMsg = chatMessages[j];
          break;
        }
      }
      if (!userMsg) continue;
      const meta = asst.meta && typeof asst.meta === "object" ? (asst.meta as Record<string, unknown>) : null;
      return {
        assistantMessageId: asst.id,
        userMessageId: userMsg.id,
        saved: meta?.manual_episode_saved === true,
      };
    }
    return null;
  }, [chatMessages]);

  const chatLayerTraceRows = useMemo(() => {
    const layers = chatTurnTrace?.layers;
    if (!Array.isArray(layers)) return [];
    return layers as Record<string, unknown>[];
  }, [chatTurnTrace]);

  const chatWriteRows = useMemo(() => {
    const w = chatTurnTrace?.writes;
    if (!Array.isArray(w)) return [];
    return w as Record<string, unknown>[];
  }, [chatTurnTrace]);

  const chatWhyRows = useMemo(
    () =>
      chatLayerTraceRows.filter((row) => {
        const st = String(row.status ?? "");
        return st === "ok" || st === "info";
      }),
    [chatLayerTraceRows],
  );

  const chatNotUsedRows = useMemo(
    () =>
      chatLayerTraceRows.filter((row) => {
        const st = String(row.status ?? "");
        return st !== "ok" && st !== "info";
      }),
    [chatLayerTraceRows],
  );

  function selectChatRow(cid: string) {
    setChatId(cid);
    const c = chats.find((x) => x.id === cid);
    setChatUserScope(c?.scope_user_id ?? "");
  }

  async function handleNewChat() {
    if (!token || !agent) return;
    setBusy(true);
    setErr(null);
    try {
      const id = await createAgentChat(token, agent.id, { title: "" });
      await loadChats();
      setChatId(id);
      setChatMessages([]);
      setChatInput("");
      setChatUserScope("");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create chat");
    } finally {
      setBusy(false);
    }
  }

  async function handleDeleteChat(cid: string) {
    if (!token || !agent || !window.confirm("Delete this chat and all messages?")) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteAgentChat(token, agent.id, cid);
      if (chatId === cid) {
        setChatId(null);
        setChatMessages([]);
      }
      await loadChats();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleClearChat() {
    if (!token || !agent || !chatId || !window.confirm("Clear all messages in this chat?")) return;
    setBusy(true);
    setErr(null);
    try {
      await clearAgentChatMessages(token, agent.id, chatId);
      setChatMessages([]);
      await loadChats();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Clear failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleSendChat() {
    if (!token || !agent || !chatId || !chatInput.trim()) return;
    setBusy(true);
    setErr(null);
    try {
      await postAgentChatMessage(token, agent.id, chatId, {
        content: chatInput.trim(),
        top_k: 5,
        user_id: chatUserScope.trim() || undefined,
      });
      setChatInput("");
      await loadChatMessages(chatId);
      await loadChats();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Send failed");
    } finally {
      setBusy(false);
    }
  }

  async function handleManualSaveEpisodeTurn() {
    if (!token || !agent || !chatId || !lastCompletedTurn) return;
    setBusy(true);
    setErr(null);
    try {
      await saveAgentChatTurnEpisode(token, agent.id, chatId, lastCompletedTurn.assistantMessageId, {
        user_id: chatUserScope.trim() || undefined,
      });
      await loadChatMessages(chatId);
      await loadChats();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save this turn to episodes");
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

  async function setAgentPaused(paused: boolean) {
    if (!token || !agent) return;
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
    if (!token || !agent) return;
    if (!window.confirm("Delete this agent permanently? Memory instances stay as standalone.")) return;
    setBusy(true);
    try {
      await deleteAgent(token, agent.id);
      router.push("/agents");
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

  const tabs: { id: TabId; label: string }[] = [
    { id: "playground", label: "Playground" },
    { id: "chat", label: "Chat" },
    { id: "layers", label: "Layers" },
    { id: "health", label: "Health" },
    { id: "settings", label: "Settings" },
  ];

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

      <div className="min-h-screen">
        {/* Top pills */}
        <div className="border-b border-border bg-bg px-7 py-3">
          <MemoryTypePillsRow activeId="agent" />
        </div>

        {/* Header */}
        <header className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-bg px-7 py-4">
          <div className="text-[12px] text-muted">
            <Link href="/agents" className="hover:text-ink">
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
            <Link
              href={`/agents/${agent.id}/core-memory`}
              className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
            >
              Core memory
            </Link>
            <button
              type="button"
              onClick={() => setTab("settings")}
              className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
            >
              Settings
            </button>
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

        {/* KPI strip */}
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

        {/* Tabs */}
        <div className="border-b border-border bg-bg px-7">
          <nav className="-mb-px flex gap-8">
            {tabs.map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id)}
                className={clsx(
                  "border-b-2 py-3 text-[13px] transition-colors",
                  tab === t.id ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink",
                )}
              >
                {t.label}
              </button>
            ))}
          </nav>
        </div>

        <div className="px-5 py-7 md:px-7">
          {err ? (
            <div className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-2 text-[12px] text-error">{err}</div>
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

          {tab === "chat" ? (
            <div className="grid grid-cols-1 gap-4 xl:grid-cols-12">
              <section className="rounded-xl border border-border bg-bg p-4 shadow-sm xl:col-span-3">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h3 className="text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Chats</h3>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={() => void handleNewChat()}
                    className="rounded-lg bg-ink px-2.5 py-1 text-[11px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                  >
                    New
                  </button>
                </div>
                <ul className="max-h-[420px] space-y-1 overflow-y-auto">
                  {chats.length === 0 ? (
                    <li className="text-[12px] text-subtle">No chats yet.</li>
                  ) : (
                    chats.map((c) => (
                      <li key={c.id}>
                        <div className="flex items-start gap-1">
                          <button
                            type="button"
                            onClick={() => selectChatRow(c.id)}
                            className={clsx(
                              "min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-left text-[12px] transition-colors",
                              chatId === c.id
                                ? "border-ink bg-bg2 font-medium text-ink"
                                : "border-border text-ink hover:bg-bg2",
                            )}
                          >
                            <span className="line-clamp-2">{c.title?.trim() ? c.title : "Untitled chat"}</span>
                            <span className="mt-0.5 block text-[10px] text-muted">
                              {formatAgentDate(c.updated_at || c.created_at)}
                            </span>
                          </button>
                          <button
                            type="button"
                            title="Delete chat"
                            disabled={busy}
                            onClick={() => void handleDeleteChat(c.id)}
                            className="shrink-0 rounded border border-border2 px-1.5 py-1 text-[11px] text-error hover:bg-error-bg disabled:opacity-50"
                          >
                            ×
                          </button>
                        </div>
                      </li>
                    ))
                  )}
                </ul>
              </section>

              <section className="flex min-h-[420px] flex-col rounded-xl border border-border bg-bg p-4 shadow-sm xl:col-span-5">
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-border pb-3">
                  <h3 className="text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Thread</h3>
                  <div className="flex flex-wrap items-center gap-2">
                    <input
                      className="h-[32px] w-[140px] rounded-lg border border-border2 bg-bg px-2 font-mono text-[11px] outline-none focus:border-ink"
                      placeholder="scope user_id"
                      value={chatUserScope}
                      onChange={(e) => setChatUserScope(e.target.value)}
                      disabled={!chatId || busy}
                    />
                    <button
                      type="button"
                      disabled={!chatId || busy}
                      onClick={() => void handleClearChat()}
                      className="rounded-lg border border-border2 bg-bg px-2.5 py-1 text-[11px] font-medium text-ink hover:bg-bg2 disabled:opacity-50"
                    >
                      Clear
                    </button>
                  </div>
                </div>
                {!chatId ? (
                  <p className="text-[13px] text-subtle">Create or select a chat to start.</p>
                ) : (
                  <>
                    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pr-1">
                      {chatMessages.map((m) => (
                        <div
                          key={m.id}
                          className={clsx(
                            "rounded-lg border px-3 py-2 text-[13px] leading-relaxed",
                            m.role === "user"
                              ? "ml-6 border-border bg-bg2 text-ink"
                              : "mr-6 border-border bg-bg text-ink",
                          )}
                        >
                          <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted">
                            {m.role}
                          </div>
                          {m.role === "user" &&
                          m.meta &&
                          typeof m.meta === "object" &&
                          (m.meta as Record<string, unknown>).starred_for_episode === true ? (
                            <div className="mb-1.5 inline-flex items-center gap-1 rounded bg-[#faeeda] px-2 py-0.5 text-[10px] font-medium text-[#854f0b]">
                              ⭐ Saved to episodic (manual star)
                            </div>
                          ) : null}
                          {m.role === "assistant" ? (
                            <div>{renderRichMessage(m.content)}</div>
                          ) : (
                            <div className="whitespace-pre-wrap">{m.content}</div>
                          )}
                        </div>
                      ))}
                    </div>
                    <div className="mt-3 border-t border-border pt-3">
                      <textarea
                        className="mb-2 min-h-[88px] w-full resize-y rounded-lg border border-border2 bg-bg px-3 py-2 text-[13px] text-ink outline-none focus:border-ink"
                        placeholder="Message…"
                        value={chatInput}
                        onChange={(e) => setChatInput(e.target.value)}
                        disabled={busy}
                        onKeyDown={(e) => {
                          if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                            e.preventDefault();
                            void handleSendChat();
                          }
                        }}
                      />
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-2">
                          <span className="text-[10px] text-muted">Ctrl+Enter to send</span>
                        </div>
                        <button
                          type="button"
                          disabled={busy || !chatInput.trim()}
                          onClick={() => void handleSendChat()}
                          className="rounded-lg bg-ink px-4 py-1.5 text-[12px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                        >
                          Send
                        </button>
                      </div>
                    </div>
                  </>
                )}
              </section>

              <section className="rounded-xl border border-border bg-bg p-4 shadow-sm xl:col-span-4">
                <h3 className="mb-2 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Response passport · last turn</h3>
                <p className="mb-3 text-[11px] text-subtle">
                  Explains why this answer was generated, what memory got updated, and where you can inspect it.
                </p>
                {!chatTurnTrace ? (
                  <p className="text-[12px] text-subtle">Send a message to see an answer passport for that turn.</p>
                ) : (
                  <div className="space-y-4">
                    <div>
                      <div className="mb-2 text-[10px] font-medium uppercase text-muted">Why this answer</div>
                      {chatWhyRows.length === 0 ? (
                        <p className="rounded-lg border border-border bg-bg2/50 px-2.5 py-2 text-[12px] text-subtle">
                          No memory layer contributed context in this turn.
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {chatWhyRows.map((row, idx) => {
                            const mt = String(row.memory_type ?? "");
                            const dot = memoryDot(mt);
                            const impact = String(row.impact ?? "none");
                            const preview = typeof row.evidence_preview === "string" ? row.evidence_preview : "";
                            const summary = typeof row.summary === "string" ? row.summary : "";
                            return (
                              <li
                                key={`${String(row.instance_id ?? idx)}-${idx}`}
                                className="rounded-lg border border-border bg-bg2/50 px-2.5 py-2"
                              >
                                <div className="mb-1 flex items-center gap-2">
                                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dot.col }} />
                                  <span className="font-medium text-[12px] text-ink">{prettyMemoryName(mt)}</span>
                                  <span className={clsx("ml-auto text-[11px] font-medium", impactClass(impact))}>
                                    {impactLabel(impact)}
                                  </span>
                                </div>
                                {summary ? <p className="text-[11px] text-subtle">{summary}</p> : null}
                                {preview ? <p className="mt-1 text-[11px] text-ink">“{preview}”</p> : null}
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    <div>
                      <div className="mb-2 text-[10px] font-medium uppercase text-muted">What was saved after reply</div>
                      {chatWriteRows.length === 0 ? (
                        <p className="rounded-lg border border-border bg-bg2/50 px-2.5 py-2 text-[12px] text-subtle">
                          This turn did not persist any memory updates.
                        </p>
                      ) : (
                        <ul className="space-y-2">
                          {chatWriteRows.map((w, i) => {
                            const mt = String(w.memory_type ?? "");
                            const action = String(w.action ?? "");
                            const isEpisodic = mt.toLowerCase() === "episodic";
                            const manuallySaved = isEpisodic && lastCompletedTurn?.saved === true;
                            const ok = w.ok !== false;
                            const effectiveAction = manuallySaved ? "manual_save" : action;
                            const effectiveOk = manuallySaved ? true : ok;
                            const preview = typeof w.preview === "string" ? w.preview : "";
                            const summary =
                              manuallySaved
                                ? "Saved manually from Response Passport as one completed user + assistant turn."
                                : typeof w.summary === "string"
                                  ? w.summary
                                  : "";
                            const where = typeof w.where_to_view === "string" ? w.where_to_view : "";
                            const iid = typeof w.instance_id === "string" ? w.instance_id : "";
                            const key = typeof w.key === "string" ? w.key : "";
                            return (
                              <li key={i} className="rounded-lg border border-border bg-bg2/50 px-2.5 py-2 text-[12px]">
                                <div className="mb-1 flex items-center gap-2">
                                  <span className="font-medium text-ink">{prettyMemoryName(mt)}</span>
                                  {effectiveAction === "skip" ? (
                                    <span className="text-[11px] font-medium text-[#854f0b]">Skipped</span>
                                  ) : effectiveOk ? (
                                    <span className="text-[11px] font-medium text-[#3b6d11]">Saved</span>
                                  ) : (
                                    <span className="text-[11px] font-medium text-error">Failed</span>
                                  )}
                                </div>
                                {summary ? <p className="text-[11px] text-subtle">{summary}</p> : null}
                                {preview ? <p className="mt-1 text-[11px] text-ink">“{preview}”</p> : null}
                                {typeof w.error === "string" && w.error ? (
                                  <p className="mt-1 text-[11px] text-error">{w.error}</p>
                                ) : null}
                                {isEpisodic && effectiveAction === "skip" ? (
                                  <div className="mt-2">
                                    <button
                                      type="button"
                                      disabled={busy || !chatId || !lastCompletedTurn}
                                      onClick={() => void handleManualSaveEpisodeTurn()}
                                      className="rounded border border-[#d5b468] bg-[#faeeda] px-2 py-1 text-[10px] font-medium text-[#854f0b] disabled:opacity-50"
                                    >
                                      ⭐ Save this completed turn
                                    </button>
                                  </div>
                                ) : null}
                                <div className="mt-2 flex flex-wrap items-center gap-2">
                                  {iid ? (
                                    <Link
                                      href={`/instances/${iid}`}
                                      className="rounded border border-border2 bg-bg px-2 py-1 text-[10px] font-medium text-ink hover:bg-bg2"
                                    >
                                      Open instance
                                    </Link>
                                  ) : null}
                                  {key ? (
                                    <span className="rounded border border-border2 bg-bg px-2 py-1 font-mono text-[10px] text-subtle">
                                      key: {key}
                                    </span>
                                  ) : null}
                                  {where ? <span className="text-[10px] text-subtle">{where}</span> : null}
                                </div>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>

                    {chatNotUsedRows.length > 0 ? (
                      <div>
                        <div className="mb-2 text-[10px] font-medium uppercase text-muted">Not used this turn</div>
                        <ul className="space-y-1.5">
                          {chatNotUsedRows.map((row, idx) => {
                            const mt = String(row.memory_type ?? "");
                            const st = String(row.status ?? "");
                            const summary = typeof row.summary === "string" ? row.summary : "";
                            return (
                              <li key={`${mt}-${idx}`} className="text-[11px] text-subtle">
                                <span className="font-medium text-ink">{prettyMemoryName(mt)}</span>
                                {` · ${st}`}
                                {summary ? ` · ${summary}` : ""}
                              </li>
                            );
                          })}
                        </ul>
                      </div>
                    ) : null}

                    <details className="rounded-lg border border-border bg-bg2/40 px-2.5 py-2">
                      <summary className="cursor-pointer text-[10px] font-medium uppercase tracking-wide text-subtle">
                        Technical details
                      </summary>
                      <div className="mt-2 space-y-2">
                        {typeof chatTurnTrace.tokens_llm === "number" ? (
                          <p className="text-[11px] text-subtle">
                            Chat model tokens (this turn): {chatTurnTrace.tokens_llm}
                          </p>
                        ) : null}
                        <pre className="max-h-40 overflow-auto rounded bg-bg p-2 text-[10px] text-subtle">
                          {JSON.stringify(chatTurnTrace, null, 2)}
                        </pre>
                      </div>
                    </details>
                  </div>
                )}
              </section>
            </div>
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
                          <input
                            type="range"
                            min={0.05}
                            max={0.95}
                            step={0.05}
                            disabled={faded || busy}
                            value={w}
                            onChange={(e) => setWeightForMemoryType(l.memory_type, Number(e.target.value))}
                            className="h-1.5 max-w-[200px] flex-1 accent-[#185fa5]"
                          />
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
                        <div className="flex items-center gap-2">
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
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}

              <div className="rounded-xl border border-dashed border-border2 bg-bg2/50 p-4">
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

          {tab === "settings" ? (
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
          ) : null}
        </div>
      </div>
    </div>
  );
}
