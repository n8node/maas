"use client";

import Link from "next/link";
import { type FormEvent, useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";

import {
  getLastMemoryWorkspace,
  isOrganizationMemoryWorkspace,
  getReflectiveStats,
  ingestInstance,
  instanceWorkspacePath,
  listReflectiveReactions,
  listReflectivePatterns,
  listReflectiveTensions,
  listReflectiveActionLog,
  patchInstance,
  type MemoryInstanceDTO,
  type ReflectiveReactionDTO,
  type ReflectiveStatsDTO,
  type ReflectivePatternDTO,
  type ReflectiveTensionDTO,
  type ReflectiveActionLogDTO,
} from "@/lib/api";
import { MemoryTypePillsRow } from "@/components/instances/MemoryTypePillsRow";
import { getToken } from "@/lib/token";

/** Reflective memory type accent — mnemoniqa-design-system */
const COL = "#993556";
type ReflectiveTab = "reactions" | "patterns" | "tensions" | "action_log" | "settings";

function formatReactionAge(iso: string): string {
  const t = new Date(iso).getTime();
  if (!Number.isFinite(t)) return "—";
  const sec = Math.max(0, Math.floor((Date.now() - t) / 1000));
  if (sec < 60) return "just now";
  const min = Math.floor(sec / 60);
  if (min < 60) return `${min}m ago`;
  const h = Math.floor(min / 60);
  if (h < 48) return `${h}h ago`;
  const d = Math.floor(h / 24);
  if (d < 14) return `${d}d ago`;
  const w = Math.floor(d / 7);
  if (w < 9) return `${w}w ago`;
  return `${Math.floor(d / 30)}mo ago`;
}

function KpiCell({
  label,
  value,
  sub,
  className,
}: {
  label: string;
  value: string;
  sub?: string;
  className?: string;
}) {
  return (
    <div className={clsx("border-r border-border px-4 py-3 sm:px-5", className)}>
      <div className="text-[22px] font-medium tracking-tight text-ink">{value}</div>
      <div className="mt-0.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">{label}</div>
      {sub ? <div className="mt-0.5 text-[11px] text-muted">{sub}</div> : null}
    </div>
  );
}

function EpistemicPill({ kind }: { kind: "explicit" | "inferred" }) {
  if (kind === "explicit") {
    return (
      <span className="rounded-md bg-[#eeedfe] px-2 py-0.5 text-[11px] font-medium text-[#534ab7]">explicit</span>
    );
  }
  return (
    <span className="rounded-md bg-[#faeeda] px-2 py-0.5 text-[11px] font-medium text-[#854f0b]">inferred</span>
  );
}

export function ReflectiveInstancePanels({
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
  const [tab, setTab] = useState<ReflectiveTab>("reactions");
  const [settingsBusy, setSettingsBusy] = useState(false);
  const [ingestOpen, setIngestOpen] = useState(false);
  const [ingestText, setIngestText] = useState("");
  const [ingestUser, setIngestUser] = useState("");
  const [ingestConsent, setIngestConsent] = useState(true);
  const [ingestBusy, setIngestBusy] = useState(false);
  const [ingestErr, setIngestErr] = useState<string | null>(null);

  const [reactionFilter, setReactionFilter] = useState("");
  const [epistemicFilter, setEpistemicFilter] = useState<"all" | "explicit" | "inferred">("all");
  const [reflectiveStats, setReflectiveStats] = useState<ReflectiveStatsDTO | null>(null);
  const [reflectiveReactions, setReflectiveReactions] = useState<ReflectiveReactionDTO[]>([]);
  const [reflectivePatterns, setReflectivePatterns] = useState<ReflectivePatternDTO[]>([]);
  const [reflectiveTensions, setReflectiveTensions] = useState<ReflectiveTensionDTO[]>([]);
  const [reflectiveActionLog, setReflectiveActionLog] = useState<ReflectiveActionLogDTO[]>([]);
  const [reflectiveLoading, setReflectiveLoading] = useState(false);
  const [reflectiveErr, setReflectiveErr] = useState<string | null>(null);

  const consentRequired = useMemo(() => {
    const p = inst.config?.privacy as Record<string, unknown> | undefined;
    return p?.consent_required_on_ingest === true;
  }, [inst.config]);

  const statusLabel = inst.status ? inst.status.charAt(0).toUpperCase() + inst.status.slice(1) : "—";

  const createdLabel = useMemo(() => {
    try {
      return new Date(inst.created_at).toLocaleDateString(undefined, {
        year: "numeric",
        month: "long",
        day: "numeric",
      });
    } catch {
      return "—";
    }
  }, [inst.created_at]);

  const displayId = inst.id.length > 12 ? `${inst.id.slice(0, 8)}…` : inst.id;

  const loadReflective = useCallback(async () => {
    if (!token) {
      setReflectiveStats(null);
      setReflectiveReactions([]);
      setReflectivePatterns([]);
      setReflectiveTensions([]);
      setReflectiveActionLog([]);
      setReflectiveLoading(false);
      return;
    }
    setReflectiveLoading(true);
    setReflectiveErr(null);
    try {
      const [s, r, p, t, a] = await Promise.all([
        getReflectiveStats(token, instanceId),
        listReflectiveReactions(token, instanceId, { limit: 200 }),
        listReflectivePatterns(token, instanceId, { limit: 80 }),
        listReflectiveTensions(token, instanceId, { limit: 80 }),
        listReflectiveActionLog(token, instanceId, { limit: 120 }),
      ]);
      setReflectiveStats(s);
      setReflectiveReactions(r);
      setReflectivePatterns(p);
      setReflectiveTensions(t);
      setReflectiveActionLog(a);
    } catch (e) {
      setReflectiveErr(e instanceof Error ? e.message : "Could not load reflective data");
      setReflectiveStats(null);
      setReflectiveReactions([]);
      setReflectivePatterns([]);
      setReflectiveTensions([]);
      setReflectiveActionLog([]);
    } finally {
      setReflectiveLoading(false);
    }
  }, [token, instanceId]);

  useEffect(() => {
    loadReflective();
  }, [loadReflective]);

  const filteredReactions = useMemo(() => {
    const q = reactionFilter.trim().toLowerCase();
    return reflectiveReactions.filter((r) => {
      const ep = r.epistemic === "explicit" ? "explicit" : "inferred";
      if (epistemicFilter !== "all" && ep !== epistemicFilter) return false;
      if (!q) return true;
      const u = (r.user_id ?? "").toLowerCase();
      if (q === "explicit" || q === "inferred") return ep === q;
      return r.reaction_state.toLowerCase().includes(q) || u.includes(q);
    });
  }, [reactionFilter, epistemicFilter, reflectiveReactions]);

  async function onPauseToggle() {
    if (!token) return;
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

  async function onIngestSubmit(e: FormEvent) {
    e.preventDefault();
    if (!token) return;
    if (consentRequired && !ingestConsent) {
      setIngestErr("Consent is required for this instance.");
      return;
    }
    setIngestBusy(true);
    setIngestErr(null);
    try {
      await ingestInstance(token, instanceId, {
        text: ingestText,
        user_id: ingestUser.trim() || undefined,
        source_label: "dashboard-reflective",
        ...(consentRequired ? { consent: ingestConsent } : {}),
      });
      setIngestText("");
      setIngestOpen(false);
      onRefreshInstance();
      await loadReflective();
    } catch (err) {
      setIngestErr(err instanceof Error ? err.message : "Ingest failed");
    } finally {
      setIngestBusy(false);
    }
  }

  const tabs: [ReflectiveTab, string][] = [
    ["reactions", "Reactions"],
    ["patterns", "Patterns"],
    ["tensions", "Tensions"],
    ["action_log", "Action log"],
    ["settings", "Settings"],
  ];

  return (
    <div className="flex min-h-0 w-full min-w-0 flex-1 flex-col bg-bg3">
      <div className="border-b border-border bg-bg px-4 py-3 sm:px-6 lg:px-7">
        <MemoryTypePillsRow activeId="reflective" />
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-border bg-bg px-4 py-3 sm:px-6 lg:px-7">
        <div className="flex items-center gap-2 text-[12px] text-muted">
          <Link href={instanceWorkspacePath()} className="hover:text-ink">
            Instances
          </Link>
          <span className="text-border2">›</span>
          <span className="font-semibold text-ink">{inst.name}</span>
        </div>
        <div className="flex flex-wrap items-center justify-end gap-2">
          <span className="inline-flex items-center gap-1.5 text-[12px] text-muted">
            <span className={clsx("h-2 w-2 rounded-full", inst.status === "active" ? "bg-[#639922]" : "bg-[#ba7517]")} />
            {statusLabel}
          </span>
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
            disabled={organizationWorkspace}
            onClick={() => {
              setIngestErr(null);
              setIngestOpen(true);
            }}
            className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bg hover:opacity-90"
          >
            Ingest
          </button>
        </div>
      </div>

      <div className="grid w-full min-w-0 grid-cols-2 border-b border-border bg-bg sm:grid-cols-3 lg:grid-cols-5">
        <KpiCell
          label="Patterns"
          value={reflectiveLoading ? "—" : String(reflectiveStats?.patterns_count ?? 0)}
          sub={reflectiveStats?.patterns_sub || "≥3 episodes each"}
        />
        <KpiCell
          label="Tensions"
          value={reflectiveLoading ? "—" : String(reflectiveStats?.tensions_count ?? 0)}
          sub={reflectiveStats?.tensions_sub || "0 unresolved"}
        />
        <KpiCell
          label="Reactions"
          value={reflectiveLoading ? "—" : String(reflectiveStats?.reactions_count ?? 0)}
          sub={reflectiveStats?.reactions_sub || `${reflectiveStats?.users_tracked ?? 0} users tracked`}
        />
        <KpiCell
          label="Avg confidence"
          value={
            reflectiveLoading ? "—" : (reflectiveStats?.avg_confidence ?? 0).toLocaleString(undefined, { maximumFractionDigits: 2 })
          }
          sub={reflectiveStats?.avg_confidence_sub || `${reflectiveStats?.pct_inferred ?? 0}% inferred`}
        />
        <KpiCell
          label="Repair queue"
          value={reflectiveLoading ? "—" : String(reflectiveStats?.repair_queue ?? 0)}
          sub={reflectiveStats?.repair_queue_sub || "low intensity"}
          className="border-r-0 sm:border-r lg:border-r-0"
        />
      </div>
      {reflectiveErr ? (
        <div className="border-b border-[#f09595] bg-[#fcebeb] px-4 py-2 text-[12px] text-[#a32d2d] sm:px-6 lg:px-7">
          {reflectiveErr}
        </div>
      ) : null}

      <div className="relative z-20 border-b border-border bg-bg px-4 sm:px-6 lg:px-7">
        <nav className="flex flex-wrap gap-1 pt-1" aria-label="Reflective sections">
          {tabs.map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={clsx(
                "-mb-px border-b-2 px-3 py-3 text-[13px] transition-colors",
                tab === id
                  ? "font-medium text-ink"
                  : "border-transparent text-muted hover:text-ink",
              )}
              style={tab === id ? { borderColor: COL } : undefined}
            >
              {label}
            </button>
          ))}
        </nav>
      </div>

      <div className="flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-7">
        {tab === "reactions" ? (
          <div className="w-full min-w-0">
            <div className="flex w-full flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <input
                type="search"
                placeholder="Filter reactions..."
                value={reactionFilter}
                onChange={(e) => setReactionFilter(e.target.value)}
                className="h-[38px] min-h-[38px] w-full min-w-0 flex-1 rounded-lg border border-border2 bg-bg px-3 text-[13px] text-ink outline-none placeholder:text-subtle focus:border-[#d3d1c7]"
              />
              <div className="inline-flex shrink-0 rounded-lg border border-border2 bg-bg p-0.5">
                {(["all", "explicit", "inferred"] as const).map((f) => (
                  <button
                    key={f}
                    type="button"
                    onClick={() => setEpistemicFilter(f)}
                    className={clsx(
                      "rounded-md px-3 py-1.5 text-[12px] font-medium capitalize",
                      epistemicFilter === f ? "bg-bg2 text-ink" : "text-muted hover:text-ink",
                    )}
                  >
                    {f}
                  </button>
                ))}
              </div>
            </div>

            <div className="mt-5 w-full min-w-0 overflow-hidden rounded-xl border border-border bg-bg">
              <div className="w-full overflow-x-auto">
                <div className="w-full min-w-0">
                  <div className="grid w-full grid-cols-[minmax(0,2fr)_88px_100px_minmax(140px,1fr)_72px] gap-3 border-b border-border bg-bg2 px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">
                    <div>Reaction state</div>
                    <div>Episodes</div>
                    <div>Type</div>
                    <div>Intensity / confidence</div>
                    <div className="text-right">Age</div>
                  </div>
                  {filteredReactions.length === 0 ? (
                    <div className="px-4 py-8 text-center text-[13px] text-muted">
                      {reflectiveLoading
                        ? "Loading reactions…"
                        : reflectiveReactions.length === 0
                          ? "No reactions yet. Ingest a transcript to add some."
                          : "No reactions match this filter."}
                    </div>
                  ) : (
                    filteredReactions.map((row) => (
                      <div key={row.id} className="border-b border-border px-4 py-3 text-[13px] last:border-0">
                        <div className="grid w-full grid-cols-[minmax(0,2fr)_88px_100px_minmax(140px,1fr)_72px] items-center gap-3">
                        <div className="flex min-w-0 items-center gap-2 font-medium text-ink">
                          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: COL }} aria-hidden />
                          <span className="truncate lowercase">{row.reaction_state}</span>
                        </div>
                        <div className="tabular-nums text-[12px] text-muted">1</div>
                        <div className="min-w-0">
                          <EpistemicPill kind={row.epistemic === "explicit" ? "explicit" : "inferred"} />
                        </div>
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="relative h-2 w-[72px] shrink-0 overflow-hidden rounded-full bg-border" aria-hidden>
                            <span
                              className="absolute left-0 top-0 h-2 rounded-full"
                              style={{ width: `${Math.round(row.intensity * 100)}%`, backgroundColor: COL }}
                            />
                          </span>
                          <span className="w-[42px] shrink-0 tabular-nums text-[12px] text-muted">{row.intensity.toFixed(2)}</span>
                          <span className="rounded bg-bg2 px-1.5 py-0.5 text-[10px] text-subtle">
                            conf {(row.confidence ?? row.intensity).toFixed(2)}
                          </span>
                        </div>
                        <div className="text-right text-[12px] text-muted">{formatReactionAge(row.created_at)}</div>
                        </div>
                        {(row.reaction_summary || row.content_preview || row.topic_tags?.length || row.observed_cues?.length) ? (
                          <div className="mt-2 space-y-1.5">
                            {row.reaction_summary ? (
                              <div className="rounded-lg border border-border bg-bg2/50 px-2.5 py-2 text-[11px] text-ink">
                                {row.reaction_summary}
                              </div>
                            ) : null}
                            {row.content_preview ? (
                              <div className="text-[11px] text-subtle">
                                Context snippet: &quot;{row.content_preview}&quot;
                              </div>
                            ) : null}
                            {row.topic_tags?.length ? (
                              <div className="flex flex-wrap gap-1.5">
                                {row.topic_tags.slice(0, 4).map((t) => (
                                  <span key={t} className="rounded bg-[#fbeaf0] px-1.5 py-0.5 text-[10px]" style={{ color: COL }}>
                                    {t}
                                  </span>
                                ))}
                              </div>
                            ) : null}
                            {row.observed_cues?.length ? (
                              <div className="text-[11px] text-subtle">
                                Why detected: {row.observed_cues.slice(0, 3).join(", ")}
                              </div>
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
            <p className="mt-3 text-[11px] text-subtle">
              Reactions and KPIs load from the API. Patterns, tensions, and the action log refresh together after ingest.
            </p>
          </div>
        ) : null}

        {tab === "patterns" ? (
          <div className="w-full min-w-0">
            {reflectivePatterns.length === 0 ? (
              <div className="rounded-xl border border-border bg-bg px-5 py-8 text-center text-[13px] text-muted">
                {reflectiveLoading
                  ? "Loading patterns…"
                  : "No cross-episode patterns yet. Ingest at least three rows with the same user_id and reaction_state."}
              </div>
            ) : (
              <div className="space-y-3">
                {reflectivePatterns.map((row) => (
                  <div
                    key={row.id}
                    className="rounded-xl border border-border bg-bg px-4 py-3 sm:px-5 sm:py-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-[13px] font-medium text-ink">{row.title}</div>
                        <div className="mt-0.5 text-[11px] text-muted">
                          user_id:{" "}
                          <span className="font-mono text-[11px] text-ink">
                            {row.user_id.trim() ? row.user_id : "(none)"}
                          </span>
                          {" · "}
                          {row.episode_count} episodes · conf {row.confidence.toFixed(2)}
                        </div>
                      </div>
                      <span
                        className="shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium capitalize"
                        style={{ backgroundColor: "#fbeaf0", color: COL }}
                      >
                        {row.reaction_state}
                      </span>
                    </div>
                    <p className="mt-2 text-[12px] leading-snug text-muted">{row.summary}</p>
                    {row.top_tags?.length ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {row.top_tags.map((t) => (
                          <span key={t} className="rounded bg-[#fbeaf0] px-1.5 py-0.5 text-[10px]" style={{ color: COL }}>
                            {t}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {row.evidence?.length ? (
                      <div className="mt-2 rounded-lg border border-border bg-bg2/50 px-2.5 py-2 text-[11px] text-subtle">
                        Evidence: {row.evidence[0]}
                      </div>
                    ) : null}
                    {row.recommended_action ? (
                      <p className="mt-2 text-[11px] text-muted">Recommendation: {row.recommended_action}</p>
                    ) : null}
                  </div>
                ))}
              </div>
            )}
            <p className="mt-3 text-[11px] text-subtle">
              A pattern is the same reaction_state repeated at least three times for one user scope (including empty scope as a
              single anonymous bucket).
            </p>
          </div>
        ) : null}

        {tab === "tensions" ? (
          <div className="w-full min-w-0">
            {reflectiveTensions.length === 0 ? (
              <div className="rounded-xl border border-border bg-bg px-5 py-8 text-center text-[13px] text-muted">
                {reflectiveLoading
                  ? "Loading tensions…"
                  : "No tensions yet. Need both stressful-type states (e.g. anxiety) and uplifting-type states (e.g. clarity) at least twice each for the same user_id."}
              </div>
            ) : (
              <div className="space-y-3">
                {reflectiveTensions.map((row) => (
                  <div
                    key={row.id}
                    className="rounded-xl border border-border bg-bg px-4 py-3 sm:px-5 sm:py-4"
                  >
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div>
                        <div className="text-[13px] font-medium text-ink">{row.title}</div>
                        <div className="mt-0.5 text-[11px] text-muted">
                          user_id:{" "}
                          <span className="font-mono text-[11px] text-ink">
                            {row.user_id.trim() ? row.user_id : "(none)"}
                          </span>
                        </div>
                      </div>
                      <span
                        className={`shrink-0 rounded-md px-2 py-0.5 text-[11px] font-medium ${
                          row.status === "monitoring"
                            ? "bg-[#faeeda] text-[#854f0b]"
                            : "bg-bg2 text-muted"
                        }`}
                      >
                        {row.status}
                      </span>
                    </div>
                    <p className="mt-2 text-[12px] leading-snug text-muted">{row.summary}</p>
                    {typeof row.confidence === "number" ? (
                      <div className="mt-2 text-[11px] text-subtle">Confidence: {row.confidence.toFixed(2)}</div>
                    ) : null}
                    {row.top_tags?.length ? (
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {row.top_tags.map((t) => (
                          <span key={t} className="rounded bg-[#fbeaf0] px-1.5 py-0.5 text-[10px]" style={{ color: COL }}>
                            {t}
                          </span>
                        ))}
                      </div>
                    ) : null}
                    {row.evidence?.length ? (
                      <div className="mt-2 rounded-lg border border-border bg-bg2/50 px-2.5 py-2 text-[11px] text-subtle">
                        Evidence: {row.evidence[0]}
                      </div>
                    ) : null}
                    {row.recommended_action ? (
                      <p className="mt-2 text-[11px] text-muted">Recommendation: {row.recommended_action}</p>
                    ) : null}
                    <div className="mt-2 flex flex-wrap gap-3 text-[11px] text-subtle">
                      <span>
                        Stressful-type rows:{" "}
                        <span className="font-medium text-ink">{row.negative_count}</span>
                      </span>
                      <span>
                        Uplifting-type rows:{" "}
                        <span className="font-medium text-ink">{row.positive_count}</span>
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
            <p className="mt-3 text-[11px] text-subtle">
              Tensions are a lightweight heuristic, not clinical labels — they highlight mixed signal density per user scope.
            </p>
          </div>
        ) : null}

        {tab === "action_log" ? (
          <div className="w-full min-w-0 overflow-hidden rounded-xl border border-border bg-bg">
            <div className="w-full overflow-x-auto">
              <div className="min-w-[640px]">
                <div className="grid grid-cols-[100px_minmax(0,1fr)_120px] gap-3 border-b border-border bg-bg2 px-4 py-2.5 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">
                  <div>When</div>
                  <div>Action</div>
                  <div>Actor</div>
                </div>
                {reflectiveActionLog.length === 0 ? (
                  <div className="px-4 py-8 text-center text-[13px] text-muted">
                    {reflectiveLoading ? "Loading action log…" : "No entries yet. Each ingest appends a row after reactions are saved."}
                  </div>
                ) : (
                  reflectiveActionLog.map((e) => (
                    <div
                      key={e.id}
                      className="grid grid-cols-[100px_minmax(0,1fr)_120px] gap-3 border-b border-border px-4 py-3 text-[12px] last:border-0"
                    >
                      <div className="text-muted">{formatReactionAge(e.created_at)}</div>
                      <div className="min-w-0">
                        <div className="font-medium text-ink">{e.action}</div>
                        {e.rationale ? (
                          <div className="mt-1 line-clamp-2 text-[11px] text-muted">{e.rationale}</div>
                        ) : null}
                        {Object.keys(e.payload).length > 0 ? (
                          <pre className="mt-2 max-h-24 overflow-auto rounded-md bg-bg2 p-2 font-mono text-[10px] text-muted">
                            {JSON.stringify(e.payload)}
                          </pre>
                        ) : null}
                      </div>
                      <div className="text-muted">{e.actor}</div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        ) : null}

        {tab === "settings" ? (
          <div className="grid w-full min-w-0 gap-4 md:grid-cols-2">
            <div className="rounded-xl border border-border bg-bg px-5 py-4">
              <h2 className="mb-4 text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">Basic</h2>
              <dl className="space-y-0">
                {(
                  [
                    ["Name", inst.name],
                    ["Type", "Reflective"],
                    ["Created", createdLabel],
                    ["Instance ID", displayId],
                  ] as const
                ).map(([k, v]) => (
                  <div
                    key={k}
                    className="flex items-center justify-between gap-4 border-b border-border py-2.5 text-[13px] last:border-0"
                  >
                    <dt className="text-muted">{k}</dt>
                    <dd className="text-right font-medium text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="rounded-xl border border-border bg-bg px-5 py-4">
              <h2 className="mb-1 text-[10px] font-semibold uppercase tracking-[0.1em] text-subtle">Danger zone</h2>
              <p className="mb-4 text-[12px] leading-snug text-muted">
                Pausing stops all operations. Deleting is permanent.
              </p>
              <div className="flex flex-wrap gap-2">
                {canManage ? <button
                  type="button"
                  disabled={settingsBusy || !token}
                  onClick={() => void onPauseToggle()}
                  className="rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px] font-medium text-ink hover:bg-bg2 disabled:opacity-50"
                >
                  {inst.status === "active" ? "Pause instance" : "Resume instance"}
                </button> : null}
                {canManage ? <button
                  type="button"
                  onClick={() => void onDeleteInstance()}
                  className="rounded-lg border border-error-border bg-bg px-3 py-2 text-[12px] font-medium text-error hover:bg-error-bg"
                >
                  Delete instance
                </button> : null}
              </div>
            </div>
          </div>
        ) : null}
      </div>

      {ingestOpen ? (
        <div
          className="fixed inset-0 z-[100] flex items-end justify-center bg-ink/20 p-4 sm:items-center"
          role="dialog"
          aria-modal
          aria-labelledby="rf-ingest-title"
          onClick={() => setIngestOpen(false)}
        >
          <div
            className="w-full max-w-lg rounded-xl border border-border bg-bg p-5 shadow-lg"
            onClick={(e) => e.stopPropagation()}
          >
            <h2 id="rf-ingest-title" className="text-[15px] font-medium text-ink">
              Ingest episode
            </h2>
            <p className="mt-1 text-[12px] text-muted">
              Saves a tracked reaction row (state, intensity, epistemic) for this reflective instance from the pasted text snapshot.
            </p>
            <form onSubmit={(e) => void onIngestSubmit(e)} className="mt-4 space-y-3">
              <div>
                <label className="mb-1 block text-[12px] text-muted" htmlFor="rf-ingest-text">
                  Transcript / content
                </label>
                <textarea
                  id="rf-ingest-text"
                  required
                  rows={4}
                  value={ingestText}
                  onChange={(e) => setIngestText(e.target.value)}
                  className="w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[13px] text-ink outline-none focus:border-[#d3d1c7]"
                />
              </div>
              <div>
                <label className="mb-1 block text-[12px] text-muted" htmlFor="rf-ingest-user">
                  user_id <span className="text-subtle">(optional)</span>
                </label>
                <input
                  id="rf-ingest-user"
                  value={ingestUser}
                  onChange={(e) => setIngestUser(e.target.value)}
                  className="h-[36px] w-full rounded-lg border border-border2 bg-bg px-3 font-mono text-[12px] outline-none focus:border-[#d3d1c7]"
                />
              </div>
              {consentRequired ? (
                <label className="flex items-start gap-2 text-[12px] text-muted">
                  <input
                    type="checkbox"
                    checked={ingestConsent}
                    onChange={(e) => setIngestConsent(e.target.checked)}
                    className="mt-0.5"
                  />
                  <span>
                    User consent for reflective processing (<code className="font-mono text-[11px]">consent</code> equivalent for this form)
                  </span>
                </label>
              ) : null}
              {organizationWorkspace ? <p className="rounded-lg border border-[#e8c9a0] bg-[#faeeda] px-3 py-2 text-[12px] text-[#633806]">Organization billing is unavailable; Reflective ingestion is disabled and will not charge personal tokens.</p> : null}
              {ingestErr ? <p className="text-[12px] text-error">{ingestErr}</p> : null}
              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIngestOpen(false)}
                  className="rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px] font-medium text-ink hover:bg-bg2"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={organizationWorkspace || ingestBusy || !token}
                  className="rounded-lg bg-ink px-3 py-2 text-[12px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                >
                  {ingestBusy ? "Sending…" : "Send ingest"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
