"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { HelpCircle } from "lucide-react";

import {
  agentWorkspacePath,
  billingMeRequest,
  deleteAgent,
  getLastAgentWorkspace,
  listAgents,
  listInstances,
  resolvePageHelp,
  type AgentDTO,
  type MemoryInstanceDTO,
} from "@/lib/api";
import { PageHelpDrawer } from "@/components/dashboard/PageHelpDrawer";

/** Matches design/17-agents-list.html :root */
const C = {
  bg: "#ffffff",
  bg2: "#f8f8f7",
  bg3: "#f3f2ef",
  text: "#1a1a1a",
  text2: "#5f5e5a",
  text3: "#888780",
  border: "#e8e7e3",
  border2: "#d3d1c7",
  r: "8px",
  rl: "12px",
} as const;

const TC: Record<string, { bg: string; col: string; label: string }> = {
  rag: { bg: "#e6f1fb", col: "#185fa5", label: "RAG" },
  wiki: { bg: "#eeedfe", col: "#534ab7", label: "Wiki" },
  episodic: { bg: "#eaf3de", col: "#3b6d11", label: "Episodic" },
  working: { bg: "#faeeda", col: "#854f0b", label: "Working" },
  graph: { bg: "#faece7", col: "#993c1d", label: "Graph" },
  reflective: { bg: "#fbeaf0", col: "#993556", label: "Reflective" },
};

function tcFor(mt: string) {
  const m = mt.toLowerCase();
  return TC[m] ?? { bg: C.bg2, col: C.text3, label: m.charAt(0).toUpperCase() + m.slice(1) };
}

function isSelfEditingConfig(config: Record<string, unknown>): boolean {
  return Boolean(config?.self_editing ?? config?.self_editing_enabled);
}

function synthesisModelFooter(config: Record<string, unknown>): string {
  const v = config?.synthesis_model;
  if (typeof v !== "string") return "Default model";
  if (v === "smart-default" || v === "smart-balanced" || v === "smart-fast") return "claude-sonnet-4";
  return v;
}

function mergeStrategyLabel(config: Record<string, unknown>): string | null {
  const m = config?.merge_strategy;
  if (typeof m !== "string" || !m.trim()) return null;
  return m.toLowerCase();
}

function strategyColor(strat: string | null): string {
  if (strat === "weighted") return "#185fa5";
  if (strat === "priority") return "#534ab7";
  if (strat === "all") return "#854f0b";
  return C.text3;
}

function formatRelative(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "recently";
  const d = Math.max(1, Math.floor((Date.now() - t) / 60000));
  if (d < 60) return `${d} min ago`;
  const h = Math.floor(d / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  return `${days}d ago`;
}

function emojiForName(name: string): string {
  const s = name.trim();
  if (!s) return "◆";
  const emojis = ["🧘", "💬", "🔬", "🤖", "📊", "⚡", "🧠", "✨"];
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h + s.charCodeAt(i) * (i + 1)) % emojis.length;
  return emojis[h] ?? "◆";
}

function standaloneStats(inst: MemoryInstanceDTO): { v1: string; k1: string; v2: string; k2: string } {
  const m = inst.memory_type.toLowerCase();
  if (m === "graph") return { v1: "—", k1: "Entities", v2: "—", k2: "Relations" };
  if (m === "reflective") return { v1: "—", k1: "Patterns", v2: "—", k2: "Tensions" };
  if (m === "working") return { v1: "—", k1: "Active sessions", v2: "—", k2: "Hit rate" };
  return { v1: "—", k1: "Records", v2: "—", k2: "Status" };
}

type FilterKey = "all" | "active" | "self_editing" | "unified";
type SortKey = "recent" | "queries" | "name";

type Props = {
  token: string;
  planLabel: string;
  onError: (msg: string | null) => void;
  onAgentsChanged?: () => void;
};

export function AgentsDashboard({ token, planLabel, onError, onAgentsChanged }: Props) {
  const router = useRouter();
  const pathname = usePathname();
  const [agents, setAgents] = useState<AgentDTO[]>([]);
  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);
  const [planMaxAgents, setPlanMaxAgents] = useState<number>(1);
  const [workspace, setWorkspace] = useState<ReturnType<typeof getLastAgentWorkspace>>(null);
  const [loading, setLoading] = useState(true);
  const [queriesToday, setQueriesToday] = useState(0);
  const [usageWindowDays, setUsageWindowDays] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [sort, setSort] = useState<SortKey>("recent");
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasHelpForPage, setHasHelpForPage] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    onError(null);
    setLoading(true);
    try {
      const [ag, inst] = await Promise.all([
        listAgents(token),
        listInstances(token).catch(() => []),
      ]);
      setAgents(Array.isArray(ag) ? ag : []);
      setInstances(Array.isArray(inst) ? inst : []);
      const activeWorkspace = getLastAgentWorkspace();
      setWorkspace(activeWorkspace);
      const bill = activeWorkspace?.type === "organization" ? null : await billingMeRequest(token).catch(() => null);
      const rows = bill?.usage_breakdown_recent?.rows ?? [];
      setQueriesToday(activeWorkspace?.type === "organization"
        ? activeWorkspace.queries_last_24h ?? 0
        : rows.reduce((s, r) => s + (typeof r.events === "number" ? r.events : 0), 0));
      setUsageWindowDays(activeWorkspace?.type === "organization"
        ? 1
        : typeof bill?.usage_breakdown_recent?.days === "number" ? bill.usage_breakdown_recent.days : null);
      setPlanMaxAgents(
        activeWorkspace?.plan?.max_agents ?? (bill?.plan && typeof bill.plan.max_agents === "number" && bill.plan.max_agents > 0 ? bill.plan.max_agents : 1),
      );
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not load agents");
    } finally {
      setLoading(false);
    }
  }, [token, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (!token || !pathname) return;
    let canceled = false;
    resolvePageHelp(token, pathname)
      .then((d) => {
        if (!canceled) setHasHelpForPage(d.found === true);
      })
      .catch(() => {
        if (!canceled) setHasHelpForPage(false);
      });
    return () => {
      canceled = true;
    };
  }, [token, pathname]);

  const agentCap = planMaxAgents;
  const unlimitedAgents = agentCap >= 100000;
  const planNameShort = planLabel.replace(/\s*plan$/i, "").trim();

  const attachedInstanceIds = useMemo(() => {
    const s = new Set<string>();
    for (const a of agents) {
      for (const l of a.layers ?? []) {
        s.add(l.instance_id);
      }
    }
    return s;
  }, [agents]);

  const standaloneInstances = useMemo(
    () => instances.filter((i) => i.id && !attachedInstanceIds.has(i.id)),
    [instances, attachedInstanceIds],
  );

  const createdAgentsCount = agents.length;
  const selfEditingCount = useMemo(() => agents.filter((a) => isSelfEditingConfig(a.config)).length, [agents]);
  const totalLayers = useMemo(() => agents.reduce((n, a) => n + (a.layers?.length ?? 0), 0), [agents]);
  const reachedAgentLimit = !unlimitedAgents && createdAgentsCount >= agentCap;
  const canManage = workspace?.type !== "organization" || workspace.can_manage;
  const canCreate = canManage && workspace?.can_create !== false && !reachedAgentLimit;

  const filteredSorted = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = agents.filter((a) => {
      if (q && !a.name.toLowerCase().includes(q) && !(a.description ?? "").toLowerCase().includes(q)) return false;
      if (filter === "active") return a.status === "active";
      if (filter === "self_editing") return isSelfEditingConfig(a.config);
      if (filter === "unified") return !isSelfEditingConfig(a.config);
      return true;
    });
    if (sort === "name") {
      list = [...list].sort((a, b) => a.name.localeCompare(b.name));
    } else if (sort === "queries") {
      list = [...list];
    } else {
      list = [...list].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
    }
    return list;
  }, [agents, search, filter, sort]);

  async function remove(id: string, name: string, e: React.MouseEvent) {
    e.preventDefault();
    e.stopPropagation();
    if (!token || !window.confirm(`Delete agent “${name}”? Memory instances stay as standalone.`)) return;
    onError(null);
    try {
      await deleteAgent(token, id);
      await load();
      onAgentsChanged?.();
    } catch (err) {
      onError(err instanceof Error ? err.message : "Delete failed");
    }
  }

  function avgHealthPct(a: AgentDTO): number {
    const layers = a.layers ?? [];
    if (layers.length === 0) return 0;
    const on = layers.filter((l) => l.enabled).length;
    return Math.round((on / layers.length) * 100);
  }

  function healthColors(pct: number): { bar: string; text: string } {
    if (pct >= 85) return { bar: "#639922", text: "#3b6d11" };
    if (pct >= 70) return { bar: "#ba7517", text: "#854f0b" };
    return { bar: "#e24b4a", text: "#a32d2d" };
  }

  const filterPills: { key: FilterKey; label: string }[] = [
    { key: "all", label: "All" },
    { key: "active", label: "Active" },
    { key: "self_editing", label: "Self-editing" },
    { key: "unified", label: "Unified" },
  ];

  return (
    <div className="min-h-0 flex-1" style={{ backgroundColor: C.bg3 }}>
      {/* topbar — html .topbar */}
      <header
        className="sticky top-0 z-10 flex h-[50px] items-center justify-between border-b px-6"
        style={{ backgroundColor: C.bg, borderColor: C.border }}
      >
        <span className="text-[15px] font-medium" style={{ color: C.text }}>
          Agents
        </span>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setHelpOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium"
            style={{ borderColor: C.border2, color: C.text, backgroundColor: C.bg }}
          >
            <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            What is this?
            {hasHelpForPage ? <span className="h-2 w-2 rounded-full bg-[#639922]" aria-hidden /> : null}
          </button>
          <Link
            href={agentWorkspacePath("/templates")}
            className="inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12px] font-medium hover:bg-bg2"
            style={{ borderColor: C.border2, color: C.text2, backgroundColor: C.bg }}
          >
            Browse templates
          </Link>
          <Link
            href={agentWorkspacePath("/new")}
            aria-disabled={!canCreate}
            onClick={(e) => {
              if (!canCreate) e.preventDefault();
            }}
            className="inline-flex items-center gap-1.5 rounded-lg border-none px-3.5 py-1.5 text-[12px] font-medium text-white hover:opacity-85"
            style={{ backgroundColor: canCreate ? C.text : C.border2, borderRadius: C.r }}
          >
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
              <line x1="6" y1="1" x2="6" y2="11" stroke="white" strokeWidth="1.5" />
              <line x1="1" y1="6" x2="11" y2="6" stroke="white" strokeWidth="1.5" />
            </svg>
            New agent
          </Link>
        </div>
      </header>

      {/* filters — html .filters */}
      <div
        className="flex flex-wrap items-center gap-2 border-b px-6 py-2.5"
        style={{ backgroundColor: C.bg, borderColor: C.border }}
      >
        <div className="relative shrink-0">
          <svg
            className="pointer-events-none absolute left-[9px] top-1/2 -translate-y-1/2"
            width="12"
            height="12"
            viewBox="0 0 12 12"
            fill="none"
            style={{ color: C.text3 }}
            aria-hidden
          >
            <circle cx="5" cy="5" r="3.5" stroke="currentColor" strokeWidth="1.1" />
            <line x1="7.5" y1="7.5" x2="11" y2="11" stroke="currentColor" strokeWidth="1.2" />
          </svg>
          <input
            type="search"
            placeholder="Search agents…"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            className="rounded-lg border bg-transparent text-[12px] outline-none focus:border-[#888]"
            style={{
              width: "210px",
              height: "30px",
              borderColor: C.border2,
              padding: "0 10px 0 30px",
              color: C.text,
              backgroundColor: C.bg,
              borderRadius: C.r,
            }}
          />
        </div>
        {filterPills.map(({ key, label }) => {
          const on = filter === key;
          return (
            <button
              key={key}
              type="button"
              onClick={() => setFilter(key)}
              className="cursor-pointer rounded-[20px] border px-3 py-1 text-[11px] font-medium transition-colors"
              style={
                on
                  ? { backgroundColor: C.text, color: "#fff", borderColor: C.text }
                  : {
                      backgroundColor: "transparent",
                      borderColor: C.border2,
                      color: C.text2,
                    }
              }
            >
              {label}
            </button>
          );
        })}
        <div className="min-w-[8px] flex-1" />
        <select
          value={sort}
          onChange={(e) => setSort(e.target.value as SortKey)}
          className="cursor-pointer rounded-lg border bg-transparent px-2 text-[11px] outline-none"
          style={{
            height: "28px",
            borderColor: C.border2,
            color: C.text2,
            backgroundColor: C.bg,
            borderRadius: C.r,
          }}
        >
          <option value="recent">Sort: Recently updated</option>
          <option value="queries">Sort: Most queries</option>
          <option value="name">Sort: Name A–Z</option>
        </select>
      </div>

      {/* content — html .content */}
      <div className="px-6 py-5" style={{ backgroundColor: C.bg3 }}>
        {/* stat strip */}
        <section className="mb-[18px] grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-4">
          <article className="border p-3 px-4" style={{ backgroundColor: C.bg, borderColor: C.border, borderRadius: C.rl }}>
            <div className="mb-0.5 text-[20px] font-medium tabular-nums tracking-[-0.02em]" style={{ color: C.text }}>
              {createdAgentsCount}
            </div>
            <div className="text-[10px] font-medium uppercase tracking-[0.06em]" style={{ color: C.text3 }}>
              Created agents
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: C.text3 }}>
              of {unlimitedAgents ? "∞" : agentCap} on {planNameShort} plan
            </div>
            <div className="mt-2 h-[3px] overflow-hidden rounded-sm" style={{ backgroundColor: C.bg2 }}>
              <div
                className="h-full rounded-sm"
                style={{
                  width: `${Math.min(100, !unlimitedAgents && agentCap > 0 ? (createdAgentsCount / agentCap) * 100 : 0)}%`,
                  backgroundColor: C.text,
                }}
              />
            </div>
            {!canManage ? (
              <div className="mt-1 text-[10px]" style={{ color: "#854f0b" }}>Only organization owners and admins can create or manage agents.</div>
            ) : reachedAgentLimit ? (
              <div className="mt-1 text-[10px]" style={{ color: "#854f0b" }}>
                Limit reached. Upgrade your plan to create more agents.
              </div>
            ) : null}
          </article>
          <article className="border p-3 px-4" style={{ backgroundColor: C.bg, borderColor: C.border, borderRadius: C.rl }}>
            <div className="mb-0.5 text-[20px] font-medium tabular-nums tracking-[-0.02em]" style={{ color: C.text }}>
              {queriesToday.toLocaleString()}
            </div>
            <div className="text-[10px] font-medium uppercase tracking-[0.06em]" style={{ color: C.text3 }}>
              Total queries today
            </div>
            <div className="mt-0.5 text-[11px] font-medium" style={{ color: "#3b6d11" }}>
              {queriesToday > 0 && usageWindowDays != null
                ? `Rolling ${usageWindowDays}d usage events`
                : "Last 24 hours"}
            </div>
          </article>
          <article className="border p-3 px-4" style={{ backgroundColor: C.bg, borderColor: C.border, borderRadius: C.rl }}>
            <div className="mb-0.5 text-[20px] font-medium tabular-nums tracking-[-0.02em]" style={{ color: C.text }}>
              {selfEditingCount}
            </div>
            <div className="text-[10px] font-medium uppercase tracking-[0.06em]" style={{ color: C.text3 }}>
              Self-editing agents
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: C.text3 }}>
              Managing own memory
            </div>
          </article>
          <article className="border p-3 px-4" style={{ backgroundColor: C.bg, borderColor: C.border, borderRadius: C.rl }}>
            <div className="mb-0.5 text-[20px] font-medium tabular-nums tracking-[-0.02em]" style={{ color: C.text }}>
              {totalLayers}
            </div>
            <div className="text-[10px] font-medium uppercase tracking-[0.06em]" style={{ color: C.text3 }}>
              Total layers attached
            </div>
            <div className="mt-0.5 text-[11px]" style={{ color: C.text3 }}>
              across all agents
            </div>
          </article>
        </section>

        {loading ? (
          <p className="text-[13px]" style={{ color: C.text3 }}>
            Loading…
          </p>
        ) : filteredSorted.length === 0 ? (
          <div className="grid grid-cols-1 py-[52px] text-center" style={{ color: C.text3 }}>
            <div
              className="mx-auto mb-3 flex h-11 w-11 items-center justify-center rounded-[10px] border"
              style={{ backgroundColor: C.bg, borderColor: C.border }}
            >
              <svg width="18" height="18" viewBox="0 0 18 18" fill="none" aria-hidden>
                <circle cx="5" cy="9" r="3" stroke="currentColor" strokeWidth="1.2" />
                <circle cx="13.5" cy="5" r="2.5" stroke="currentColor" strokeWidth="1.2" />
                <circle cx="13.5" cy="13" r="2.5" stroke="currentColor" strokeWidth="1.2" />
                <line x1="8" y1="8.2" x2="11" y2="6.2" stroke="currentColor" strokeWidth="1" />
                <line x1="8" y1="9.8" x2="11" y2="11.8" stroke="currentColor" strokeWidth="1" />
              </svg>
            </div>
            <div className="mb-1 text-[14px] font-medium" style={{ color: C.text2 }}>
              No agents match
            </div>
            <div className="mb-3.5 text-[12px]">Try a different search or filter.</div>
            <button
              type="button"
              onClick={() => {
                setSearch("");
                setFilter("all");
              }}
              className="mx-auto inline-flex rounded-lg border bg-transparent px-3.5 py-1.5 text-[12px] font-medium hover:bg-bg2"
              style={{ borderColor: C.border2, color: C.text2 }}
            >
              Clear filters
            </button>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 gap-2.5 lg:grid-cols-2">
              {filteredSorted.map((a) => {
                const layers = [...(a.layers ?? [])].sort((x, y) => x.priority - y.priority);
                const selfSe = isSelfEditingConfig(a.config);
                const ms = mergeStrategyLabel(a.config);
                const stratCol = strategyColor(ms);
                const health = avgHealthPct(a);
                const hc = healthColors(health);
                const paused = a.status === "paused";
                const qDay = paused ? "0" : "—";
                const latency = paused ? "—" : "—";

                return (
                  <article
                    key={a.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => router.push(agentWorkspacePath(`/${encodeURIComponent(a.id)}`))}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        router.push(agentWorkspacePath(`/${encodeURIComponent(a.id)}`));
                      }
                    }}
                    className={clsx(
                      "group cursor-pointer overflow-hidden border transition-[border-color,box-shadow]",
                      paused && "opacity-[0.65]",
                      "hover:border-border2 hover:shadow-[0_2px_12px_rgba(0,0,0,0.06)]",
                    )}
                    style={{
                      backgroundColor: C.bg,
                      borderColor: C.border,
                      borderRadius: C.rl,
                    }}
                  >
                    <div className="flex items-start gap-3 pt-3.5 pl-4 pr-4 pb-3">
                        <div
                          className="flex h-9 w-9 shrink-0 items-center justify-center text-[18px]"
                          style={{ backgroundColor: C.bg2, borderRadius: "9px" }}
                          aria-hidden
                        >
                          {emojiForName(a.name)}
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="mb-0.5 text-[14px] font-medium leading-tight" style={{ color: C.text }}>
                            {a.name}
                          </div>
                          {a.description ? (
                            <p className="text-[11px] leading-snug" style={{ color: C.text3 }}>
                              {a.description}
                            </p>
                          ) : null}
                          <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                            <span
                              className="rounded px-1.5 py-0.5 text-[10px] font-medium"
                              style={{
                                backgroundColor: a.status === "active" ? "#eaf3de" : C.bg2,
                                color: a.status === "active" ? "#3b6d11" : C.text3,
                              }}
                            >
                              {a.status}
                            </span>
                            {selfSe ? (
                              <span
                                className="inline-flex items-center gap-0.5 rounded border px-1.5 py-0.5 text-[10px] font-medium"
                                style={{
                                  backgroundColor: "#f0fdfa",
                                  color: "#0f766e",
                                  borderColor: "#99f6e4",
                                }}
                              >
                                <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden>
                                  <path
                                    d="M4 1C3 1 2 1.8 2 2.8c0 1.5 2 3 2 3s2-1.5 2-3C6 1.8 5 1 4 1z"
                                    stroke="#0f766e"
                                    strokeWidth="0.8"
                                    fill="none"
                                  />
                                  <circle cx="4" cy="2.8" r="0.7" fill="#0f766e" opacity="0.5" />
                                </svg>
                                self-editing
                              </span>
                            ) : null}
                            <span className="text-[10px]" style={{ color: C.text3 }}>
                              {layers.length} layer{layers.length !== 1 ? "s" : ""}
                            </span>
                          </div>
                        </div>
                        <div
                          className="ml-auto flex shrink-0 opacity-0 transition-opacity group-hover:opacity-100"
                          style={{ gap: "5px" }}
                        >
                          <Link
                            href={agentWorkspacePath(`/${encodeURIComponent(a.id)}`)}
                            onClick={(e) => e.stopPropagation()}
                            className="whitespace-nowrap rounded-md border-none px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-85"
                            style={{ backgroundColor: C.text, borderRadius: "5px" }}
                          >
                            Query
                          </Link>
                        </div>
                      </div>

                      <div
                        className="grid grid-cols-3 border-t border-b"
                        style={{ borderColor: C.border }}
                      >
                        <div className="border-r px-3.5 py-2.5 last:border-r-0" style={{ borderColor: C.border }}>
                          <div className="mb-px text-[14px] font-medium tracking-[-0.01em]" style={{ color: C.text }}>
                            {qDay}
                          </div>
                          <div className="text-[9px] font-medium uppercase tracking-[0.05em]" style={{ color: C.text3 }}>
                            Queries/day
                          </div>
                        </div>
                        <div className="border-r px-3.5 py-2.5 last:border-r-0" style={{ borderColor: C.border }}>
                          <div className="mb-px flex items-center gap-1.5">
                            <div className="h-[3px] w-11 overflow-hidden rounded-sm" style={{ backgroundColor: C.bg2 }}>
                              <div
                                className="h-full rounded-sm"
                                style={{ width: `${health}%`, backgroundColor: hc.bar }}
                              />
                            </div>
                            <span className="text-[13px] font-medium" style={{ color: hc.text }}>
                              {health}%
                            </span>
                          </div>
                          <div className="text-[9px] font-medium uppercase tracking-[0.05em]" style={{ color: C.text3 }}>
                            Avg health
                          </div>
                        </div>
                        <div className="px-3.5 py-2.5">
                          <div className="mb-px text-[14px] font-medium tracking-[-0.01em]" style={{ color: C.text }}>
                            {latency}
                          </div>
                          <div className="text-[9px] font-medium uppercase tracking-[0.05em]" style={{ color: C.text3 }}>
                            Avg latency
                          </div>
                        </div>
                      </div>

                      <div
                        className="flex flex-wrap items-center gap-1.5 px-3.5 py-2.5"
                        style={{ backgroundColor: C.bg2 }}
                      >
                        {layers.map((l) => {
                          const t = tcFor(l.memory_type);
                          return (
                            <span
                              key={l.instance_id}
                              className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] font-medium"
                              style={{ backgroundColor: t.bg, color: t.col }}
                            >
                              <span className="h-[5px] w-[5px] shrink-0 rounded-full" style={{ backgroundColor: t.col }} />
                              {t.label}
                              <span className="font-normal opacity-60"> · {l.role}</span>
                            </span>
                          );
                        })}
                        {ms ? (
                          <span className="ml-auto text-[10px] font-medium capitalize" style={{ color: stratCol }}>
                            {ms}
                          </span>
                        ) : null}
                      </div>

                      <div className="flex items-center justify-between px-3.5 py-2">
                        <div className="flex items-center gap-1.5 text-[10px]" style={{ color: C.text3 }}>
                          <svg width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
                            <circle cx="5" cy="5" r="4" stroke="currentColor" strokeWidth="0.9" />
                            <line x1="5" y1="2.5" x2="5" y2="5" stroke="currentColor" strokeWidth="0.9" />
                            <line x1="5" y1="5" x2="7" y2="7" stroke="currentColor" strokeWidth="0.9" />
                          </svg>
                          Updated {formatRelative(a.updated_at)}
                          <span>·</span>
                          <span>{synthesisModelFooter(a.config)}</span>
                        </div>
                        <div
                          className="flex opacity-0 transition-opacity group-hover:opacity-100"
                          style={{ gap: "5px" }}
                        >
                          <Link
                            href={agentWorkspacePath(`/${encodeURIComponent(a.id)}`)}
                            onClick={(e) => e.stopPropagation()}
                            className="rounded-md border bg-transparent px-2.5 py-1 text-[11px] hover:bg-bg2"
                            style={{ borderColor: C.border2, color: C.text2, borderRadius: "5px" }}
                          >
                            Open →
                          </Link>
                          {canManage ? <button
                            type="button"
                            onClick={(e) => void remove(a.id, a.name, e)}
                            className="rounded-md border bg-transparent px-2.5 py-1 text-[11px] hover:bg-[#fdf0f0]"
                            style={{
                              borderColor: "#f09595",
                              color: "#a32d2d",
                              borderRadius: "5px",
                            }}
                          >
                            Delete
                          </button> : null}
                        </div>
                      </div>
                  </article>
                );
              })}

              <Link
                href={agentWorkspacePath("/new")}
                className="flex min-h-[180px] flex-col items-center justify-center gap-2 border border-dashed p-7 text-center no-underline transition-colors"
                style={{
                  backgroundColor: C.bg,
                  borderColor: C.border2,
                  borderRadius: C.rl,
                  color: C.text3,
                }}
              >
                <svg width="20" height="20" viewBox="0 0 20 20" fill="none" aria-hidden>
                  <circle cx="10" cy="10" r="8.5" stroke="currentColor" strokeWidth="1" />
                  <line x1="10" y1="6" x2="10" y2="14" stroke="currentColor" strokeWidth="1.2" />
                  <line x1="6" y1="10" x2="14" y2="10" stroke="currentColor" strokeWidth="1.2" />
                </svg>
                <div className="text-[13px] font-medium" style={{ color: C.text2 }}>
                  New agent
                </div>
                <div className="max-w-[160px] text-[11px] leading-snug">
                  Combine memory instances into a unified query endpoint
                </div>
              </Link>
            </div>

            {/* standalone — html .divider + .standalone-grid */}
            <div className="mb-3 mt-5 flex items-center gap-3">
              <span className="whitespace-nowrap text-[12px] font-medium" style={{ color: C.text2 }}>
                Standalone instances
              </span>
              <div className="h-px flex-1" style={{ backgroundColor: C.border }} />
              <span className="whitespace-nowrap text-[11px]" style={{ color: C.text3 }}>
                Not attached to any agent
              </span>
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-3">
              {standaloneInstances.slice(0, 6).map((inst) => {
                const t = tcFor(inst.memory_type);
                const st = standaloneStats(inst);
                return (
                  <Link
                    key={inst.id}
                    href={`/instances/${encodeURIComponent(inst.id)}`}
                    className="block border border-border p-[11px] px-3.5 no-underline transition-colors hover:border-border2"
                    style={
                      {
                        backgroundColor: C.bg,
                        borderColor: C.border,
                        borderRadius: C.rl,
                        ["--bc" as string]: C.border2,
                      } as React.CSSProperties
                    }
                  >
                    <div className="mb-2 flex items-center gap-2">
                      <div
                        className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md"
                        style={{ backgroundColor: t.bg }}
                      >
                        <div className="h-2 w-2 rounded-full" style={{ backgroundColor: t.col }} />
                      </div>
                      <div className="min-w-0 flex-1 truncate text-[12px] font-medium" style={{ color: C.text }}>
                        {inst.name}
                      </div>
                      <span
                        className="shrink-0 rounded px-1.5 py-0.5 text-[9px] font-medium"
                        style={{ backgroundColor: t.bg, color: t.col }}
                      >
                        {t.label}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-1">
                      <div>
                        <div className="text-[13px] font-medium tabular-nums" style={{ color: C.text }}>
                          {st.v1}
                        </div>
                        <div className="mt-px text-[9px] font-medium uppercase tracking-[0.04em]" style={{ color: C.text3 }}>
                          {st.k1}
                        </div>
                      </div>
                      <div>
                        <div className="text-[13px] font-medium tabular-nums" style={{ color: C.text }}>
                          {st.v2}
                        </div>
                        <div className="mt-px text-[9px] font-medium uppercase tracking-[0.04em]" style={{ color: C.text3 }}>
                          {st.k2}
                        </div>
                      </div>
                    </div>
                  </Link>
                );
              })}
              <Link
                href="/instances/new"
                className="flex min-h-[72px] cursor-pointer items-center justify-center gap-1.5 border border-dashed no-underline"
                style={{
                  backgroundColor: C.bg,
                  borderColor: C.border,
                  borderRadius: C.rl,
                  color: C.text3,
                }}
              >
                <svg width="13" height="13" viewBox="0 0 13 13" fill="none" aria-hidden>
                  <line x1="6.5" y1="2" x2="6.5" y2="11" stroke="currentColor" strokeWidth="1.2" />
                  <line x1="2" y1="6.5" x2="11" y2="6.5" stroke="currentColor" strokeWidth="1.2" />
                </svg>
                <span className="text-[12px]">New standalone instance</span>
              </Link>
            </div>
          </>
        )}
      </div>
      <PageHelpDrawer open={helpOpen} path={pathname ?? "/agents"} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
