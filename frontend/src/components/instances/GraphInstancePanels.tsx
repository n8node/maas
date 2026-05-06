"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useMemo, useState } from "react";
import clsx from "clsx";

import {
  getGraphStats,
  ingestInstance,
  listGraphEntities,
  listGraphRelations,
  listGraphRepairQueue,
  patchInstance,
  queryInstance,
  traverseGraph,
  type GraphEntityDTO,
  type GraphRelationDTO,
  type GraphRepairItemDTO,
  type GraphStatsDTO,
  type MemoryInstanceDTO,
} from "@/lib/api";
import { MemoryTypePillsRow } from "@/components/instances/MemoryTypePillsRow";
import { getToken } from "@/lib/token";

type GraphTab = "playground" | "entities" | "relations" | "repair" | "settings";

const gCol = "#993c1d";
const gBg = "#faece7";

const SECTION_LABEL = "mb-3 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle";
const CARD = "rounded-[12px] border border-border bg-bg";

function typeColors(t: string): { col: string; bg: string } {
  const m: Record<string, { col: string; bg: string }> = {
    product: { col: "#185fa5", bg: "#e6f1fb" },
    component: { col: "#534ab7", bg: "#eeedfe" },
    infrastructure: { col: "#3b6d11", bg: "#eaf3de" },
    person: { col: "#993556", bg: "#fbeaf0" },
    organization: { col: "#854f0b", bg: "#faeeda" },
    note: { col: "#888780", bg: "#f3f2ef" },
    entity: { col: gCol, bg: gBg },
    concept: { col: "#534ab7", bg: "#eeedfe" },
  };
  return m[t.toLowerCase()] ?? { col: gCol, bg: gBg };
}

function formatGraphInstanceId(id: string): string {
  const c = id.replace(/-/g, "");
  return `inst_${c.slice(0, 6)}`;
}

function formatCreatedDate(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "—";
  return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function tabUnderlineColor(tab: GraphTab, active: GraphTab): string | undefined {
  if (tab !== active) return undefined;
  if (tab === "entities" || tab === "relations") return gCol;
  return "#1a1a1a";
}

function ConfidenceBar({ value }: { value: number }) {
  const pct = Math.round(Math.min(1, Math.max(0, value)) * 100);
  return (
    <div className="flex min-w-[120px] items-center gap-2">
      <div className="h-1.5 w-[72px] shrink-0 overflow-hidden rounded-full bg-bg2">
        <div className="h-full rounded-full bg-[#993c1d]" style={{ width: `${pct}%` }} />
      </div>
      <span className="text-[12px] font-medium tabular-nums text-ink">{value.toFixed(2)}</span>
    </div>
  );
}

const GRAPH_VIZ_W = 560;
const GRAPH_VIZ_H = 300;
const GRAPH_MAX_NODES = 90;

/** Edges for layout: active relations with both endpoints in the chosen entity set. */
function activeGraphEdges(relations: GraphRelationDTO[]): Array<{ from: string; to: string; label: string }> {
  return relations
    .filter((r) => r.state !== "archived")
    .map((r) => ({
      from: r.from_entity_id,
      to: r.to_entity_id,
      label: r.relation_type || "related",
    }));
}

function computeForceLayout(
  nodeIds: string[],
  edges: Array<{ from: string; to: string }>,
  width: number,
  height: number,
): Map<string, { x: number; y: number }> {
  const n = nodeIds.length;
  const pos = new Map<string, { x: number; y: number }>();
  const cx = width / 2;
  const cy = height / 2;
  const idSet = new Set(nodeIds);
  for (let i = 0; i < n; i++) {
    const angle = (2 * Math.PI * i) / Math.max(n, 1);
    const r0 = Math.min(width, height) * 0.32;
    pos.set(nodeIds[i], { x: cx + r0 * Math.cos(angle), y: cy + r0 * Math.sin(angle) });
  }
  const area = width * height;
  const k = Math.sqrt(area / Math.max(n, 1));
  const edgeList = edges.filter((e) => idSet.has(e.from) && idSet.has(e.to));
  const iterations = n <= 20 ? 140 : n <= 50 ? 100 : 70;
  for (let iter = 0; iter < iterations; iter++) {
    const disp = new Map<string, { dx: number; dy: number }>();
    for (const id of nodeIds) disp.set(id, { dx: 0, dy: 0 });

    for (let i = 0; i < n; i++) {
      for (let j = i + 1; j < n; j++) {
        const a = nodeIds[i];
        const b = nodeIds[j];
        const pa = pos.get(a)!;
        const pb = pos.get(b)!;
        let dx = pa.x - pb.x;
        let dy = pa.y - pb.y;
        const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
        const f = (k * k) / dist;
        dx = (dx / dist) * f;
        dy = (dy / dist) * f;
        disp.get(a)!.dx += dx;
        disp.get(a)!.dy += dy;
        disp.get(b)!.dx -= dx;
        disp.get(b)!.dy -= dy;
      }
    }

    for (const e of edgeList) {
      const pa = pos.get(e.from)!;
      const pb = pos.get(e.to)!;
      let dx = pb.x - pa.x;
      let dy = pb.y - pa.y;
      const dist = Math.sqrt(dx * dx + dy * dy) || 0.01;
      const f = ((dist * dist) / k) * 0.06;
      dx = (dx / dist) * f;
      dy = (dy / dist) * f;
      disp.get(e.from)!.dx += dx;
      disp.get(e.from)!.dy += dy;
      disp.get(e.to)!.dx -= dx;
      disp.get(e.to)!.dy -= dy;
    }

    const t = iter < iterations * 0.65 ? 1 : 0.55;
    for (const id of nodeIds) {
      const p = pos.get(id)!;
      disp.get(id)!.dx += (cx - p.x) * 0.02;
      disp.get(id)!.dy += (cy - p.y) * 0.02;
    }

    const padX = 52;
    const padY = 44;
    for (const id of nodeIds) {
      const p = pos.get(id)!;
      const d = disp.get(id)!;
      const len = Math.sqrt(d.dx * d.dx + d.dy * d.dy) || 1;
      const cap = Math.min(len, 14) / len;
      p.x += d.dx * cap * t;
      p.y += d.dy * cap * t;
      p.x = Math.max(padX, Math.min(width - padX, p.x));
      p.y = Math.max(padY, Math.min(height - padY, p.y));
    }
  }
  return pos;
}

function shortenEdge(x1: number, y1: number, x2: number, y2: number, r1: number, r2: number) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len = Math.sqrt(dx * dx + dy * dy) || 1;
  const ux = dx / len;
  const uy = dy / len;
  return {
    x1: x1 + ux * r1,
    y1: y1 + uy * r1,
    x2: x2 - ux * r2,
    y2: y2 - uy * r2,
  };
}

function truncateLabel(s: string, max: number): string {
  const t = s.trim();
  if (t.length <= max) return t;
  return t.slice(0, max - 1) + "…";
}

function GraphLiveSchema({
  entities,
  relations,
  highlightQuery,
  onSelectEntityName,
}: {
  entities: GraphEntityDTO[];
  relations: GraphRelationDTO[];
  highlightQuery: string;
  onSelectEntityName?: (name: string) => void;
}) {
  const { nodeById, positions, edges, omittedEntityCount } = useMemo(() => {
    const sorted = [...entities].sort((a, b) => (b.relation_count ?? 0) - (a.relation_count ?? 0));
    const picked = sorted.slice(0, GRAPH_MAX_NODES);
    const nodeById = new Map(picked.map((e) => [e.id, e]));
    const nodeIds = picked.map((e) => e.id);
    const rawEdges = activeGraphEdges(relations).filter((e) => nodeById.has(e.from) && nodeById.has(e.to));
    const positions = computeForceLayout(nodeIds, rawEdges, GRAPH_VIZ_W, GRAPH_VIZ_H);
    return {
      nodeById,
      positions,
      edges: rawEdges,
      omittedEntityCount: Math.max(0, entities.length - picked.length),
    };
  }, [entities, relations]);

  const q = highlightQuery.trim().toLowerCase();
  const highlightId = q
    ? [...nodeById.values()].find((e) => e.id.toLowerCase() === q || e.name.toLowerCase() === q)?.id
    : undefined;

  const arrowMarkerId = `arrow-graph-${useId().replace(/:/g, "")}`;

  if (entities.length === 0) {
    return (
      <div className="flex min-h-[220px] flex-col items-center justify-center rounded-lg border border-dashed border-border2 bg-bg2/60 px-4 py-8 text-center">
        <p className="text-[13px] font-medium text-muted">No entities yet</p>
        <p className="mt-1 max-w-sm text-[12px] leading-relaxed text-subtle">
          Ingest text on the right to extract entities and relations. The diagram updates automatically.
        </p>
      </div>
    );
  }

  const NODE_R = 22;

  return (
    <div>
      <svg
        width="100%"
        height={GRAPH_VIZ_H}
        viewBox={`0 0 ${GRAPH_VIZ_W} ${GRAPH_VIZ_H}`}
        xmlns="http://www.w3.org/2000/svg"
        className="block select-none"
        role="img"
        aria-label="Graph of entities and relations"
      >
        <defs>
          <marker id={arrowMarkerId} markerWidth="8" markerHeight="8" refX="7" refY="4" orient="auto">
            <path d="M0,0 L8,4 L0,8 Z" fill="#d3d1c7" />
          </marker>
        </defs>
        {edges.map((e, i) => {
          const p1 = positions.get(e.from);
          const p2 = positions.get(e.to);
          if (!p1 || !p2) return null;
          const line = shortenEdge(p1.x, p1.y, p2.x, p2.y, NODE_R, NODE_R);
          const mx = (line.x1 + line.x2) / 2;
          const my = (line.y1 + line.y2) / 2;
          const label = truncateLabel(e.label.replace(/_/g, " "), 14);
          return (
            <g key={`${e.from}-${e.to}-${i}`}>
              <line
                x1={line.x1}
                y1={line.y1}
                x2={line.x2}
                y2={line.y2}
                stroke="#d3d1c7"
                strokeWidth={1.25}
                markerEnd={`url(#${arrowMarkerId})`}
              />
              <text x={mx} y={my - 4} fontSize="7.5" fill="#888780" textAnchor="middle">
                {label}
              </text>
            </g>
          );
        })}
        {[...nodeById.values()].map((ent) => {
          const p = positions.get(ent.id);
          if (!p) return null;
          const { col, bg } = typeColors(ent.entity_type || "entity");
          const active = highlightId === ent.id;
          const r = NODE_R;
          const label = truncateLabel(ent.name, 13);
          return (
            <g
              key={ent.id}
              className={onSelectEntityName ? "cursor-pointer" : undefined}
              onClick={() => onSelectEntityName?.(ent.name)}
              onKeyDown={(ev) => {
                if (onSelectEntityName && (ev.key === "Enter" || ev.key === " ")) {
                  ev.preventDefault();
                  onSelectEntityName(ent.name);
                }
              }}
              {...(onSelectEntityName ? { tabIndex: 0, role: "button" } : {})}
            >
              <circle
                cx={p.x}
                cy={p.y}
                r={r}
                fill={bg}
                stroke={col}
                strokeWidth={active ? 2.8 : 1.5}
                style={{ filter: active ? "drop-shadow(0 0 4px rgba(153,60,29,0.35))" : undefined }}
              />
              <title>{`${ent.name} · ${ent.entity_type}`}</title>
              <text
                x={p.x}
                y={p.y + 4}
                fontSize="8.5"
                fontWeight="500"
                fill={col}
                textAnchor="middle"
              >
                {label}
              </text>
            </g>
          );
        })}
      </svg>
      {omittedEntityCount > 0 ? (
        <p className="mt-2 text-[10px] text-subtle">
          Showing {nodeById.size} of {entities.length} entities (dense layouts are capped). Open{" "}
          <strong className="font-medium text-muted">Entities</strong> for the full list.
        </p>
      ) : (
        <p className="mt-2 text-[10px] text-subtle">
          Click a node to set the traverse start. Matches the{" "}
          <strong className="font-medium text-muted">Start entity</strong> field when it equals name or id.
        </p>
      )}
    </div>
  );
}

function GraphKpiCell({
  value,
  label,
  sub,
  className,
}: {
  value: string;
  label: string;
  sub: string;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "min-w-0 border-b border-border px-3 py-3 sm:px-4 sm:py-4 lg:border-b-0 lg:border-r lg:border-border lg:py-4 lg:last:border-r-0",
        className,
      )}
    >
      <div className="text-2xl font-medium tracking-tight text-ink">{value}</div>
      <div className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">{label}</div>
      <div className="mt-0.5 text-[11px] text-muted">{sub}</div>
    </div>
  );
}

export function GraphInstancePanels({
  instanceId,
  inst,
  onRefreshInstance,
  onDeleteInstance,
}: {
  instanceId: string;
  inst: MemoryInstanceDTO;
  onRefreshInstance: () => void;
  onDeleteInstance: () => void | Promise<void>;
}) {
  const token = getToken() ?? "";
  const [tab, setTab] = useState<GraphTab>("playground");
  const [settingsBusy, setSettingsBusy] = useState(false);

  const [stats, setStats] = useState<GraphStatsDTO | null>(null);
  const [entities, setEntities] = useState<GraphEntityDTO[]>([]);
  const [relations, setRelations] = useState<GraphRelationDTO[]>([]);
  const [repairItems, setRepairItems] = useState<GraphRepairItemDTO[]>([]);
  const [dataErr, setDataErr] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [startEntity, setStartEntity] = useState("");
  const [traverseDepth, setTraverseDepth] = useState("2");
  const [traverseBusy, setTraverseBusy] = useState(false);
  const [traverseText, setTraverseText] = useState("");
  const [traverseMeta, setTraverseMeta] = useState("");

  const [ingestText, setIngestText] = useState(
    "Redis caches API responses. Rate Limiter depends on Redis. API Layer enables Rate Limiter.",
  );
  const [ingestBusy, setIngestBusy] = useState(false);
  const [ingestMsg, setIngestMsg] = useState<string | null>(null);

  const [queryText, setQueryText] = useState("Redis");
  const [queryBusy, setQueryBusy] = useState(false);
  const [queryAnswer, setQueryAnswer] = useState<string | null>(null);

  const idLabel = useMemo(() => formatGraphInstanceId(inst.id || "00000000"), [inst.id]);
  const createdLabel = useMemo(() => formatCreatedDate(inst.created_at), [inst.created_at]);
  const statusLabel = inst.status ? inst.status.charAt(0).toUpperCase() + inst.status.slice(1) : "—";

  const loadGraphData = useCallback(async () => {
    if (!token || !instanceId) return;
    setDataErr(null);
    try {
      const [s, e, rel, rep] = await Promise.all([
        getGraphStats(token, instanceId),
        listGraphEntities(token, instanceId, 200),
        listGraphRelations(token, instanceId, 400),
        listGraphRepairQueue(token, instanceId, 100),
      ]);
      setStats(s);
      setEntities(e);
      setRelations(rel);
      setRepairItems(rep);
    } catch (err) {
      setDataErr(err instanceof Error ? err.message : "Could not load graph data");
    }
  }, [token, instanceId]);

  useEffect(() => {
    void loadGraphData();
  }, [loadGraphData, refreshKey]);

  async function runIngestExtract() {
    if (!token) return;
    const t = ingestText.trim();
    if (!t) return;
    setIngestBusy(true);
    setIngestMsg(null);
    try {
      const res = await ingestInstance(token, instanceId, {
        text: t,
        source_label: "graph-playground",
      });
      const parts: string[] = [];
      if (typeof res.graph_entities_added === "number") {
        parts.push(`${res.graph_entities_added} entities`);
      }
      if (typeof res.graph_relations_added === "number") {
        parts.push(`${res.graph_relations_added} relations`);
      }
      const summary = parts.length > 0 ? parts.join(", ") : "completed";
      setIngestMsg(
        `${summary} · ${res.tokens_consumed} tokens${res.graph_extraction_note ? `. ${res.graph_extraction_note}` : ""}`,
      );
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setIngestMsg(e instanceof Error ? e.message : "Ingest failed");
    } finally {
      setIngestBusy(false);
    }
  }

  async function runTraverse() {
    if (!token) return;
    const d = Math.min(5, Math.max(1, parseInt(traverseDepth, 10) || 2));
    const seed = startEntity.trim();
    setTraverseBusy(true);
    setTraverseText("");
    setTraverseMeta("");
    try {
      const body: { start_name?: string; start_entity_id?: string; depth?: number } = { depth: d };
      if (seed.match(/^[0-9a-f-]{36}$/i)) {
        body.start_entity_id = seed;
      } else if (seed) {
        body.start_name = seed;
      } else {
        setTraverseText("Enter a start entity name or UUID.");
        setTraverseBusy(false);
        return;
      }
      const res = await traverseGraph(token, instanceId, body);
      const lines: string[] = [];
      for (const e of res.edges) {
        lines.push(`${e.from_name} —[${e.relation_type}]→ ${e.to_name} (conf ${e.confidence.toFixed(2)})`);
      }
      setTraverseText(lines.length > 0 ? lines.join("\n") : "No outgoing edges in this depth.");
      setTraverseMeta(`Depth ${res.depth} · ${res.edges.length} edges · ${res.entities_visited} entities visited`);
      setRefreshKey((k) => k + 1);
    } catch (e) {
      setTraverseText(e instanceof Error ? e.message : "Traverse failed");
    } finally {
      setTraverseBusy(false);
    }
  }

  async function runQuery() {
    if (!token) return;
    const q = queryText.trim();
    if (!q) return;
    setQueryBusy(true);
    setQueryAnswer(null);
    try {
      const res = await queryInstance(token, instanceId, { query: q, top_k: 8 });
      setQueryAnswer(res.message + (res.citations?.length ? `\n\nCitations: ${res.citations.length}` : ""));
    } catch (e) {
      setQueryAnswer(e instanceof Error ? e.message : "Query failed");
    } finally {
      setQueryBusy(false);
    }
  }

  async function onPauseToggle() {
    if (!token) return;
    setSettingsBusy(true);
    try {
      await patchInstance(token, instanceId, {
        status: inst.status === "active" ? "paused" : "active",
      });
      await onRefreshInstance();
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Could not update status");
    } finally {
      setSettingsBusy(false);
    }
  }

  async function onDangerDelete() {
    await onDeleteInstance();
  }

  const tabs: [GraphTab, string][] = [
    ["playground", "Playground"],
    ["entities", "Entities"],
    ["relations", "Relations"],
    ["repair", "Repair queue"],
    ["settings", "Settings"],
  ];

  const fmtInt = (n: number) => n.toLocaleString();

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col bg-bg3">
      <div className="border-b border-border bg-accent-bg px-4 py-3 text-[12px] leading-relaxed text-accent sm:px-6 lg:px-7">
        <strong className="font-medium text-ink">Graph memory:</strong>{" "}
        <span className="text-muted">
          Ingest extracts entities and relations via the language model when API access is configured on the server. Otherwise a
          single fallback entity is stored. Traverse and search operate on stored nodes and edges.
        </span>
      </div>
      <div className="border-b border-border bg-bg px-4 py-3 sm:px-6 lg:px-7">
        <MemoryTypePillsRow activeId="graph" />
      </div>

      {dataErr ? (
        <div className="border-b border-error-border bg-error-bg px-4 py-2 text-[12px] text-error sm:px-6">{dataErr}</div>
      ) : null}

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-bg px-4 py-3 sm:px-6 lg:px-7">
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <Link href="/instances" className="hover:text-ink">
            Instances
          </Link>
          <span className="text-border2">›</span>
          <span className="font-semibold text-ink">{inst.name}</span>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span
            className="inline-flex items-center gap-1.5 rounded-full border border-border2 px-2.5 py-1 text-[12px] text-muted"
            style={{ backgroundColor: "#faeeda" }}
          >
            <span className="h-2 w-2 shrink-0 rounded-full bg-[#ba7517]" aria-hidden />
            {statusLabel}
          </span>
          <button
            type="button"
            onClick={() => void loadGraphData()}
            className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
          >
            Refresh data
          </button>
          <button
            type="button"
            onClick={() => setTab("repair")}
            className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
          >
            Repair queue
          </button>
          <button
            type="button"
            onClick={() => setTab("settings")}
            className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
          >
            Settings
          </button>
          <button
            type="button"
            onClick={() => setTab("playground")}
            className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bg hover:opacity-90"
          >
            Ingest
          </button>
        </div>
      </div>

      <div className="grid w-full min-w-0 grid-cols-2 border-b border-border bg-bg sm:grid-cols-3 lg:grid-cols-5">
        <GraphKpiCell
          value={stats ? fmtInt(stats.entities_count) : "—"}
          label="Entities"
          sub={stats ? `${fmtInt(stats.entity_types_count)} types` : "loading"}
        />
        <GraphKpiCell
          value={stats ? fmtInt(stats.relations_count) : "—"}
          label="Relations"
          sub="stored edges"
        />
        <GraphKpiCell
          value={stats ? fmtInt(stats.repair_open_count) : "—"}
          label="Repair queue"
          sub="open items"
        />
        <GraphKpiCell
          value={stats ? stats.avg_confidence.toFixed(2) : "—"}
          label="Avg confidence"
          sub={stats ? `${fmtInt(stats.disputed_count)} disputed` : ""}
        />
        <GraphKpiCell
          value={stats && stats.entities_count > 0 ? "OK" : "—"}
          label="Ingest"
          sub="LLM extract when configured"
          className="lg:border-r-0"
        />
      </div>

      <div className="border-b border-border bg-bg px-4 sm:px-6 lg:px-7">
        <nav className="flex flex-wrap gap-1 pt-1" aria-label="Graph instance">
          {tabs.map(([id, label]) => {
            const active = tab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={clsx(
                  "-mb-px border-b-2 px-3 py-3 text-[13px] transition-colors",
                  active ? "font-medium text-ink" : "border-transparent text-muted hover:text-ink",
                )}
                style={
                  active
                    ? { borderBottomColor: tabUnderlineColor(id, tab) ?? "#1a1a1a" }
                    : { borderBottomColor: "transparent" }
                }
              >
                {label}
              </button>
            );
          })}
        </nav>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {tab === "playground" ? (
          <div className="grid w-full min-w-0 grid-cols-1 gap-5 px-4 py-6 lg:grid-cols-2 lg:gap-6 sm:px-6 lg:px-7">
            <div className={clsx(CARD, "p-4 sm:p-5")}>
              <h2 className={SECTION_LABEL}>Live graph</h2>
              <GraphLiveSchema
                entities={entities}
                relations={relations}
                highlightQuery={startEntity}
                onSelectEntityName={(name) => setStartEntity(name)}
              />
              <div className="mt-4 flex flex-wrap items-end gap-2">
                <label className="min-w-[140px] flex-1">
                  <span className="mb-1 block text-[11px] text-subtle">Start entity (name or id)</span>
                  <input
                    className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-2.5 text-[13px] text-ink outline-none focus:border-[#c04d25]"
                    placeholder="Entity name"
                    value={startEntity}
                    onChange={(e) => setStartEntity(e.target.value)}
                  />
                </label>
                <label>
                  <span className="mb-1 block text-[11px] text-subtle">Depth</span>
                  <select
                    className="h-[34px] cursor-pointer rounded-lg border border-border2 bg-bg px-2.5 text-[13px] text-ink outline-none focus:border-[#c04d25]"
                    value={traverseDepth}
                    onChange={(e) => setTraverseDepth(e.target.value)}
                  >
                    <option value="1">depth 1</option>
                    <option value="2">depth 2</option>
                    <option value="3">depth 3</option>
                    <option value="4">depth 4</option>
                  </select>
                </label>
                <button
                  type="button"
                  disabled={traverseBusy}
                  onClick={() => void runTraverse()}
                  className="h-[34px] rounded-lg bg-ink px-4 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                >
                  {traverseBusy ? "…" : "Traverse"}
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-5">
              <div className={clsx(CARD, "p-4 sm:p-5")}>
                <h2 className={SECTION_LABEL}>Traverse result</h2>
                <pre className="max-h-[200px] overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed text-ink">
                  {traverseText || "Run traverse after ingest."}
                </pre>
                {traverseMeta ? <p className="mt-3 text-[11px] text-subtle">{traverseMeta}</p> : null}
              </div>
              <div className={clsx(CARD, "p-4 sm:p-5")}>
                <h2 className={SECTION_LABEL}>Query graph</h2>
                <input
                  className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-2.5 text-[13px] text-ink outline-none focus:border-[#c04d25]"
                  value={queryText}
                  onChange={(e) => setQueryText(e.target.value)}
                  placeholder="Search entities…"
                />
                <button
                  type="button"
                  disabled={queryBusy || !queryText.trim()}
                  onClick={() => void runQuery()}
                  className="mt-2 rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                >
                  {queryBusy ? "…" : "Run query"}
                </button>
                {queryAnswer ? (
                  <pre className="mt-3 max-h-[180px] overflow-auto whitespace-pre-wrap font-mono text-[12px] text-muted">{queryAnswer}</pre>
                ) : null}
              </div>
              <div className={clsx(CARD, "p-4 sm:p-5")}>
                <h2 className={SECTION_LABEL}>Ingest text → extract graph</h2>
                <textarea
                  className="min-h-[100px] w-full resize-y rounded-lg border border-border2 bg-bg px-3 py-2 text-[13px] text-ink outline-none focus:border-[#c04d25]"
                  value={ingestText}
                  onChange={(e) => setIngestText(e.target.value)}
                />
                <div className="mt-3">
                  <button
                    type="button"
                    disabled={ingestBusy || !ingestText.trim()}
                    onClick={() => void runIngestExtract()}
                    className="rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                  >
                    {ingestBusy ? "Sending…" : "Extract & Ingest"}
                  </button>
                  {ingestMsg ? <p className="mt-2 text-[12px] text-muted">{ingestMsg}</p> : null}
                </div>
              </div>
            </div>
          </div>
        ) : null}

        {tab === "entities" ? (
          <div className="px-4 py-6 sm:px-6 lg:px-7">
            <div className={clsx(CARD, "overflow-hidden")}>
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-bg2">
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Entity</th>
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Type</th>
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Confidence</th>
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Relations</th>
                  </tr>
                </thead>
                <tbody>
                  {entities.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-4 py-6 text-center text-[13px] text-muted">
                        No entities yet. Ingest text from Playground.
                      </td>
                    </tr>
                  ) : (
                    entities.map((row) => {
                      const st = typeColors(row.entity_type);
                      return (
                        <tr key={row.id} className="border-b border-border last:border-0">
                          <td className="px-4 py-3 font-medium text-ink">
                            <div>{row.name}</div>
                            {row.description ? (
                              <div className="mt-0.5 line-clamp-2 text-[11px] font-normal text-muted">{row.description}</div>
                            ) : null}
                          </td>
                          <td className="px-4 py-3">
                            <span
                              className="inline-flex rounded-md px-2 py-0.5 text-[11px] font-medium"
                              style={{ color: st.col, backgroundColor: st.bg }}
                            >
                              {row.entity_type}
                            </span>
                          </td>
                          <td className="px-4 py-3">
                            <ConfidenceBar value={row.confidence} />
                          </td>
                          <td className="px-4 py-3 tabular-nums text-muted">{row.relation_count}</td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {tab === "relations" ? (
          <div className="px-4 py-6 sm:px-6 lg:px-7">
            <div className={clsx(CARD, "overflow-hidden")}>
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-bg2">
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">From</th>
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Relation</th>
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">To</th>
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Confidence</th>
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">State</th>
                  </tr>
                </thead>
                <tbody>
                  {relations.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-[13px] text-muted">
                        No relations yet.
                      </td>
                    </tr>
                  ) : (
                    relations.map((row) => (
                      <tr key={row.id} className="border-b border-border last:border-0">
                        <td className="px-4 py-3 font-medium text-ink">{row.from_name}</td>
                        <td className="px-4 py-3">
                          <span
                            className="inline-flex rounded-full border border-[#993c1d] px-2 py-0.5 text-[11px] font-medium text-[#993c1d]"
                            style={{ backgroundColor: gBg }}
                          >
                            {row.relation_type}
                          </span>
                        </td>
                        <td className="px-4 py-3 font-medium text-ink">{row.to_name}</td>
                        <td className="px-4 py-3">
                          <ConfidenceBar value={row.confidence} />
                        </td>
                        <td className="px-4 py-3">
                          {row.state === "active" ? (
                            <span className="inline-flex rounded-full bg-[#eaf3de] px-2 py-0.5 text-[11px] font-medium text-[#3b6d11]">
                              active
                            </span>
                          ) : (
                            <span className="inline-flex rounded-full border border-[#f09595] bg-[#fcebeb] px-2 py-0.5 text-[11px] font-medium text-[#a32d2d]">
                              {row.state}
                            </span>
                          )}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}

        {tab === "repair" ? (
          <div className="px-4 py-6 sm:px-6 lg:px-7">
            <div
              className="mb-5 flex flex-col gap-3 rounded-[12px] border px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between"
              style={{ borderColor: "#e8c9bf", backgroundColor: gBg }}
            >
              <div>
                <div className="text-[13px] font-semibold text-[#993c1d]">
                  {repairItems.length} open in repair queue
                </div>
                <div className="mt-0.5 text-[12px] text-[#993c1d]/90">
                  Items are created when extraction skips relations or flags low-confidence edges.
                </div>
              </div>
            </div>
            <div className={clsx(CARD, "divide-y divide-border")}>
              {repairItems.length === 0 ? (
                <div className="px-4 py-8 text-center text-[13px] text-muted">Repair queue is empty.</div>
              ) : (
                repairItems.map((item) => {
                  const pri = item.priority === "high" ? "H" : item.priority === "low" ? "L" : "M";
                  const dot = item.priority === "high" ? "#a32d2d" : item.priority === "low" ? "#888780" : "#ba7517";
                  return (
                    <div key={item.id} className="flex items-start gap-3 px-4 py-3.5">
                      <div
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
                        style={{ backgroundColor: dot }}
                      >
                        {pri}
                      </div>
                      <div className="min-w-0 flex-1">
                        <div className="text-[13px] font-medium text-ink">{item.reason}</div>
                        <div className="mt-0.5 text-[11px] text-muted">
                          {item.created_at}
                          {item.entity_id ? ` · entity ${item.entity_id.slice(0, 8)}…` : ""}
                          {item.relation_id ? ` · relation ${item.relation_id.slice(0, 8)}…` : ""}
                        </div>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        ) : null}

        {tab === "settings" ? (
          <div className="px-4 py-6 sm:px-6 lg:px-7">
            <div className="mx-auto grid max-w-4xl grid-cols-1 gap-5 lg:grid-cols-2">
              <div className={clsx(CARD, "p-5")}>
                <h2 className={SECTION_LABEL}>Basic</h2>
                <dl className="divide-y divide-border">
                  {(
                    [
                      ["Name", inst.name],
                      ["Type", "Graph"],
                      ["Created", createdLabel],
                      ["Instance ID", idLabel],
                    ] as const
                  ).map(([k, v]) => (
                    <div key={k} className="flex items-center justify-between gap-4 py-2.5 text-[13px]">
                      <dt className="text-muted">{k}</dt>
                      <dd className="text-right font-medium text-ink">{v}</dd>
                    </div>
                  ))}
                </dl>
              </div>
              <div className={clsx(CARD, "p-5")}>
                <h2 className={SECTION_LABEL}>Danger zone</h2>
                <p className="text-[13px] leading-relaxed text-muted">Pausing stops billing-heavy use. Deleting is permanent.</p>
                <div className="mt-4 flex flex-wrap gap-2">
                  <button
                    type="button"
                    disabled={settingsBusy}
                    onClick={() => void onPauseToggle()}
                    className="rounded-lg border border-border2 bg-bg px-4 py-2 text-[13px] font-medium text-ink hover:bg-bg2 disabled:opacity-50"
                  >
                    {inst.status === "active" ? "Pause instance" : "Resume instance"}
                  </button>
                  <button
                    type="button"
                    onClick={() => void onDangerDelete()}
                    className="rounded-lg border border-error-border bg-bg px-4 py-2 text-[13px] font-medium text-error hover:bg-error-bg"
                  >
                    Delete instance
                  </button>
                </div>
              </div>
            </div>
          </div>
        ) : null}
      </div>
    </div>
  );
}
