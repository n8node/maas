"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import clsx from "clsx";

import {
  approveWikiProposal,
  billingMeRequest,
  getLastMemoryWorkspace,
  isOrganizationMemoryWorkspace,
  deleteInstanceSource,
  getWikiActionLog,
  getWikiConcepts,
  getWikiHealth,
  getWikiProposals,
  getWikiRepairConcepts,
  getWikiSources,
  ingestInstance,
  ingestInstanceFile,
  instanceWorkspacePath,
  patchInstance,
  postWikiGardenerTriage,
  queryInstance,
  rejectWikiProposal,
  dismissWikiProposal,
  type MemoryInstanceDTO,
  type QueryResultDTO,
  type WikiActionLogEntryDTO,
  type WikiConceptDTO,
  type WikiHealthDTO,
  type WikiProposalDTO,
  type WikiSourceDTO,
} from "@/lib/api";
import { MemoryTypePillsRow } from "@/components/instances/MemoryTypePillsRow";
import { WikiHighlightedSnippet } from "@/components/instances/WikiHighlightedSnippet";
import { formatTokens } from "@/lib/format";
import { INGEST_ACCEPT, INGEST_FORMATS_SUMMARY } from "@/lib/ingestFormats";
import { getToken } from "@/lib/token";

type WikiTab = "playground" | "documents" | "concepts" | "actionlog" | "gardener" | "settings";

const wikiAccent = "#534ab7";
const wikiAccentBg = "#eeedfe";

function formatRelativeTime(iso: string): string {
  const t = new Date(iso).getTime();
  const d = Date.now() - t;
  const sec = Math.floor(d / 1000);
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  return new Date(iso).toLocaleDateString();
}

function actionVisual(action: string): { dot: string; chipBg: string; chipText: string } {
  const a = (action ?? "").toLowerCase();
  if (a.includes("create")) return { dot: "#639922", chipBg: "#eaf3de", chipText: "#3b6d11" };
  if (a.includes("attach")) return { dot: "#185fa5", chipBg: "#e6f1fb", chipText: "#185fa5" };
  if (a.includes("refine")) return { dot: "#534ab7", chipBg: "#eeedfe", chipText: "#534ab7" };
  if (a.includes("reject")) return { dot: "#888780", chipBg: "#f3f2ef", chipText: "#5f5e5a" };
  return { dot: "#888780", chipBg: "#f3f2ef", chipText: "#5f5e5a" };
}

function typeDotClass(t: string): string {
  const x = t.toLowerCase();
  if (x === "fact" || x === "entity") return "bg-[#185fa5]";
  if (x === "project" || x === "goal") return "bg-[#534ab7]";
  if (x === "event") return "bg-[#ba7517]";
  return "bg-[#5f5e5a]";
}

function typeBadgeClass(t: string): string {
  const x = t.toLowerCase();
  if (x === "fact") return "bg-[#e6f1fb] text-[#185fa5]";
  if (x === "project") return "bg-[#eeedfe] text-[#534ab7]";
  if (x === "event") return "bg-[#faeeda] text-[#633806]";
  if (x === "entity") return "bg-[#faece7] text-[#993c1d]";
  return "bg-bg2 text-muted";
}

function stateBadgeClass(s: string): string {
  const x = s.toLowerCase();
  if (x === "active") return "bg-[#eaf3de] text-[#3b6d11]";
  if (x === "stale" || x === "weak") return "bg-[#faeeda] text-[#633806]";
  if (x === "disputed") return "bg-[#fcebeb] text-[#a32d2d]";
  return "bg-bg2 text-muted";
}

/** Human-friendly labels for wiki concept types (novice UX). */
const CONCEPT_TYPE_LEGEND: { type: string; label: string; hint: string }[] = [
  { type: "fact", label: "Fact", hint: "Checkable statement" },
  { type: "entity", label: "Entity", hint: "Person, org, thing" },
  { type: "event", label: "Event", hint: "Something that happened" },
  { type: "goal", label: "Goal", hint: "Intended outcome" },
  { type: "belief", label: "Belief", hint: "Held view or premise" },
  { type: "tension", label: "Tension", hint: "Conflict or open issue" },
  { type: "project", label: "Project", hint: "Ongoing work" },
  { type: "pattern", label: "Pattern", hint: "Recurring theme" },
];

function wikiHealthPlainSummary(h: WikiHealthDTO | null): string | null {
  if (!h) return null;
  const cov = Math.round(h.coverage * 100);
  const pur = h.purity;
  const stalePct = Math.round(h.stale_ratio * 100);
  if (cov >= 70 && pur >= 0.65 && stalePct <= 15) {
    return "Looking healthy: good coverage and purity; few stale concepts.";
  }
  if (cov < 40) {
    return "Add more text — coverage is low, so search and concepts have less to work with.";
  }
  if (stalePct > 20 || (h.stale_concept_count ?? 0) + (h.disputed_concept_count ?? 0) > 3) {
    return "Several concepts need attention — try the Review tab or run triage when your plan allows it.";
  }
  if (pur < 0.5) {
    return "Purity is modest — expect some overlapping ideas until you merge or clean up in Review.";
  }
  return "Metrics are in a normal range; ingest more or use Review if duplicates pile up.";
}

function proposalTagStyle(t: string): { bg: string; text: string } {
  const x = t.toLowerCase();
  if (x.includes("merge")) return { bg: "#fbeaf0", text: "#993556" };
  if (x.includes("split")) return { bg: "#e6f1fb", text: "#185fa5" };
  if (x.includes("set_concept") || x === "set_concept_state") return { bg: "#faeeda", text: "#633806" };
  if (x.includes("noise")) return { bg: "#f3f2ef", text: "#5f5e5a" };
  return { bg: "#eeedfe", text: "#534ab7" };
}

function payloadTitle(payload: Record<string, unknown>): string | undefined {
  const title = payload.title;
  if (typeof title === "string" && title) return title;
  const nrm = payload.normalized_title;
  if (typeof nrm === "string" && nrm) return nrm;
  const cid = payload.concept_id;
  if (typeof cid === "string" && cid) {
    const ns = payload.new_state;
    return typeof ns === "string" ? `Concept ${cid.slice(0, 8)}… → ${ns}` : `Concept ${cid.slice(0, 8)}…`;
  }
  const t0 = payload.titles;
  if (Array.isArray(t0) && t0.length && typeof t0[0] === "string") return String(t0[0]);
  return undefined;
}

/** Filenames queued in create-instance wizard (stored in instance config). */
function readWizardQueuedFiles(cfg: Record<string, unknown>): string[] {
  const q = cfg.wizard_queued_files;
  if (!Array.isArray(q)) return [];
  return q.filter((x): x is string => typeof x === "string" && x.length > 0);
}

export function WikiInstancePanels({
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
  const billingAvailable = !organizationWorkspace && getLastMemoryWorkspace()?.billing_available !== false;
  const [tab, setTab] = useState<WikiTab>("playground");
  const [health, setHealth] = useState<WikiHealthDTO | null>(null);
  const [pendingProposalCount, setPendingProposalCount] = useState(0);
  const [tokensMonth, setTokensMonth] = useState<number | null>(null);

  const [ingestText, setIngestText] = useState("");
  const [sourceTitle, setSourceTitle] = useState("");
  const [userScopeIngest, setUserScopeIngest] = useState("");
  const [ingestBusy, setIngestBusy] = useState(false);
  const [ingestMsg, setIngestMsg] = useState<string | null>(null);
  const [fileIngestBusy, setFileIngestBusy] = useState(false);
  const [fileIngestMsg, setFileIngestMsg] = useState<string | null>(null);

  const [queryText, setQueryText] = useState("");
  const [queryUserScope, setQueryUserScope] = useState("");
  const [topK, setTopK] = useState(5);
  const [queryBusy, setQueryBusy] = useState(false);
  const [queryBody, setQueryBody] = useState<QueryResultDTO | null>(null);
  const [queryMsg, setQueryMsg] = useState<string | null>(null);

  const [concepts, setConcepts] = useState<WikiConceptDTO[]>([]);
  const [conceptSearch, setConceptSearch] = useState("");
  const [conceptFilter, setConceptFilter] = useState<"all" | "active" | "stale">("all");
  const [previewConcepts, setPreviewConcepts] = useState<WikiConceptDTO[]>([]);
  const [actions, setActions] = useState<WikiActionLogEntryDTO[]>([]);
  const [proposals, setProposals] = useState<WikiProposalDTO[]>([]);
  const [proposalListFilter, setProposalListFilter] = useState<"pending" | "all">("pending");
  const [repairConcepts, setRepairConcepts] = useState<WikiConceptDTO[]>([]);
  const [triageBusy, setTriageBusy] = useState(false);
  const [triageNotice, setTriageNotice] = useState<string | null>(null);
  const [gardenerPlanOk, setGardenerPlanOk] = useState<boolean | null>(null);
  const [settingsBusy, setSettingsBusy] = useState(false);

  const [wikiSources, setWikiSources] = useState<WikiSourceDTO[]>([]);
  const [wikiSourcesLoading, setWikiSourcesLoading] = useState(false);
  const [deletingWikiSourceId, setDeletingWikiSourceId] = useState<string | null>(null);
  const [documentsMsg, setDocumentsMsg] = useState<string | null>(null);
  const [ingestSuccessSummary, setIngestSuccessSummary] = useState<{ segments: number; concepts: number } | null>(null);
  const ingestBannerTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const autoExtract =
    typeof inst.config?.auto_extract === "boolean"
      ? (inst.config.auto_extract as boolean)
      : true;

  const loadHealth = useCallback(async () => {
    if (!token) return;
    try {
      const h = await getWikiHealth(token, instanceId);
      setHealth(h);
    } catch {
      setHealth(null);
    }
  }, [token, instanceId]);

  const loadPendingProposals = useCallback(async () => {
    if (!token) return;
    try {
      const p = await getWikiProposals(token, instanceId, "pending");
      setPendingProposalCount(p.length);
    } catch {
      setPendingProposalCount(0);
    }
  }, [token, instanceId]);

  const loadBilling = useCallback(async () => {
    if (!token || !billingAvailable) {
      setTokensMonth(null);
      if (organizationWorkspace) setGardenerPlanOk(getLastMemoryWorkspace()?.plan?.gardener_enabled === true);
      return;
    }
    if (organizationWorkspace) {
      setGardenerPlanOk(getLastMemoryWorkspace()?.plan?.gardener_enabled === true);
      return;
    }
    try {
      const b = await billingMeRequest(token);
      setGardenerPlanOk(b.plan?.gardener_enabled === true);
      setTokensMonth(b.buckets.reduce((total, bucket) => total + (bucket.tokens_used ?? 0), 0));
    } catch {
      setGardenerPlanOk(null);
      setTokensMonth(null);
    }
  }, [token, organizationWorkspace, billingAvailable]);

  const loadWikiDocuments = useCallback(async () => {
    if (!token) return;
    setWikiSourcesLoading(true);
    try {
      setWikiSources(await getWikiSources(token, instanceId));
    } catch {
      setWikiSources([]);
    } finally {
      setWikiSourcesLoading(false);
    }
  }, [token, instanceId]);

  const loadTabData = useCallback(async () => {
    if (!token) return;
    try {
      if (tab === "concepts") {
        const list = await getWikiConcepts(token, instanceId, conceptSearch || undefined);
        setConcepts(list);
      } else if (tab === "actionlog") {
        setActions(await getWikiActionLog(token, instanceId));
      } else if (tab === "gardener") {
        const st = proposalListFilter === "all" ? "all" : "pending";
        const [p, rc] = await Promise.all([
          getWikiProposals(token, instanceId, st),
          getWikiRepairConcepts(token, instanceId),
        ]);
        setProposals(p);
        setRepairConcepts(rc);
        void loadPendingProposals();
      } else if (tab === "playground") {
        const list = await getWikiConcepts(token, instanceId);
        setPreviewConcepts(list.slice(0, 8));
      }
    } catch {
      /* ignore */
    }
  }, [token, instanceId, tab, conceptSearch, proposalListFilter, loadPendingProposals]);

  const onDeleteWikiSource = useCallback(
    async (sourceId: string, title: string) => {
      if (!token) return;
      const label = title.trim() || "this source";
      if (
        !window.confirm(
          `Delete "${label}" and all wiki segments? Concepts may lose source linkage. This cannot be undone.`,
        )
      ) {
        return;
      }
      setDeletingWikiSourceId(sourceId);
      setDocumentsMsg(null);
      try {
        await deleteInstanceSource(token, instanceId, sourceId);
        await loadWikiDocuments();
        void loadHealth();
        void loadTabData();
      } catch (e) {
        setDocumentsMsg(e instanceof Error ? e.message : "Delete failed");
      } finally {
        setDeletingWikiSourceId(null);
      }
    },
    [token, instanceId, loadWikiDocuments, loadHealth, loadTabData],
  );

  useEffect(() => {
    if (tab !== "gardener") {
      setTriageNotice(null);
    }
  }, [tab]);

  useEffect(() => {
    void loadHealth();
    void loadBilling();
    void loadPendingProposals();
  }, [loadHealth, loadBilling, loadPendingProposals, instanceId]);

  useEffect(() => {
    void loadTabData();
  }, [loadTabData]);

  useEffect(() => {
    if (tab === "documents") void loadWikiDocuments();
  }, [tab, loadWikiDocuments]);

  useEffect(() => {
    if (ingestMsg || fileIngestMsg) {
      void loadWikiDocuments();
    }
  }, [ingestMsg, fileIngestMsg, loadWikiDocuments]);

  useEffect(
    () => () => {
      if (ingestBannerTimerRef.current) clearTimeout(ingestBannerTimerRef.current);
    },
    [],
  );

  const showIngestSuccessBanner = useCallback((segments: number, concepts: number) => {
    if (ingestBannerTimerRef.current) clearTimeout(ingestBannerTimerRef.current);
    setIngestSuccessSummary({ segments, concepts });
    ingestBannerTimerRef.current = setTimeout(() => {
      setIngestSuccessSummary(null);
      ingestBannerTimerRef.current = null;
    }, 8000);
  }, []);

  async function onToggleAutoExtract() {
    if (!token || !canManage) return;
    setSettingsBusy(true);
    try {
      await patchInstance(token, instanceId, {
        config: { ...inst.config, auto_extract: !autoExtract },
      });
      onRefreshInstance();
    } finally {
      setSettingsBusy(false);
    }
  }

  async function onPauseToggle() {
    if (!token || !canManage) return;
    setSettingsBusy(true);
    try {
      await patchInstance(token, instanceId, {
        status: inst.status === "active" ? "paused" : "active",
      });
      onRefreshInstance();
    } finally {
      setSettingsBusy(false);
    }
  }

  async function onIngest(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setIngestBusy(true);
    setIngestMsg(null);
    try {
      const r = await ingestInstance(token, instanceId, {
        text: ingestText,
        source_title: sourceTitle.trim() || undefined,
        user_id: userScopeIngest.trim() || undefined,
      });
      setIngestMsg(
        [
          `Ingested ${r.chunks_added} segment(s), ${formatTokens(r.tokens_consumed)} tokens.`,
          typeof r.wiki_concepts_added === "number" && r.wiki_concepts_added > 0
            ? ` Added ${r.wiki_concepts_added} concept hypothesis(es).`
            : "",
          r.wiki_extraction_note ? ` ${r.wiki_extraction_note}` : "",
        ].join(""),
      );
      showIngestSuccessBanner(
        r.chunks_added,
        typeof r.wiki_concepts_added === "number" ? r.wiki_concepts_added : 0,
      );
      setIngestText("");
      void loadHealth();
      void loadTabData();
      void loadWikiDocuments();
      void loadPendingProposals();
    } catch (e) {
      setIngestMsg(e instanceof Error ? e.message : "Ingest failed");
    } finally {
      setIngestBusy(false);
    }
  }

  async function onPickWikiFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (!file || !token) return;
    setFileIngestBusy(true);
    setFileIngestMsg(null);
    try {
      const scope = userScopeIngest.trim() || undefined;
      const r = await ingestInstanceFile(token, instanceId, file, { userId: scope });
      const extraConcepts =
        typeof r.wiki_concepts_added === "number" && r.wiki_concepts_added > 0
          ? ` Added ${r.wiki_concepts_added} concept hypothesis(es).`
          : "";
      const note = r.wiki_extraction_note ? ` ${r.wiki_extraction_note}` : "";
      setFileIngestMsg(
        `Ingested ${file.name}: ${r.chunks_added} segment(s), ${formatTokens(r.tokens_consumed)} tokens.${extraConcepts}${note} Open the Concepts tab to review.`,
      );
      showIngestSuccessBanner(
        r.chunks_added,
        typeof r.wiki_concepts_added === "number" ? r.wiki_concepts_added : 0,
      );
      void loadHealth();
      void loadTabData();
      void loadWikiDocuments();
      void loadPendingProposals();
    } catch (err) {
      setFileIngestMsg(err instanceof Error ? err.message : "Upload failed");
    } finally {
      setFileIngestBusy(false);
    }
  }

  async function onQuery(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setQueryBusy(true);
    setQueryMsg(null);
    setQueryBody(null);
    try {
      const r = await queryInstance(token, instanceId, {
        query: queryText,
        top_k: topK,
        user_id: queryUserScope.trim() || undefined,
      });
      setQueryBody({
        message: r.message,
        tokens_used: r.tokens_used,
        citations: r.citations,
        wiki_related_concepts: r.wiki_related_concepts,
      });
    } catch (e) {
      setQueryMsg(e instanceof Error ? e.message : "Query failed");
    } finally {
      setQueryBusy(false);
    }
  }

  async function onTriage() {
    if (!token) return;
    setTriageBusy(true);
    setTriageNotice(null);
    try {
      const result = await postWikiGardenerTriage(token, instanceId);
      const [p, rc] = await Promise.all([
        getWikiProposals(token, instanceId, proposalListFilter === "all" ? "all" : "pending"),
        getWikiRepairConcepts(token, instanceId),
      ]);
      setProposals(p);
      setRepairConcepts(rc);
      void loadPendingProposals();
      setActions(await getWikiActionLog(token, instanceId));

      const parts = [
        `Triage finished: ${result.proposals_added} new proposal(s) added`,
        `(heuristic duplicate titles: ${result.heuristic_added}`,
        `LLM suggestions: ${result.llm_added}).`,
      ];
      if (result.tokens_used > 0) {
        parts.push(`LLM step used ${formatTokens(result.tokens_used)}.`);
      }
      let summary = parts.join(" ");
      if (result.proposals_added === 0) {
        summary +=
          " That is normal if there are no duplicate titles among active concepts, the model found nothing to flag, or only the heuristic ran (no LLM API configured on the server). Expand “How Gardener triage works” below.";
      }
      setTriageNotice(summary);
    } catch (e) {
      setTriageNotice(e instanceof Error ? e.message : "Triage failed");
    } finally {
      setTriageBusy(false);
    }
  }

  const wizardQueuedFiles = useMemo(() => readWizardQueuedFiles(inst.config ?? {}), [inst.config]);

  const filteredConcepts = useMemo(() => {
    return (concepts ?? []).filter((c) => {
      if (conceptFilter === "all") return true;
      const s = (c.state ?? "").toLowerCase();
      if (conceptFilter === "active") return s === "active";
      return s === "stale" || s === "weak" || s === "disputed";
    });
  }, [concepts, conceptFilter]);

  const staleN = health?.stale_concept_count ?? 0;
  const disputedN = health?.disputed_concept_count ?? 0;

  const healthPlain = wikiHealthPlainSummary(health);

  const tabs: { id: WikiTab; title: string; subtitle: string }[] = [
    { id: "playground", title: "Add & search", subtitle: "Paste, upload, ask" },
    { id: "documents", title: "Sources", subtitle: "Documents & segments" },
    { id: "concepts", title: "Concepts", subtitle: "Hypotheses & evidence" },
    { id: "actionlog", title: "Action log", subtitle: "Router audit trail" },
    { id: "gardener", title: "Review", subtitle: "Triage & proposals" },
    { id: "settings", title: "Settings", subtitle: "Instance options" },
  ];

  const wikiPathSteps: { id: WikiTab; label: string; hint: string }[] = [
    { id: "playground", label: "Add", hint: "Ingest text or files" },
    { id: "documents", label: "Sources", hint: "See uploaded docs" },
    { id: "concepts", label: "Concepts", hint: "Browse hypotheses" },
    { id: "gardener", label: "Review", hint: "Optional cleanup" },
  ];

  return (
    <div
      className="flex min-h-0 w-full min-w-0 flex-1 flex-col bg-bg3"
      style={{ borderLeft: `4px solid ${wikiAccent}` }}
    >
      {/* Memory kind pills */}
      <div className="border-b border-border bg-bg px-4 py-3 sm:px-6 lg:px-7">
        <MemoryTypePillsRow activeId="wiki" hoverStyle="rag" />
      </div>

      {/* Breadcrumb + actions */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-bg px-4 py-3 sm:px-6 lg:px-7">
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <Link href={instanceWorkspacePath()} className="hover:text-ink">
            Instances
          </Link>
          <span className="text-border">›</span>
          <span className="font-medium text-ink">{inst.name}</span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
            <span
              className={clsx("h-2 w-2 rounded-full", inst.status === "active" ? "bg-[#639922]" : "bg-[#ba7517]")}
              aria-hidden
            />
            {inst.status === "active" ? "Active" : inst.status}
          </span>
          {canManage ? <button
            type="button"
            onClick={() => setTab("settings")}
            className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
          >
            Settings
          </button> : null}
          <button
            type="button"
            onClick={() => setTab("playground")}
            className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bg hover:opacity-90"
          >
            Add &amp; search
          </button>
        </div>
      </div>

      {/* KPI row */}
      <div className="grid w-full min-w-0 grid-cols-2 border-b border-border bg-bg sm:grid-cols-3 lg:grid-cols-5">
        <KpiCell
          label="Concepts"
          value={health?.concept_count ?? "—"}
          sub={
            health
              ? `${staleN} stale · ${disputedN} disputed`
              : undefined
          }
        />
        <KpiCell
          label="Sources"
          value={health?.source_count ?? "—"}
          sub={health ? `${health.segment_count} segments` : undefined}
        />
        <KpiCell label="Queries today" value="—" sub="Analytics coming soon" />
        <KpiCell
          label="Purity"
          value={health ? health.purity.toFixed(2) : "—"}
          sub={health ? `coverage ${Math.round(health.coverage * 100)}%` : undefined}
        />
        <KpiCell
          label="Stale ratio"
          value={health ? `${Math.round(health.stale_ratio * 100)}%` : "—"}
          sub={
            pendingProposalCount > 0
              ? `${pendingProposalCount} proposals pending`
              : "gardener pending"
          }
          className="lg:border-r-0"
        />
      </div>

      {healthPlain ? (
        <div className="border-b border-border bg-[#eeedfe] px-4 py-2.5 sm:px-6 lg:px-7">
          <p className="text-[12px] leading-snug text-[#534ab7]">
            <span className="font-medium text-[#534ab7]">Health in plain language: </span>
            {healthPlain}
          </p>
        </div>
      ) : null}

      {pendingProposalCount > 0 ? (
        <div className="border-b border-border bg-[#faeeda] px-4 py-2.5 text-[12px] leading-snug text-[#633806] sm:px-6 lg:px-7">
          <span className="font-medium text-ink">Quality queue: </span>
          {pendingProposalCount} proposal{pendingProposalCount === 1 ? "" : "s"} from triage are waiting for a decision.{" "}
          <button
            type="button"
            onClick={() => setTab("gardener")}
            className="underline decoration-dotted underline-offset-2 hover:opacity-90"
          >
            Open Review
          </button>
        </div>
      ) : null}

      <div className="border-b border-border bg-bg px-4 py-3 sm:px-6 lg:px-7">
        <p className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Wiki workflow</p>
        <div className="mt-2 flex flex-wrap items-center gap-1 sm:gap-0">
          {wikiPathSteps.map((step, i) => (
            <div key={step.id} className="flex items-center">
              {i > 0 ? (
                <span className="hidden px-2 text-[12px] text-border sm:inline" aria-hidden>
                  →
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => setTab(step.id)}
                title={step.hint}
                className={clsx(
                  "flex flex-col rounded-lg border px-3 py-2 text-left transition-colors sm:min-w-[7.5rem]",
                  tab === step.id
                    ? "border-[#534ab7] bg-[#eeedfe]"
                    : "border-border bg-bg2 hover:border-border2 hover:bg-bg",
                )}
              >
                <span className="text-[12px] font-medium text-ink">{step.label}</span>
                <span className="text-[10px] text-muted">{step.hint}</span>
              </button>
            </div>
          ))}
        </div>
        <p className="mt-2 text-[11px] text-muted">
          On <span className="font-medium text-ink">Add &amp; search</span>, use keywords for query — Wiki search is full-text (FTS) over segments, not semantic / vector RAG.
        </p>
      </div>

      <div className="relative z-20 border-b border-border bg-bg px-4 sm:px-6 lg:px-7">
        <nav className="flex flex-wrap gap-1 pt-1" aria-label="Wiki sections">
          {tabs.map(({ id, title, subtitle }) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={clsx(
                "-mb-px border-b-2 px-3 py-2.5 text-left transition-colors",
                tab === id ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink",
              )}
            >
              <span className="block text-[13px] leading-tight">{title}</span>
              <span className="mt-0.5 block text-[10px] font-normal normal-case tracking-normal text-muted">{subtitle}</span>
            </button>
          ))}
        </nav>
      </div>

      <div className="relative z-0 flex min-h-0 w-full min-w-0 flex-1 flex-col overflow-y-auto overflow-x-hidden">
        {tab === "playground" ? (
          <div className="grid w-full min-w-0 grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-2 lg:gap-8 lg:px-7 lg:py-7">
            {ingestSuccessSummary ? (
              <div
                className="col-span-full flex flex-col gap-3 rounded-[12px] border border-[#b5d4f4] bg-[#e6f1fb] px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                role="status"
              >
                <p className="text-[13px] text-[#185fa5]">
                  <span className="font-medium">Ingest complete: </span>
                  {ingestSuccessSummary.segments} segment(s)
                  {ingestSuccessSummary.concepts > 0
                    ? `, ${ingestSuccessSummary.concepts} new concept hypothesis(es).`
                    : "."}
                </p>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => setTab("concepts")}
                    className="rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-bg hover:opacity-90"
                  >
                    Open concepts
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      if (ingestBannerTimerRef.current) clearTimeout(ingestBannerTimerRef.current);
                      setIngestSuccessSummary(null);
                    }}
                    className="rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px] font-medium text-ink hover:bg-bg2"
                  >
                    Dismiss
                  </button>
                </div>
              </div>
            ) : null}
            <section
              className="min-w-0 rounded-[12px] border border-border bg-bg p-4 sm:p-5"
              style={{ borderLeftWidth: 4, borderLeftColor: wikiAccent }}
            >
              <h2 className="text-[15px] font-medium text-ink">Add to your wiki</h2>
              <p className="mt-1 text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">
                Ingest &amp; concept extraction
              </p>
              <p className="mt-2 text-[12px] text-muted">
                Paste or upload to create segments. With auto-extract on (Settings), the platform proposes concept hypotheses from new text using schema-guided extraction — not free-form summarization.
              </p>
              <form onSubmit={onIngest} className="mt-4 space-y-3">
                <textarea
                  value={ingestText}
                  onChange={(e) => setIngestText(e.target.value)}
                  rows={12}
                  className="mt-1 w-full resize-y rounded-lg border border-border2 bg-bg3 px-3 py-2 font-mono text-[12px] leading-relaxed outline-none focus:border-[#888]"
                  placeholder="Paste text or markdown — extraction runs after ingest when enabled…"
                  required
                />
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <div>
                    <label className="text-[11px] text-subtle">user_id (optional)</label>
                    <input
                      value={userScopeIngest}
                      onChange={(e) => setUserScopeIngest(e.target.value)}
                      className="mt-1 w-full rounded-md border border-border bg-bg3 px-3 py-2 text-[13px] outline-none focus:ring-1 focus:ring-accent"
                      placeholder="Scope by end-user"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-subtle">Source title</label>
                    <input
                      value={sourceTitle}
                      onChange={(e) => setSourceTitle(e.target.value)}
                      className="mt-1 w-full rounded-md border border-border bg-bg3 px-3 py-2 text-[13px] outline-none focus:ring-1 focus:ring-accent"
                      placeholder="e.g. API overview"
                    />
                  </div>
                </div>
                <button
                  type="submit"
                  disabled={organizationWorkspace || ingestBusy || fileIngestBusy}
                  className="w-full rounded-lg bg-ink px-4 py-2.5 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                >
                  {organizationWorkspace ? "Ingestion unavailable in organization workspaces" : ingestBusy ? "Ingesting…" : "Ingest async"}
                </button>
                {ingestMsg ? (
                  <p
                    className={`text-[12px] ${ingestMsg.includes("segment") && !ingestMsg.toLowerCase().includes("fail") ? "text-success-text" : "text-error"}`}
                  >
                    {ingestMsg}
                  </p>
                ) : null}
              </form>

              <div className="mt-4 rounded-lg border border-border2 bg-bg3 px-3 py-3">
                <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Upload document</div>
                <p className="mt-1 text-[11px] text-muted">{INGEST_FORMATS_SUMMARY}</p>
                <label className="mt-3 inline-flex cursor-pointer">
                  <input
                    type="file"
                    className="sr-only"
                    accept={INGEST_ACCEPT}
                    onChange={onPickWikiFile}
                    disabled={organizationWorkspace || fileIngestBusy || ingestBusy}
                  />
                  <span className="rounded-lg border border-border bg-bg px-3 py-2 text-[12px] font-medium text-ink hover:bg-bg2">
                    {fileIngestBusy ? "Uploading…" : "Choose file"}
                  </span>
                </label>
                {fileIngestMsg ? (
                  <p
                    className={`mt-2 text-[12px] ${
                      fileIngestMsg.includes("segment") || fileIngestMsg.includes("Ingested") ? "text-success-text" : "text-error"
                    }`}
                  >
                    {fileIngestMsg}
                  </p>
                ) : null}
              </div>

              <div className="mt-6 border-t border-border pt-4">
                <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Extraction preview</div>
                {wizardQueuedFiles.length > 0 ? (
                  <div className="mt-3 rounded-lg border border-border bg-bg2 px-3 py-2.5">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-subtle">Files from create wizard</div>
                    <p className="mt-1 text-[11px] text-muted">
                      Names from the wizard are reminders only — use Upload document or paste text above to ingest.
                    </p>
                    <ul className="mt-2 space-y-1.5">
                      {wizardQueuedFiles.map((name) => (
                        <li
                          key={name}
                          className="flex items-center gap-2 text-[12px] text-ink"
                        >
                          <span className="text-subtle" aria-hidden>
                            ▸
                          </span>
                          <span className="min-w-0 truncate font-mono text-[12px]">{name}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                <ul className="mt-3 space-y-2">
                  {previewConcepts.length === 0 && wizardQueuedFiles.length === 0 ? (
                    <li className="text-[12px] text-muted">No concepts yet — ingest text or enable auto-extract.</li>
                  ) : null}
                  {previewConcepts.length === 0 && wizardQueuedFiles.length > 0 ? (
                    <li className="text-[12px] text-muted">No extracted concepts yet — run ingest above.</li>
                  ) : null}
                  {previewConcepts.map((c) => {
                    const conf = Number(c.confidence ?? 0);
                    return (
                      <li
                        key={c.id}
                        className="flex items-start gap-3 rounded-lg border border-border bg-bg3 px-3 py-2 text-[12px]"
                      >
                        <span
                          className="mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium uppercase"
                          style={{
                            background: c.state === "active" ? "#eaf3de" : "#f3f2ef",
                            color: c.state === "active" ? "#3b6d11" : "#5f5e5a",
                          }}
                        >
                          {c.state === "active" ? "create" : (c.state ?? "—")}
                        </span>
                        <div className="min-w-0 flex-1">
                          <div className="font-medium text-ink">{c.title ?? "Untitled"}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-[11px] text-muted">
                            <span className={clsx("rounded px-1.5 py-0.5", typeBadgeClass(c.concept_type ?? "fact"))}>
                              {c.concept_type ?? "—"}
                            </span>
                            <span>{conf.toFixed(2)}</span>
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </div>
            </section>

            <section
              className="min-w-0 rounded-[12px] border border-border bg-bg p-4 sm:p-5"
              style={{ borderLeftWidth: 4, borderLeftColor: wikiAccent }}
            >
              <h2 className="text-[15px] font-medium text-ink">Search the wiki</h2>
              <p className="mt-1 text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">
                Full-text query &amp; citations
              </p>
              <p className="mt-2 text-[12px] text-muted">
                This column runs <span className="font-medium text-ink">keyword full-text search (FTS)</span> over stored
                segments — not semantic / vector RAG. Use words and phrases that appear in your sources; related concepts
                may appear under the answer when available.
              </p>
              <form onSubmit={onQuery} className="mt-4 space-y-3">
                <textarea
                  value={queryText}
                  onChange={(e) => setQueryText(e.target.value)}
                  rows={4}
                  className="mt-1 w-full resize-y rounded-lg border border-border2 bg-bg3 px-3 py-2 text-[13px] outline-none focus:border-[#888]"
                  placeholder="What are the Q3 priorities?"
                  required
                />
                <div className="flex flex-wrap gap-2">
                  <input
                    value={queryUserScope}
                    onChange={(e) => setQueryUserScope(e.target.value)}
                    disabled={organizationWorkspace}
                    className="min-w-[140px] flex-1 rounded-md border border-border bg-bg3 px-3 py-2 text-[12px]"
                    placeholder="user_id (optional)"
                  />
                  <select
                    value={topK}
                    onChange={(e) => setTopK(Number(e.target.value))}
                    disabled={organizationWorkspace}
                    className="rounded-md border border-border bg-bg px-2 py-2 text-[12px]"
                  >
                    {[3, 5, 8, 12].map((k) => (
                      <option key={k} value={k}>
                        top_k = {k}
                      </option>
                    ))}
                  </select>
                </div>
                <button
                  type="submit"
                  disabled={organizationWorkspace || queryBusy}
                  className="w-full rounded-lg px-4 py-2.5 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                  style={{ backgroundColor: wikiAccent }}
                >
                  {organizationWorkspace ? "Query unavailable in organization workspaces" : queryBusy ? "Searching…" : "Run query"}
                </button>
                {queryMsg ? <p className="text-[12px] text-error">{queryMsg}</p> : null}
                {queryBody ? (
                  <div className="space-y-3 border-t border-border pt-4">
                    <p className="text-[12px] leading-relaxed text-ink [&_a]:font-medium [&_a]:text-[#534ab7] [&_a]:underline">
                      {queryBody.message}
                    </p>
                    <p className="text-[11px] text-subtle">Tokens: {formatTokens(queryBody.tokens_used)}</p>
                    {queryBody.citations.length > 0 ? (
                      <div>
                        <div className="mb-2 text-[10px] font-medium uppercase tracking-wide text-subtle">Sources</div>
                        <ul className="space-y-2">
                          {queryBody.citations.map((c, i) => (
                            <li
                              key={c.chunk_id || `citation-${i}`}
                              className="flex items-start justify-between gap-2 rounded-md border border-border2 bg-bg3 px-3 py-2 text-[11px]"
                            >
                              <div className="min-w-0">
                                <span
                                  className="mr-2 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium uppercase"
                                  style={{ background: wikiAccentBg, color: wikiAccent }}
                                >
                                  Wiki
                                </span>
                                <span className="font-mono text-[10px] text-subtle">
                                  {(c.chunk_id ?? "").slice(0, 10)}…
                                </span>
                                <p className="mt-1 text-[12px] leading-relaxed text-ink">
                                  <WikiHighlightedSnippet text={c.snippet ?? ""} />
                                </p>
                              </div>
                              <span className="shrink-0 text-[11px] text-muted">
                                {(typeof c.score === "number" ? c.score : 0).toFixed(2)}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                    {queryBody.wiki_related_concepts && queryBody.wiki_related_concepts.length > 0 ? (
                      <div>
                        <div className="mb-2 text-[10px] font-medium uppercase tracking-wide text-subtle">
                          Related concepts
                        </div>
                        <ul className="flex flex-wrap gap-2">
                          {queryBody.wiki_related_concepts.map((rc) => (
                            <li
                              key={rc.id}
                              className="rounded-md border border-border bg-bg2 px-2.5 py-1.5 text-[11px]"
                            >
                              <span className="font-medium text-ink">{rc.title || rc.id.slice(0, 8)}</span>
                              <span
                                className={clsx(
                                  "ml-1.5 inline-block rounded px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-wide",
                                  stateBadgeClass(rc.state ?? ""),
                                )}
                              >
                                {rc.state ?? "—"}
                              </span>
                            </li>
                          ))}
                        </ul>
                      </div>
                    ) : null}
                  </div>
                ) : null}
                {organizationWorkspace ? <p className="text-[11px] text-[#633806]">Organization billing is not available yet. Ingest and query are disabled to protect personal token balances.</p> : null}
              </form>
            </section>
          </div>
        ) : null}

        {tab === "documents" ? (
          <div className="w-full min-w-0 px-4 py-6 sm:px-6 lg:px-7">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <h2 className="text-[15px] font-medium text-ink">Documents</h2>
                <p className="mt-1 text-[12px] text-muted">
                  Ingested sources and segment counts; delete removes segments (concept source links are cleared).
                </p>
              </div>
              <button
                type="button"
                disabled={organizationWorkspace || !canManage}
                onClick={() => setTab("playground")}
                className="inline-flex items-center justify-center rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-bg hover:opacity-90"
              >
                Open Add &amp; search
              </button>
            </div>
            {documentsMsg ? <p className="mb-4 text-[12px] text-error">{documentsMsg}</p> : null}
            {wikiSourcesLoading ? (
              <p className="text-[13px] text-muted">Loading…</p>
            ) : wikiSources.length === 0 ? (
              <div className="rounded-[12px] border border-dashed border-border2 bg-bg2 px-6 py-14 text-center">
                <p className="text-[15px] font-medium text-ink">No sources yet</p>
                <p className="mx-auto mt-2 max-w-md text-[13px] text-muted">
                  Add text or a file on <span className="font-medium text-ink">Add &amp; search</span>. Each ingest creates
                  a source row and searchable segments; concepts appear after extraction when enabled.
                </p>
                <button
                  type="button"
                  onClick={() => setTab("playground")}
                  className="mt-6 rounded-lg bg-ink px-5 py-2.5 text-[13px] font-medium text-bg hover:opacity-90"
                >
                  Go to Add &amp; search
                </button>
              </div>
            ) : (
              <div className="overflow-x-auto rounded-[12px] border border-border bg-bg">
                <table className="w-full min-w-[640px] text-left text-[13px]">
                  <thead className="border-b border-border bg-bg2 text-[10px] font-medium uppercase tracking-wide text-subtle">
                    <tr>
                      <th className="px-4 py-2.5">Title</th>
                      <th className="px-4 py-2.5">Segments</th>
                      <th className="px-4 py-2.5">user_id</th>
                      <th className="px-4 py-2.5">Added</th>
                      <th className="px-4 py-2.5 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {wikiSources.map((s) => (
                      <tr key={s.id} className="border-b border-border last:border-0 hover:bg-bg2/50">
                        <td className="max-w-[280px] truncate px-4 py-3 font-medium text-ink" title={s.title}>
                          {s.title || "—"}
                        </td>
                        <td className="px-4 py-3">{s.segment_count}</td>
                        <td className="max-w-[160px] truncate px-4 py-3 font-mono text-[12px] text-muted" title={s.user_scope}>
                          {s.user_scope?.trim() ? s.user_scope : "—"}
                        </td>
                        <td className="px-4 py-3 text-[12px] text-subtle">{formatRelativeTime(s.created_at)}</td>
                        <td className="whitespace-nowrap px-4 py-3 text-right">
                          <button
                            type="button"
                            disabled={!canManage || deletingWikiSourceId === s.id}
                            onClick={() => void onDeleteWikiSource(s.id, s.title)}
                            className="rounded-md border border-[#f09595] bg-[#fcebeb] px-2.5 py-1 text-[11px] font-medium text-[#a32d2d] hover:opacity-90 disabled:opacity-50"
                          >
                            {deletingWikiSourceId === s.id ? "…" : "Delete"}
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        ) : null}

        {tab === "concepts" ? (
          <div className="w-full min-w-0 px-4 py-6 sm:px-6 lg:px-7">
            <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center">
              <div className="min-w-0 flex-1">
                <input
                  value={conceptSearch}
                  onChange={(e) => setConceptSearch(e.target.value)}
                  onKeyDown={(e) => e.key === "Enter" && void loadTabData()}
                  className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-[13px] outline-none focus:border-border2"
                  placeholder="Search concepts by title or description…"
                />
                <p className="mt-1.5 text-[11px] text-muted">
                  Server-side filter: use keywords that appear in titles or text — same idea as the wiki FTS column, scoped to concepts.
                </p>
              </div>
              <div className="flex rounded-lg border border-border p-0.5">
                {(
                  [
                    ["all", "All"],
                    ["active", "Active"],
                    ["stale", "Stale"],
                  ] as const
                ).map(([id, label]) => (
                  <button
                    key={id}
                    type="button"
                    onClick={() => setConceptFilter(id)}
                    className={clsx(
                      "rounded-md px-3 py-1.5 text-[12px] font-medium transition-colors",
                      conceptFilter === id ? "bg-bg2 text-ink" : "text-muted hover:text-ink",
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
              <button
                type="button"
                onClick={() => void loadTabData()}
                className="rounded-lg border border-border px-3 py-2 text-[12px] hover:bg-bg2"
              >
                Search
              </button>
            </div>

            <div className="mb-4 flex flex-wrap items-center gap-2 rounded-lg border border-border bg-bg2 px-3 py-2">
              <span className="text-[10px] font-medium uppercase tracking-wide text-subtle">Types</span>
              <div className="flex flex-wrap gap-2">
                {CONCEPT_TYPE_LEGEND.map((item) => (
                  <span
                    key={item.type}
                    className="inline-flex items-center gap-1.5 rounded-md border border-border bg-bg px-2 py-1 text-[11px]"
                    title={item.hint}
                  >
                    <span className={clsx("h-1.5 w-1.5 shrink-0 rounded-full", typeDotClass(item.type))} aria-hidden />
                    <span className="font-medium text-ink">{item.label}</span>
                  </span>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto rounded-[12px] border border-border bg-bg [-webkit-overflow-scrolling:touch]">
              <table className="w-full min-w-[min(100%,560px)] text-left text-[13px] sm:min-w-[640px]">
                <thead className="border-b border-border bg-bg2 text-[10px] font-medium uppercase tracking-wide text-subtle">
                  <tr>
                    <th className="px-4 py-2.5">Concept</th>
                    <th className="px-4 py-2.5">Type</th>
                    <th className="px-4 py-2.5">State</th>
                    <th className="px-4 py-2.5">Confidence</th>
                    <th className="px-4 py-2.5">Evidence</th>
                  </tr>
                </thead>
                <tbody>
                  {filteredConcepts.map((c) => {
                    const conf = Number(c.confidence ?? 0);
                    return (
                    <tr key={c.id} className="border-b border-border last:border-0">
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <span className={clsx("h-2 w-2 shrink-0 rounded-full", typeDotClass(c.concept_type ?? ""))} aria-hidden />
                          <span className="font-medium text-ink">{c.title ?? "—"}</span>
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <span className={clsx("inline-block rounded-full px-2 py-0.5 text-[11px] font-medium", typeBadgeClass(c.concept_type ?? ""))}>
                          {c.concept_type ?? "—"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className={clsx("inline-block rounded-full px-2 py-0.5 text-[11px] font-medium", stateBadgeClass(c.state ?? ""))}>
                          {c.state ?? "—"}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 w-16 overflow-hidden rounded-full bg-bg2">
                            <div
                              className={clsx(
                                "h-full rounded-full",
                                conf >= 0.7 ? "bg-[#534ab7]" : conf >= 0.4 ? "bg-[#185fa5]" : "bg-[#a32d2d]",
                              )}
                              style={{ width: `${Math.round(Math.min(1, Math.max(0, conf)) * 100)}%` }}
                            />
                          </div>
                          <span className="text-[12px] text-muted">{conf.toFixed(2)}</span>
                        </div>
                      </td>
                      <td className="max-w-[min(320px,44vw)] px-4 py-3 align-top">
                        <div className="flex flex-col gap-1">
                          {c.source_title?.trim() ? (
                            <span
                              className="text-[12px] font-medium leading-snug text-ink line-clamp-1"
                              title={c.source_title}
                            >
                              {c.source_title}
                            </span>
                          ) : (
                            <span className="text-[12px] text-muted">—</span>
                          )}
                          {c.description?.trim() ? (
                            <p className="line-clamp-3 text-[11px] leading-snug text-muted" title={c.description}>
                              {c.description}
                            </p>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );})}
                </tbody>
              </table>
              {filteredConcepts.length === 0 ? (
                <div className="p-8 text-center">
                  {concepts.length === 0 ? (
                    <>
                      <p className="text-[15px] font-medium text-ink">No concepts yet</p>
                      <p className="mx-auto mt-2 max-w-md text-[13px] text-muted">
                        Ingest content on <span className="font-medium text-ink">Add &amp; search</span> and keep auto-extract
                        enabled in Settings so the router can create hypotheses.
                      </p>
                      <button
                        type="button"
                        onClick={() => setTab("playground")}
                        className="mt-6 rounded-lg bg-ink px-5 py-2.5 text-[13px] font-medium text-bg hover:opacity-90"
                      >
                        Go to Add &amp; search
                      </button>
                    </>
                  ) : (
                    <p className="text-[13px] text-muted">No concepts match this filter or search — try clearing filters or different keywords.</p>
                  )}
                </div>
              ) : null}
            </div>
          </div>
        ) : null}

        {tab === "actionlog" ? (
          <div className="w-full min-w-0 px-4 py-6 sm:px-6 lg:px-7">
            <div className="rounded-[12px] border border-border bg-bg">
            {actions.map((a, idx) => {
              const pl = (a.payload ?? {}) as Record<string, unknown>;
              const vis = actionVisual(a.action ?? "");
              const titleLine =
                (typeof pl.concept_title === "string" && pl.concept_title) ||
                payloadTitle(pl) ||
                a.target_kind ||
                "Entry";
              return (
                <div
                  key={a.id}
                  className={clsx(
                    "flex items-start gap-3 px-4 py-4 sm:gap-4 sm:px-5",
                    idx !== actions.length - 1 ? "border-b border-border" : "",
                  )}
                >
                  <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: vis.dot }} aria-hidden />
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="rounded px-2 py-0.5 text-[11px] font-medium capitalize"
                        style={{ backgroundColor: vis.chipBg, color: vis.chipText }}
                      >
                        {a.action ?? "—"}
                      </span>
                      <span className="text-[13px] font-medium text-ink">{titleLine}</span>
                    </div>
                    {a.rationale ? <p className="mt-1 text-[12px] text-muted">{a.rationale}</p> : null}
                    {!a.rationale && (
                      <p className="mt-1 text-[12px] text-muted">
                        {a.actor === "system" ? "Router decision" : `Actor: ${a.actor}`}
                      </p>
                    )}
                    <p className="mt-2 text-[11px] text-subtle">
                      worker:{a.actor === "system" ? "route" : (a.actor ?? "system")} ·{" "}
                      {a.created_at ? formatRelativeTime(a.created_at) : "—"}
                    </p>
                  </div>
                </div>
              );
            })}
            {actions.length === 0 ? (
              <p className="p-6 text-[13px] text-muted sm:p-8">No actions logged yet.</p>
            ) : null}
            </div>
          </div>
        ) : null}

        {tab === "gardener" ? (
          <div className="w-full min-w-0 px-4 py-6 sm:px-6 lg:px-7">
            <div
              className="mb-4 rounded-lg border px-4 py-3"
              style={{ borderColor: wikiAccent, background: wikiAccentBg }}
            >
              <p className="text-[13px] font-medium text-ink">Optional review workflow</p>
              <p className="mt-1 text-[12px] text-muted">
                You can use Wiki without ever opening Review. When the knowledge base grows, triage surfaces merge ideas and
                cleanup suggestions — everything stays pending until you approve.
              </p>
            </div>
              {organizationWorkspace ? (
                <div className="mb-4 rounded-lg border border-[#e8c9a0] bg-[#faeeda] px-4 py-3 text-[#633806]">
                  <p className="text-[13px] font-medium">Review mutations are unavailable in organization workspaces</p>
                  <p className="mt-1 text-[12px]">Triage, approving proposals, and per-item review actions can incur metered work. They stay disabled until organization billing is supported.</p>
                </div>
              ) : gardenerPlanOk === false ? (
              <div
                className="mb-4 rounded-lg border border-[#b5d4f4] px-4 py-3"
                style={{ background: "#e6f1fb" }}
              >
                <p className="text-[13px] font-medium text-[#185fa5]">Gardener is not on your current plan</p>
                <p className="mt-1 text-[12px] text-[#185fa5]/90">
                  Phase 0 triage and LLM proposals require a plan with Gardener enabled. You can still review the repair
                  list below.
                </p>
                <Link
                  href={organizationWorkspace ? instanceWorkspacePath() : "/billing"}
                  className="mt-2 inline-block text-[12px] font-medium text-[#185fa5] underline hover:opacity-90"
                >
                  {organizationWorkspace ? "Back to organization instances" : "View plans &amp; billing"}
                </Link>
              </div>
            ) : null}

            <details className="mb-4 rounded-lg border border-[#b5d4f4] bg-[#e6f1fb] px-4 py-3 text-[#185fa5]">
              <summary className="cursor-pointer list-none text-[13px] font-medium [&::-webkit-details-marker]:hidden">
                <span className="underline decoration-[#185fa5]/40 underline-offset-2">How Gardener triage works</span>
              </summary>
              <div className="mt-3 space-y-3 text-[12px] leading-relaxed text-[#185fa5]/95">
                <p>
                  <span className="font-medium text-[#185fa5]">What happens when you click Run triage</span> — Phase 0 only
                  creates <em>suggestions</em>, nothing is merged or changed until you approve each proposal.
                </p>
                <ul className="list-disc space-y-1.5 pl-5">
                  <li>
                    <span className="font-medium">Heuristic pass</span> — finds multiple{" "}
                    <strong>active</strong> concepts that share the same title (ignoring case and extra spaces) and suggests
                    merging them.
                  </li>
                  <li>
                    <span className="font-medium">LLM pass</span> — if the server has a language model API configured, a
                    model may suggest merges or state changes (e.g. stale / weak). If not configured, only the heuristic
                    pass runs.
                  </li>
                </ul>
                <p className="font-medium text-[#185fa5]">Why you might get zero new proposals</p>
                <ul className="list-disc space-y-1.5 pl-5">
                  <li>No duplicate titles among your active concepts.</li>
                  <li>The LLM returned an empty list — nothing looked worth flagging.</li>
                  <li>Very few or no active concepts yet — ingest content and ensure concept extraction is enabled where needed.</li>
                  <li>A pending merge for the same duplicate title already exists (we avoid duplicates).</li>
                  <li>Only heuristic ran — no LLM — so you only see proposals when duplicate titles exist.</li>
                </ul>
              </div>
            </details>

            <div
              className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[#e8c9a0] px-4 py-3"
              style={{ background: "#faeeda" }}
            >
              <div>
                <p className="text-[13px] font-medium text-[#633806]">
                  {pendingProposalCount} proposal{pendingProposalCount === 1 ? "" : "s"} pending
                </p>
                <p className="text-[12px] text-[#633806]/90">Phase 0 triage (heuristic + optional LLM) — not applied until approved.</p>
                {triageNotice ? (
                  <p
                    className={`mt-2 text-[12px] ${triageNotice.includes("Triage finished") ? "text-[#3b6d11]" : "text-[#a32d2d]"}`}
                  >
                    {triageNotice}
                  </p>
                ) : null}
              </div>
              <button
                type="button"
                title={gardenerPlanOk === false ? "Upgrade your plan to run triage" : undefined}
                disabled={organizationWorkspace || !canManage || triageBusy || gardenerPlanOk === false}
                onClick={() => void onTriage()}
                className="shrink-0 rounded-lg px-4 py-2 text-[12px] font-medium text-[#633806] hover:opacity-90 disabled:opacity-50"
                style={{ background: "#e8c9a0", border: "1px solid #ba7517" }}
              >
                {triageBusy ? "Running…" : "Run triage"}
              </button>
            </div>

                {repairConcepts.length > 0 ? (
              <div className="mb-6 rounded-[12px] border border-border bg-bg px-4 py-4 sm:px-5">
                <h2 className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Repair queue</h2>
                <p className="mt-1 text-[12px] text-muted">
                  Concepts in stale, disputed, or weak state ({repairConcepts.length}).
                </p>
                <ul className="mt-3 space-y-2">
                  {repairConcepts.slice(0, 12).map((c) => (
                    <li
                      key={c.id}
                      className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border pb-2 text-[13px] last:border-0 last:pb-0"
                    >
                      <span className="min-w-0 font-medium text-ink">{c.title}</span>
                      <span
                        className={clsx(
                          "shrink-0 rounded px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide",
                          stateBadgeClass(c.state ?? ""),
                        )}
                      >
                        {c.state ?? "—"}
                      </span>
                    </li>
                  ))}
                </ul>
                {repairConcepts.length > 12 ? (
                  <p className="mt-2 text-[11px] text-subtle">Showing 12 of {repairConcepts.length}.</p>
                ) : null}
              </div>
            ) : (
              <p className="mb-6 text-[12px] text-muted">No concepts flagged for repair (stale / disputed / weak).</p>
            )}

            <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-[12px] text-muted">
                <span>Proposals</span>
                <select
                  value={proposalListFilter}
                  onChange={(e) => setProposalListFilter(e.target.value === "all" ? "all" : "pending")}
                  className="rounded-md border border-border bg-bg px-2 py-1.5 text-[12px] text-ink"
                >
                  <option value="pending">Pending only</option>
                  <option value="all">All statuses</option>
                </select>
              </label>
            </div>

            <ul className="space-y-4">
                    {proposals.map((p) => {
                const tag = proposalTagStyle(p.proposal_type);
                const pay = p.payload as Record<string, unknown>;
                const titleText =
                  payloadTitle(pay) ||
                  (typeof pay?.concept_ids === "object" ? "Proposal" : p.proposal_type);
                return (
                  <li
                    key={p.id}
                    className="relative min-w-0 rounded-[12px] border border-border bg-bg px-4 py-4 sm:px-5"
                  >
                    <span className="absolute right-3 top-3 text-[11px] text-subtle sm:right-4 sm:top-4">Phase 0</span>
                    <span
                      className="inline-block rounded px-2 py-0.5 text-[11px] font-medium capitalize"
                      style={{ backgroundColor: tag.bg, color: tag.text }}
                    >
                      {p.proposal_type.replace(/_/g, " ")}
                    </span>
                    {proposalListFilter === "all" ? (
                      <span className="ml-2 inline-block rounded border border-border bg-bg2 px-2 py-0.5 text-[10px] font-medium uppercase tracking-wide text-muted">
                        {p.status}
                      </span>
                    ) : null}
                    <h3 className="mt-2 text-[14px] font-medium text-ink">{titleText}</h3>
                    <p className="mt-1 text-[12px] text-muted">
                      {typeof pay?.reason === "string"
                        ? pay.reason
                        : "Review — approve to apply or reject to dismiss."}
                    </p>
                  {p.status === "pending" && canManage ? (
                    <div className="mt-4 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await approveWikiProposal(token, instanceId, p.id);
                          const [next, rc] = await Promise.all([
                            getWikiProposals(token, instanceId, proposalListFilter === "all" ? "all" : "pending"),
                            getWikiRepairConcepts(token, instanceId),
                          ]);
                          setProposals(next);
                          setRepairConcepts(rc);
                          void loadPendingProposals();
                          void loadHealth();
                        }}
                        className="rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-bg hover:opacity-90"
                      >
                        Approve
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await rejectWikiProposal(token, instanceId, p.id);
                          const next = await getWikiProposals(
                            token,
                            instanceId,
                            proposalListFilter === "all" ? "all" : "pending",
                          );
                          setProposals(next);
                          void loadPendingProposals();
                        }}
                        className="rounded-lg border border-border2 bg-bg px-4 py-2 text-[12px] font-medium text-ink hover:bg-bg2"
                      >
                        Reject
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await dismissWikiProposal(token, instanceId, p.id);
                          const next = await getWikiProposals(
                            token,
                            instanceId,
                            proposalListFilter === "all" ? "all" : "pending",
                          );
                          setProposals(next);
                          void loadPendingProposals();
                        }}
                        className="rounded-lg border border-border bg-bg3 px-4 py-2 text-[12px] font-medium text-muted hover:bg-bg2 hover:text-ink"
                      >
                        Dismiss
                      </button>
                    </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
            {proposals.length === 0 ? (
              <p className="text-[13px] text-muted">
                {proposalListFilter === "pending" ? "No pending proposals." : "No proposals in this list."}
              </p>
            ) : null}
          </div>
        ) : null}

        {tab === "settings" ? (
          <div className="grid w-full min-w-0 grid-cols-1 gap-6 px-4 py-6 sm:px-6 lg:grid-cols-2 lg:px-7">
            <section className="min-w-0 rounded-[12px] border border-border bg-bg p-4 sm:p-5">
              <h2 className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Basic</h2>
              <dl className="mt-4 space-y-3 text-[13px]">
                <div className="flex justify-between gap-4 border-b border-border pb-3">
                  <dt className="text-muted">Name</dt>
                  <dd className="font-medium text-ink">{inst.name}</dd>
                </div>
                <div className="flex justify-between gap-4 border-b border-border pb-3">
                  <dt className="text-muted">Type</dt>
                  <dd className="font-medium text-ink">Wiki</dd>
                </div>
                <div className="flex justify-between gap-4 border-b border-border pb-3">
                  <dt className="text-muted">Created</dt>
                  <dd className="text-ink">{new Date(inst.created_at).toLocaleDateString()}</dd>
                </div>
                <div className="flex justify-between gap-4 border-b border-border pb-3">
                  <dt className="text-muted">Instance ID</dt>
                  <dd className="font-mono text-[11px] text-ink">{inst.id}</dd>
                </div>
                <div className="flex items-center justify-between gap-4 pt-1">
                  <dt className="text-muted">Auto-extract on ingest</dt>
                  <dd>
                    <button
                      type="button"
                      disabled={!canManage || settingsBusy}
                      onClick={() => void onToggleAutoExtract()}
                      className={clsx(
                        "relative h-[22px] w-10 rounded-full transition-colors",
                        autoExtract ? "bg-ink" : "bg-border2",
                      )}
                      aria-pressed={autoExtract}
                    >
                      <span
                        className={clsx(
                          "absolute top-[3px] h-4 w-4 rounded-full bg-bg shadow transition-[left]",
                          autoExtract ? "left-[22px]" : "left-[3px]",
                        )}
                      />
                    </button>
                  </dd>
                </div>
              </dl>
              <p className="mt-3 rounded-lg border border-border bg-bg3 px-3 py-2.5 text-[11px] leading-relaxed text-muted">
                <span className="font-medium text-ink">Auto-extract</span> runs schema-guided extraction after each ingest so
                new text can become candidate concept hypotheses, then the router decides create / attach / refine /
                reject. Turning it off still stores segments and sources, but skips automatic hypothesis proposals — use
                that if you only want a searchable archive without concept churn. Extraction uses the server&apos;s
                configured models and your plan limits.
              </p>
              {billingAvailable ? <p className="mt-4 text-[11px] text-subtle">
                Tokens (month, all instances): {tokensMonth != null ? formatTokens(tokensMonth) : "—"}
              </p> : <p className="mt-4 text-[11px] text-subtle">Organization billing is not available yet.</p>}
            </section>

            <section className="min-w-0 rounded-[12px] border border-border bg-bg p-4 sm:p-5">
              <h2 className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Danger zone</h2>
              <p className="mt-2 text-[12px] text-muted">Pausing stops ingest/query. Deleting is permanent.</p>
              <div className="mt-5 flex flex-wrap gap-2">
                {canManage ? <button
                  type="button"
                  disabled={settingsBusy}
                  onClick={() => void onPauseToggle()}
                  className="rounded-lg border border-border2 px-4 py-2 text-[12px] font-medium text-ink hover:bg-bg2 disabled:opacity-50"
                >
                  {inst.status === "active" ? "Pause instance" : "Resume instance"}
                </button> : null}
                {canManage ? <button
                  type="button"
                  onClick={() => void onDeleteInstance()}
                  className="rounded-lg border border-[#f09595] bg-[#fcebeb] px-4 py-2 text-[12px] font-medium text-[#a32d2d] hover:opacity-90"
                >
                  Delete instance
                </button> : null}
              </div>
            </section>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function KpiCell({
  label,
  value,
  sub,
  className,
}: {
  label: string;
  value: string | number;
  sub?: string;
  className?: string;
}) {
  return (
    <div
      className={clsx(
        "min-w-0 border-b border-border px-3 py-3 sm:px-4 sm:py-4 lg:border-b-0 lg:border-r lg:py-4 lg:last:border-r-0",
        className,
      )}
    >
      <div className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">{label}</div>
      <div className="mt-1 text-2xl font-medium tracking-tight text-ink">{value}</div>
      {sub ? <div className="mt-0.5 text-[11px] text-muted">{sub}</div> : null}
    </div>
  );
}
