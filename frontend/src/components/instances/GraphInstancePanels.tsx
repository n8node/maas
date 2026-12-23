"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";

import {
  getLastMemoryWorkspace,
  getGraphStats,
  isOrganizationMemoryWorkspace,
  getPlatformGraphExtractSystemPrompt,
  ingestInstance,
  instanceWorkspacePath,
  listStoredFilesRequest,
  listGraphEntities,
  listGraphRelations,
  listGraphRepairQueue,
  patchInstance,
  queryInstance,
  storedFileDownloadUrlRequest,
  traverseGraph,
  type GraphEntityDTO,
  type GraphRelationDTO,
  type GraphTraverseEdgeDTO,
  type GraphRepairItemDTO,
  type GraphStatsDTO,
  type MemoryInstanceDTO,
  type StoredFileDTO,
} from "@/lib/api";
import { MemoryTypePillsRow } from "@/components/instances/MemoryTypePillsRow";
import { GraphPlaygroundCanvas } from "@/components/instances/GraphPlaygroundCanvas";
import { getToken } from "@/lib/token";

type GraphTab = "playground" | "documents" | "entities" | "relations" | "repair" | "settings";

const gCol = "#993c1d";
const gBg = "#faece7";

const SECTION_LABEL = "mb-3 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle";
const CARD = "rounded-[12px] border border-border bg-bg";

function SettingsRowToggle({ on, onToggle, disabled = false }: { on: boolean; onToggle: () => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      disabled={disabled}
      onClick={onToggle}
      className={clsx(
        "relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full transition-colors disabled:cursor-not-allowed disabled:opacity-50",
        on ? "bg-[#993c1d]" : "bg-border2",
      )}
    >
      <span
        className={clsx(
          "absolute top-[3px] h-3 w-3 rounded-full bg-white shadow-sm transition-[left]",
          on ? "left-[17px]" : "left-[3px]",
        )}
      />
    </button>
  );
}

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

function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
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
  const organizationWorkspace = isOrganizationMemoryWorkspace();
  const canManage = !organizationWorkspace || getLastMemoryWorkspace()?.can_manage === true;
  const [tab, setTab] = useState<GraphTab>("playground");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [platformExtractPrompt, setPlatformExtractPrompt] = useState("");
  const [platformPromptLoadErr, setPlatformPromptLoadErr] = useState<string | null>(null);
  const [graphPromptUseCustom, setGraphPromptUseCustom] = useState(false);
  const [graphPromptCustom, setGraphPromptCustom] = useState("");
  const [graphPromptSaveErr, setGraphPromptSaveErr] = useState<string | null>(null);

  const [stats, setStats] = useState<GraphStatsDTO | null>(null);
  const [entities, setEntities] = useState<GraphEntityDTO[]>([]);
  const [relations, setRelations] = useState<GraphRelationDTO[]>([]);
  const [repairItems, setRepairItems] = useState<GraphRepairItemDTO[]>([]);
  const [documents, setDocuments] = useState<StoredFileDTO[]>([]);
  const [documentsLoading, setDocumentsLoading] = useState(false);
  const [documentsErr, setDocumentsErr] = useState<string | null>(null);
  const [dataErr, setDataErr] = useState<string | null>(null);
  const [refreshKey, setRefreshKey] = useState(0);

  const [startEntity, setStartEntity] = useState("");
  const [traverseDepth, setTraverseDepth] = useState("2");
  const [traverseBusy, setTraverseBusy] = useState(false);
  const [traverseText, setTraverseText] = useState("");
  const [traverseMeta, setTraverseMeta] = useState("");
  const [traverseHighlightEdges, setTraverseHighlightEdges] = useState<GraphTraverseEdgeDTO[] | null>(null);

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

  const onGraphStartEntityChange = useCallback((name: string) => {
    setStartEntity(name);
  }, []);

  const loadDocuments = useCallback(async () => {
    if (!token || !instanceId) return;
    if (organizationWorkspace) {
      setDocuments([]);
      setDocumentsErr(null);
      return;
    }
    setDocumentsLoading(true);
    setDocumentsErr(null);
    try {
      const res = await listStoredFilesRequest(token, {
        page: 1,
        per_page: 50,
        sort: "newest",
        instance_id: instanceId,
      });
      setDocuments(res.files);
    } catch (err) {
      setDocuments([]);
      setDocumentsErr(err instanceof Error ? err.message : "Could not load documents");
    } finally {
      setDocumentsLoading(false);
    }
  }, [token, instanceId, organizationWorkspace]);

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

  useEffect(() => {
    if (tab === "documents") {
      void loadDocuments();
    }
  }, [tab, loadDocuments, refreshKey]);

  useEffect(() => {
    const raw = inst.config?.extraction;
    if (raw && typeof raw === "object" && !Array.isArray(raw)) {
      const e = raw as Record<string, unknown>;
      setGraphPromptUseCustom(Boolean(e.use_custom_system_prompt));
      setGraphPromptCustom(typeof e.system_prompt === "string" ? e.system_prompt : "");
    } else {
      setGraphPromptUseCustom(false);
      setGraphPromptCustom("");
    }
  }, [inst.id, inst.updated_at, inst.config]);

  useEffect(() => {
    if (!token) return;
    let cancelled = false;
    setPlatformPromptLoadErr(null);
    void getPlatformGraphExtractSystemPrompt(token)
      .then((d) => {
        if (!cancelled) setPlatformExtractPrompt(d.system_prompt);
      })
      .catch((e) => {
        if (!cancelled) setPlatformPromptLoadErr(e instanceof Error ? e.message : "Could not load platform prompt");
      });
    return () => {
      cancelled = true;
    };
  }, [token]);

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
    setTraverseHighlightEdges(null);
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
      setTraverseHighlightEdges(res.edges.length > 0 ? res.edges : null);
    } catch (e) {
      setTraverseText(e instanceof Error ? e.message : "Traverse failed");
      setTraverseHighlightEdges(null);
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

  async function saveGraphExtractPrompt() {
    if (!token) return;
    if (graphPromptUseCustom && graphPromptCustom.trim().length < 32) {
      setGraphPromptSaveErr("Custom prompt must be at least 32 characters.");
      return;
    }
    setGraphPromptSaveErr(null);
    setSettingsBusy(true);
    try {
      const prev =
        inst.config && typeof inst.config === "object" && !Array.isArray(inst.config)
          ? { ...(inst.config as Record<string, unknown>) }
          : {};
      const prevEx =
        prev.extraction && typeof prev.extraction === "object" && !Array.isArray(prev.extraction)
          ? { ...(prev.extraction as Record<string, unknown>) }
          : {};
      const nextConfig = {
        ...prev,
        extraction: {
          ...prevEx,
          use_custom_system_prompt: graphPromptUseCustom,
          system_prompt: graphPromptCustom.trim(),
        },
      };
      await patchInstance(token, instanceId, { config: nextConfig });
      await onRefreshInstance();
    } catch (e) {
      setGraphPromptSaveErr(e instanceof Error ? e.message : "Could not save settings");
    } finally {
      setSettingsBusy(false);
    }
  }

  const tabs: [GraphTab, string][] = [
    ["playground", "Playground"],
    ["documents", "Documents"],
    ["entities", "Entities"],
    ["relations", "Relations"],
    ["repair", "Repair queue"],
    ["settings", "Settings"],
  ];

  const fmtInt = (n: number) => n.toLocaleString();

  const graphQualityHint = useMemo(() => {
    if (!stats) return null;
    if (stats.repair_open_count > 0) {
      return {
        kind: "warn" as const,
        text: `Repair queue has ${fmtInt(stats.repair_open_count)} open item(s). Review disputed or weak extractions before trusting traverse results.`,
      };
    }
    if (stats.entities_count >= 8 && stats.avg_confidence < 0.45) {
      return {
        kind: "info" as const,
        text: "Average entity confidence is low while the graph is already sizeable — consider another ingest pass or cleaning the repair queue.",
      };
    }
    if (stats.disputed_count > 0) {
      return {
        kind: "warn" as const,
        text: `There are ${fmtInt(stats.disputed_count)} disputed nodes or edges. Open Repair queue to resolve or archive them.`,
      };
    }
    return null;
  }, [stats]);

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
          <Link href={instanceWorkspacePath()} className="hover:text-ink">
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
            disabled={!canManage}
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

      {graphQualityHint ? (
        <div
          className={clsx(
            "border-b px-4 py-2.5 text-[12px] leading-snug sm:px-6 lg:px-7",
            graphQualityHint.kind === "warn"
              ? "border-[#f09595] bg-[#faeeda] text-[#633806]"
              : "border-border bg-[#e6f1fb] text-[#185fa5]",
          )}
        >
          <span className="font-medium text-ink">Graph quality: </span>
          {graphQualityHint.text}{" "}
          <button
            type="button"
            onClick={() => setTab("repair")}
            className="ml-1 inline underline decoration-dotted underline-offset-2 hover:opacity-90"
          >
            Open repair
          </button>
        </div>
      ) : null}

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
          <div className="grid w-full min-w-0 grid-cols-1 gap-5 px-4 py-6 lg:grid-cols-2 lg:gap-6 sm:px-6 lg:px-7 lg:items-start">
            <div className={clsx(CARD, "flex min-h-[min(72vh,780px)] flex-col p-4 sm:p-5")}>
              <h2 className={SECTION_LABEL}>Live graph</h2>
              <div className="flex min-h-0 flex-1 flex-col">
                <GraphPlaygroundCanvas
                  entities={entities}
                  relations={relations}
                  startEntityField={startEntity}
                  onStartEntityChange={onGraphStartEntityChange}
                  traversePathEdges={traverseHighlightEdges}
                />
              </div>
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
                  disabled={organizationWorkspace || traverseBusy}
                  onClick={() => void runTraverse()}
                  className="h-[34px] rounded-lg bg-ink px-4 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                >
                  {traverseBusy ? "…" : "Traverse"}
                </button>
                <button
                  type="button"
                  disabled={!traverseHighlightEdges?.length}
                  onClick={() => setTraverseHighlightEdges(null)}
                  className="h-[34px] rounded-lg border border-border2 bg-bg px-3 text-[13px] font-medium text-ink hover:bg-bg2 disabled:opacity-40"
                >
                  Clear path
                </button>
              </div>
            </div>

            <div className="flex flex-col gap-5">
              <div className={clsx(CARD, "p-4 sm:p-5")}>
                {organizationWorkspace ? <p className="rounded-lg border border-[#e8c9a0] bg-[#faeeda] px-3 py-2 text-[12px] text-[#633806]">Organization billing is unavailable; Graph ingestion and queries are disabled and will not charge personal tokens.</p> : null}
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
                  disabled={organizationWorkspace || queryBusy || !queryText.trim()}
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
                    disabled={organizationWorkspace || ingestBusy || !ingestText.trim()}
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

        {tab === "documents" ? (
          <div className="px-4 py-6 sm:px-6 lg:px-7">
            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="text-[15px] font-medium text-ink">Documents</h2>
                <p className="mt-1 text-[12px] text-muted">
                  Informational list of uploaded originals for this Graph instance. Graph extraction still works on entities and
                  relations.
                </p>
              </div>
              <div className="flex items-center gap-2">
                {!organizationWorkspace ? <Link
                  href="/files"
                  className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
                >
                  Open Files hub
                </Link> : null}
                <button
                  type="button"
                  onClick={() => void loadDocuments()}
                  className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
                >
                  Refresh list
                </button>
              </div>
            </div>

            {documentsErr ? (
              <div className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-[12px] text-error">
                {documentsErr}
              </div>
            ) : null}

            <div className={clsx(CARD, "overflow-hidden")}>
              <table className="w-full border-collapse text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-bg2">
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">File</th>
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Format</th>
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Size</th>
                    <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Uploaded</th>
                    <th className="px-4 py-2.5 text-right text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">
                      Action
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {documentsLoading ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-[13px] text-muted">
                        Loading documents…
                      </td>
                    </tr>
                  ) : documents.length === 0 ? (
                    <tr>
                      <td colSpan={5} className="px-4 py-6 text-center text-[13px] text-muted">
                        No files attached yet. Upload from Files hub or instance ingest.
                      </td>
                    </tr>
                  ) : (
                    documents.map((doc) => (
                      <tr key={doc.id} className="border-b border-border last:border-0">
                        <td className="max-w-[320px] truncate px-4 py-3 font-medium text-ink" title={doc.filename}>
                          {doc.filename}
                        </td>
                        <td className="px-4 py-3 text-muted">{doc.format || "—"}</td>
                        <td className="px-4 py-3 text-muted">{formatFileSize(doc.byte_size)}</td>
                        <td className="px-4 py-3 text-muted">{formatCreatedDate(doc.created_at)}</td>
                        <td className="px-4 py-3 text-right">
                          <button
                            type="button"
                            onClick={async () => {
                              try {
                                const url = await storedFileDownloadUrlRequest(token, doc.id);
                                window.open(url, "_blank", "noopener,noreferrer");
                              } catch (err) {
                                window.alert(err instanceof Error ? err.message : "Download failed");
                              }
                            }}
                            className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
                          >
                            Download original
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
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
            <div className="mx-auto max-w-4xl space-y-5">
              <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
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
                    {canManage ? <button
                      type="button"
                      disabled={settingsBusy}
                      onClick={() => void onPauseToggle()}
                      className="rounded-lg border border-border2 bg-bg px-4 py-2 text-[13px] font-medium text-ink hover:bg-bg2 disabled:opacity-50"
                    >
                      {inst.status === "active" ? "Pause instance" : "Resume instance"}
                    </button> : null}
                    {canManage ? <button
                      type="button"
                      onClick={() => void onDangerDelete()}
                      className="rounded-lg border border-error-border bg-bg px-4 py-2 text-[13px] font-medium text-error hover:bg-error-bg"
                    >
                      Delete instance
                    </button> : null}
                  </div>
                </div>
              </div>
              <div className={clsx(CARD, "p-5")}>
                <h2 className={SECTION_LABEL}>Graph extract system prompt</h2>
                <p className="text-[13px] leading-relaxed text-muted">
                  Ingest uses a system prompt so the language model returns entities and relations as JSON. The platform default
                  is shown read-only; enable “Use custom” to store instructions for this instance only.
                </p>
                {platformPromptLoadErr ? (
                  <div className="mt-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-[12px] text-error">
                    {platformPromptLoadErr}
                  </div>
                ) : null}
                {graphPromptSaveErr ? (
                  <div className="mt-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-[12px] text-error">
                    {graphPromptSaveErr}
                  </div>
                ) : null}
                <div className="mt-4">
                  <label className="mb-1.5 block text-[12px] text-muted">Platform default (read-only)</label>
                  <textarea
                    readOnly
                    className="min-h-[120px] w-full resize-y rounded-lg border border-border2 bg-bg2 px-[11px] py-2 font-mono text-[11px] leading-relaxed text-muted outline-none"
                    spellCheck={false}
                    value={platformExtractPrompt}
                    aria-label="Platform graph extract system prompt"
                  />
                </div>
                <div className="mt-4 border-b border-border pb-4">
                  <div className="flex justify-between gap-4">
                    <div className="min-w-0 pr-3">
                      <div className="text-[13px] font-medium text-ink">Use custom prompt for this instance</div>
                      <p className="mt-0.5 text-[11px] leading-snug text-subtle">Minimum 32 characters when enabled.</p>
                    </div>
                    <SettingsRowToggle
                      on={graphPromptUseCustom}
                      disabled={!canManage}
                      onToggle={() => {
                        setGraphPromptSaveErr(null);
                        setGraphPromptUseCustom((x) => !x);
                      }}
                    />
                  </div>
                </div>
                {graphPromptUseCustom ? (
                  <div className="mt-4">
                    <label className="mb-1.5 block text-[12px] text-muted">Custom system prompt</label>
                    <textarea
                      className="min-h-[180px] w-full resize-y rounded-lg border border-border2 bg-bg px-[11px] py-2 font-mono text-[11px] leading-relaxed text-ink outline-none focus:border-[#993c1d]"
                      spellCheck={false}
                      value={graphPromptCustom}
                      onChange={(e) => {
                        setGraphPromptSaveErr(null);
                        setGraphPromptCustom(e.target.value);
                      }}
                      aria-label="Custom graph extract system prompt"
                    />
                    <p className="mt-1 text-[10px] text-subtle">{graphPromptCustom.trim().length} characters</p>
                  </div>
                ) : null}
                <div className="mt-4">
                  <button
                    type="button"
                    disabled={!canManage || settingsBusy}
                    onClick={() => void saveGraphExtractPrompt()}
                    className="rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                  >
                    {settingsBusy ? "Saving…" : "Save extract prompt settings"}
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
