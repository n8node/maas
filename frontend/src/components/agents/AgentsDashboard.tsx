"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { ChevronDown, Plus, Search } from "lucide-react";

import {
  billingMeRequest,
  deleteAgent,
  listAgents,
  listInstances,
  type AgentDTO,
  type MemoryInstanceDTO,
} from "@/lib/api";

const PAGE_BG = "#f9fafb";
const BORDER_SCREEN = "#e5e7eb";

const PLAN_AGENT_LIMITS: Record<string, number> = {
  free: 1,
  starter: 3,
  pro: 10,
  business: 999,
};

function agentLimitFromPlanSlug(slug?: string): number {
  const s = (slug ?? "free").toLowerCase();
  return PLAN_AGENT_LIMITS[s] ?? 10;
}

const MEMORY_PILL: Record<string, { bg: string; fg: string; label: string }> = {
  rag: { bg: "#e6f1fb", fg: "#185fa5", label: "RAG" },
  wiki: { bg: "#eeedfe", fg: "#534ab7", label: "Wiki" },
  episodic: { bg: "#eaf3de", fg: "#3b6d11", label: "Episodic" },
  working: { bg: "#faeeda", fg: "#854f0b", label: "Working" },
  graph: { bg: "#faece7", fg: "#993c1d", label: "Graph" },
  reflective: { bg: "#fbeaf0", fg: "#993556", label: "Reflective" },
};

function memoryPill(mt: string) {
  const m = mt.toLowerCase();
  return MEMORY_PILL[m] ?? { bg: "#f3f4f6", fg: "#6b7280", label: m.charAt(0).toUpperCase() + m.slice(1) };
}

function isSelfEditingConfig(config: Record<string, unknown>): boolean {
  return Boolean(config?.self_editing ?? config?.self_editing_enabled);
}

function synthesisLabel(config: Record<string, unknown>): string {
  const v = config?.synthesis_model;
  if (typeof v !== "string") return "Default synthesis model";
  if (v === "smart-default") return "Recommended synthesis model";
  if (v === "smart-balanced") return "Balanced latency";
  if (v === "smart-fast") return "Faster responses";
  return v;
}

function mergeStrategyLabel(config: Record<string, unknown>): string | null {
  const m = config?.merge_strategy;
  if (typeof m !== "string" || !m.trim()) return null;
  return m.toLowerCase();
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

type FilterKey = "all" | "active" | "self_editing" | "unified";
type SortKey = "recent" | "name";

type Props = {
  token: string;
  planLabel: string;
  planSlug?: string;
  onError: (msg: string | null) => void;
  onAgentsChanged?: () => void;
};

export function AgentsDashboard({ token, planLabel, planSlug, onError, onAgentsChanged }: Props) {
  const [agents, setAgents] = useState<AgentDTO[]>([]);
  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);
  const [loading, setLoading] = useState(true);
  const [queriesToday, setQueriesToday] = useState(0);
  const [usageWindowDays, setUsageWindowDays] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<FilterKey>("all");
  const [sort, setSort] = useState<SortKey>("recent");

  const load = useCallback(async () => {
    if (!token) return;
    onError(null);
    setLoading(true);
    try {
      const [ag, inst, bill] = await Promise.all([
        listAgents(token),
        listInstances(token).catch(() => []),
        billingMeRequest(token).catch(() => null),
      ]);
      setAgents(Array.isArray(ag) ? ag : []);
      setInstances(Array.isArray(inst) ? inst : []);
      const rows = bill?.usage_breakdown_recent?.rows ?? [];
      setQueriesToday(rows.reduce((s, r) => s + (typeof r.events === "number" ? r.events : 0), 0));
      setUsageWindowDays(typeof bill?.usage_breakdown_recent?.days === "number" ? bill.usage_breakdown_recent.days : null);
    } catch (e) {
      onError(e instanceof Error ? e.message : "Could not load agents");
    } finally {
      setLoading(false);
    }
  }, [token, onError]);

  useEffect(() => {
    void load();
  }, [load]);

  const effectivePlanSlug = planSlug ?? "free";
  const agentCap = agentLimitFromPlanSlug(effectivePlanSlug);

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

  const activeAgentsCount = useMemo(() => agents.filter((a) => a.status === "active").length, [agents]);
  const selfEditingCount = useMemo(() => agents.filter((a) => isSelfEditingConfig(a.config)).length, [agents]);
  const totalLayers = useMemo(() => agents.reduce((n, a) => n + (a.layers?.length ?? 0), 0), [agents]);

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
    } else {
      list = [...list].sort((a, b) => new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime());
    }
    return list;
  }, [agents, search, filter, sort]);

  async function remove(id: string, name: string) {
    if (!token || !window.confirm(`Delete agent “${name}”? Memory instances stay as standalone.`)) return;
    onError(null);
    try {
      await deleteAgent(token, id);
      await load();
      onAgentsChanged?.();
    } catch (e) {
      onError(e instanceof Error ? e.message : "Delete failed");
    }
  }

  function avgHealthPct(a: AgentDTO): number {
    const layers = a.layers ?? [];
    if (layers.length === 0) return 0;
    const on = layers.filter((l) => l.enabled).length;
    return Math.round((on / layers.length) * 100);
  }

  const filterPills: { key: FilterKey; label: string }[] = [
    { key: "all", label: "All" },
    { key: "active", label: "Active" },
    { key: "self_editing", label: "Self-editing" },
    { key: "unified", label: "Unified" },
  ];

  return (
    <div className="min-h-0 flex-1" style={{ backgroundColor: PAGE_BG }}>
      <div className="border-b px-7 py-6" style={{ borderColor: BORDER_SCREEN, backgroundColor: PAGE_BG }}>
        <div className="flex flex-wrap items-start justify-between gap-4">
          <h1 className="text-[22px] font-semibold tracking-tight text-ink">Agents</h1>
          <div className="flex flex-wrap items-center gap-5">
            <Link href="/docs/quickstart" className="text-[13px] text-muted hover:text-ink">
              What is an Agent?
            </Link>
            <Link
              href="/agents/new"
              className="inline-flex items-center justify-center rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-white hover:opacity-90"
            >
              + New agent
            </Link>
          </div>
        </div>

        <div className="mt-6 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="flex min-w-0 flex-1 flex-col gap-3 sm:flex-row sm:items-center">
            <div
              className="relative flex h-9 max-w-md flex-1 items-center rounded-lg border bg-white px-3"
              style={{ borderColor: BORDER_SCREEN }}
            >
              <Search className="mr-2 h-4 w-4 shrink-0 text-subtle" aria-hidden />
              <input
                type="search"
                placeholder="Search agents…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                className="h-full min-w-0 flex-1 border-0 bg-transparent text-[13px] text-ink outline-none placeholder:text-subtle"
              />
            </div>
            <div className="flex flex-wrap gap-2">
              {filterPills.map(({ key, label }) => {
                const on = filter === key;
                return (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setFilter(key)}
                    className={clsx(
                      "rounded-full border px-3.5 py-1.5 text-[12px] font-medium transition-colors",
                      on
                        ? "border-ink bg-ink text-white"
                        : "border bg-white text-muted hover:border-border2 hover:text-ink",
                    )}
                    style={on ? undefined : { borderColor: BORDER_SCREEN }}
                  >
                    {label}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="relative flex shrink-0 items-center">
            <select
              value={sort}
              onChange={(e) => setSort(e.target.value as SortKey)}
              className="h-9 cursor-pointer appearance-none rounded-lg border bg-white pl-3 pr-9 text-[13px] text-ink outline-none"
              style={{ borderColor: BORDER_SCREEN }}
            >
              <option value="recent">Sort: Recently updated</option>
              <option value="name">Sort: Name A–Z</option>
            </select>
            <ChevronDown className="pointer-events-none absolute right-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-subtle" />
          </div>
        </div>
      </div>

      <div className="px-7 py-6">
        <section className="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
          <article
            className="rounded-xl border bg-white p-4 shadow-sm"
            style={{ borderColor: BORDER_SCREEN }}
          >
            <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Active agents</div>
            <div className="mt-2 text-[20px] font-semibold tabular-nums text-ink">{activeAgentsCount}</div>
            <div className="mt-1 text-[12px] text-muted">
              ACTIVE AGENTS of {agentCap} on {planLabel.replace(/\s*plan$/i, "")} plan
            </div>
            <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-bg2">
              <div
                className="h-full rounded-full bg-ink transition-all"
                style={{ width: `${Math.min(100, agentCap > 0 ? (activeAgentsCount / agentCap) * 100 : 0)}%` }}
              />
            </div>
          </article>
          <article
            className="rounded-xl border bg-white p-4 shadow-sm"
            style={{ borderColor: BORDER_SCREEN }}
          >
            <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Total queries</div>
            <div className="mt-2 text-[20px] font-semibold tabular-nums text-ink">
              {queriesToday.toLocaleString()}
            </div>
            <div className="mt-1 text-[12px] text-muted">TOTAL QUERIES TODAY</div>
            <div
              className={clsx(
                "mt-2 text-[12px] font-medium",
                queriesToday > 0 ? "text-success-text" : "text-subtle",
              )}
            >
              {usageWindowDays != null
                ? `Rolling ${usageWindowDays}d · ${queriesToday.toLocaleString()} billed events`
                : "Connect API activity to populate"}
            </div>
          </article>
          <article
            className="rounded-xl border bg-white p-4 shadow-sm"
            style={{ borderColor: BORDER_SCREEN }}
          >
            <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Self-editing agents</div>
            <div className="mt-2 text-[20px] font-semibold tabular-nums text-ink">{selfEditingCount}</div>
            <div className="mt-1 text-[12px] text-muted">SELF-EDITING AGENTS</div>
            <div className="mt-2 text-[12px] text-subtle">Managing their memory via tools</div>
          </article>
          <article
            className="rounded-xl border bg-white p-4 shadow-sm"
            style={{ borderColor: BORDER_SCREEN }}
          >
            <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Total layers</div>
            <div className="mt-2 text-[20px] font-semibold tabular-nums text-ink">{totalLayers}</div>
            <div className="mt-1 text-[12px] text-muted">TOTAL LAYERS ATTACHED</div>
            <div className="mt-2 text-[12px] text-subtle">Across {agents.length} agent{agents.length === 1 ? "" : "s"}</div>
          </article>
        </section>

        {loading ? (
          <p className="mt-8 text-[13px] text-muted">Loading…</p>
        ) : (
          <>
            <div className="mt-8 grid grid-cols-1 gap-4 lg:grid-cols-2">
              {filteredSorted.map((a) => {
                const layers = [...(a.layers ?? [])].sort((x, y) => x.priority - y.priority);
                const selfSe = isSelfEditingConfig(a.config);
                const ms = mergeStrategyLabel(a.config);
                const health = avgHealthPct(a);
                const healthColor = health >= 85 ? "#3b6d11" : "#ba7517";
                const paused = a.status === "paused";

                return (
                  <article
                    key={a.id}
                    className={clsx(
                      "relative rounded-xl border bg-white p-4 shadow-sm",
                      paused && "ring-1 ring-warn-border ring-offset-0",
                    )}
                    style={{ borderColor: BORDER_SCREEN }}
                  >
                    {paused ? (
                      <div className="absolute right-4 top-4">
                        <Link
                          href={`/agents/${encodeURIComponent(a.id)}`}
                          className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
                        >
                          Query
                        </Link>
                      </div>
                    ) : null}
                    <div className={clsx("flex gap-3", paused && "pr-24")}>
                      <span className="flex h-10 w-10 shrink-0 items-center justify-center text-[22px]" aria-hidden>
                        {emojiForName(a.name)}
                      </span>
                      <div className="min-w-0 flex-1">
                        <Link
                          href={`/agents/${encodeURIComponent(a.id)}`}
                          className="text-[15px] font-semibold text-ink hover:text-accent"
                        >
                          {a.name}
                        </Link>
                        {a.description ? (
                          <p className="mt-1 line-clamp-2 text-[12px] leading-snug text-muted">{a.description}</p>
                        ) : null}
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <span
                            className={clsx(
                              "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium",
                              a.status === "active" ? "bg-success-bg text-success-text" : "bg-warn-bg text-warn-text",
                            )}
                          >
                            <span className={clsx("h-1.5 w-1.5 rounded-full", a.status === "active" ? "bg-success" : "bg-warn")} />
                            {a.status}
                          </span>
                          {selfSe ? (
                            <span
                              className="rounded-full border border-accent bg-accent-bg px-2 py-0.5 text-[11px] font-medium text-accent"
                            >
                              self-editing
                            </span>
                          ) : null}
                          <span className="text-[11px] font-medium text-subtle">{layers.length} layers</span>
                          {paused ? (
                            <span className="rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-medium text-warn-text">
                              Paused
                            </span>
                          ) : null}
                        </div>
                      </div>
                    </div>

                    <div className="mt-4 grid grid-cols-3 gap-3 border-t pt-4" style={{ borderColor: BORDER_SCREEN }}>
                      <div>
                        <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">Queries/day</div>
                        <div className="mt-1 text-[15px] font-semibold tabular-nums text-ink">—</div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">Avg health</div>
                        <div className="mt-1 flex items-baseline gap-2">
                          <span className="text-[15px] font-semibold tabular-nums text-ink">{health}%</span>
                        </div>
                        <div className="mt-1.5 h-0.5 overflow-hidden rounded-full bg-bg2">
                          <div className="h-full rounded-full" style={{ width: `${health}%`, backgroundColor: healthColor }} />
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">Avg latency</div>
                        <div className="mt-1 text-[15px] font-semibold tabular-nums text-ink">—</div>
                      </div>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-1.5">
                      {layers.map((l) => {
                        const st = memoryPill(l.memory_type);
                        return (
                          <span
                            key={l.instance_id}
                            className="rounded-md px-2 py-0.5 text-[10px] font-semibold"
                            style={{ backgroundColor: st.bg, color: st.fg }}
                          >
                            {st.label}
                          </span>
                        );
                      })}
                      {ms ? (
                        <span className="ml-auto text-[11px] font-medium capitalize text-subtle">{ms}</span>
                      ) : null}
                    </div>

                    <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t pt-3 text-[11px] text-subtle" style={{ borderColor: BORDER_SCREEN }}>
                      <span>
                        Updated {formatRelative(a.updated_at)} · <span className="text-muted">{synthesisLabel(a.config)}</span>
                      </span>
                      <div className="flex items-center gap-2">
                        <Link
                          href={`/agents/${encodeURIComponent(a.id)}`}
                          className="font-medium text-ink hover:text-accent"
                        >
                          Open →
                        </Link>
                        <button
                          type="button"
                          onClick={() => void remove(a.id, a.name)}
                          className="font-medium text-error hover:underline"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  </article>
                );
              })}

              <Link
                href="/agents/new"
                className="flex min-h-[200px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed bg-white p-6 text-center shadow-sm transition-colors hover:border-border2 hover:bg-bg2"
                style={{ borderColor: "#9ca3af" }}
              >
                <div className="flex h-10 w-10 items-center justify-center rounded-full border border-dashed border-subtle text-subtle">
                  <Plus className="h-5 w-5" strokeWidth={1.5} />
                </div>
                <div className="text-[13px] font-medium text-ink">New agent</div>
                <p className="max-w-[240px] text-[12px] leading-snug text-muted">
                  Combine memory instances into a unified query endpoint.
                </p>
              </Link>
            </div>

            <section className="mt-12">
              <div className="mb-4 flex flex-wrap items-baseline justify-between gap-2">
                <h2 className="text-[15px] font-semibold text-ink">Standalone instances</h2>
                <span className="text-[12px] text-subtle">Not attached to any agent</span>
              </div>
              <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
                {standaloneInstances.slice(0, 6).map((inst) => {
                  const st = memoryPill(inst.memory_type);
                  return (
                    <Link
                      key={inst.id}
                      href={`/instances/${encodeURIComponent(inst.id)}`}
                      className="block rounded-xl border bg-white p-4 shadow-sm transition-colors hover:border-border2"
                      style={{ borderColor: BORDER_SCREEN }}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[13px] font-semibold text-ink">{inst.name}</div>
                          <div className="mt-2 text-[11px] font-medium text-muted">Standalone memory · open instance</div>
                        </div>
                        <span
                          className="shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold"
                          style={{ backgroundColor: st.bg, color: st.fg }}
                        >
                          {st.label}
                        </span>
                      </div>
                    </Link>
                  );
                })}
              </div>
              <Link
                href="/instances/new"
                className="mt-4 flex h-11 w-full items-center justify-center gap-2 rounded-xl border bg-white text-[13px] font-medium text-ink shadow-sm hover:bg-bg2"
                style={{ borderColor: BORDER_SCREEN }}
              >
                <Plus className="h-4 w-4" strokeWidth={2} />
                New standalone instance
              </Link>
            </section>
          </>
        )}
      </div>
    </div>
  );
}
