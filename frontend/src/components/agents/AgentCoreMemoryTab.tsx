"use client";

import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";

import {
  agentCoreMemoryAudit,
  agentCoreMemoryDetail,
  agentCoreMemoryUsers,
  patchAgentCoreMemorySection,
  rollbackAgentCoreMemory,
  type AgentCoreMemoryAuditRowDTO,
  type AgentCoreMemoryDetailDTO,
  type AgentCoreMemoryUserDTO,
  type AgentCoreMemoryUsersStatsDTO,
} from "@/lib/api";

type Props = {
  token: string;
  agentId: string;
  canManage: boolean;
};

type ViewMode = "sections" | "xml" | "raw";

const SECTION_META: Record<string, { icon: string; bg: string }> = {
  user_profile: { icon: "👤", bg: "#e6f1fb" },
  preferences: { icon: "⚙️", bg: "#eeedfe" },
  important_facts: { icon: "📌", bg: "#eaf3de" },
  current_context: { icon: "🎯", bg: "#faeeda" },
};

function fmtDateTime(iso?: string): string {
  if (!iso) return "—";
  try {
    return new Date(iso).toLocaleString("en-GB", {
      day: "2-digit",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function actionClass(action: string): string {
  const a = action.toLowerCase();
  if (a.includes("replace")) return "text-[#854f0b]";
  if (a.includes("rollback")) return "text-[#a32d2d]";
  if (a.includes("read")) return "text-subtle";
  return "text-[#185fa5]";
}

function actionDotClass(action: string): string {
  const a = action.toLowerCase();
  if (a.includes("replace")) return "border-[#854f0b] bg-[#faeeda]";
  if (a.includes("rollback")) return "border-[#a32d2d] bg-[#fcebeb]";
  if (a.includes("read")) return "border-border2 bg-bg2";
  return "border-[#185fa5] bg-[#e6f1fb]";
}

function tokenClass(usedPct: number): string {
  if (usedPct >= 85) return "bg-[#a32d2d]";
  if (usedPct >= 45) return "bg-[#ba7517]";
  return "bg-ink";
}

function buildCoreXml(detail: AgentCoreMemoryDetailDTO): string {
  const lines: string[] = ["<core_memory>"];
  for (const key of detail.section_order) {
    const value = detail.sections[key] ?? "";
    lines.push(`  <${key}>${value}</${key}>`);
  }
  lines.push("</core_memory>");
  return lines.join("\n");
}

function parseSnapshotLabel(key: string): string {
  const raw = key.replace("__core__:", "");
  if (raw.length !== 16 || !raw.endsWith("Z")) return key;
  const y = raw.slice(0, 4);
  const m = raw.slice(4, 6);
  const d = raw.slice(6, 8);
  const hh = raw.slice(9, 11);
  const mm = raw.slice(11, 13);
  return `${d}.${m}.${y} ${hh}:${mm}Z`;
}

export function AgentCoreMemoryTab({ token, agentId, canManage }: Props) {
  const [users, setUsers] = useState<AgentCoreMemoryUserDTO[]>([]);
  const [stats, setStats] = useState<AgentCoreMemoryUsersStatsDTO>({
    users_with_core: 0,
    self_edit_ops_7d: 0,
    avg_core_size: 0,
    snapshots_stored: 0,
    self_editing_on: false,
  });
  const [userFilter, setUserFilter] = useState("");
  const [selectedUser, setSelectedUser] = useState("");
  const [detail, setDetail] = useState<AgentCoreMemoryDetailDTO | null>(null);
  const [audit, setAudit] = useState<AgentCoreMemoryAuditRowDTO[]>([]);
  const [auditFilter, setAuditFilter] = useState("");
  const [viewMode, setViewMode] = useState<ViewMode>("sections");
  const [editingSection, setEditingSection] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [showRollback, setShowRollback] = useState(false);
  const [rollbackKey, setRollbackKey] = useState("");

  async function loadUsers(filterText?: string) {
    const res = await agentCoreMemoryUsers(token, agentId, filterText);
    setUsers(res.users);
    setStats(res.stats);
    if (!selectedUser && res.users.length > 0) {
      setSelectedUser(res.users[0].scope_user_id);
    }
    if (selectedUser && !res.users.some((u) => u.scope_user_id === selectedUser)) {
      setSelectedUser(res.users[0]?.scope_user_id ?? "");
    }
  }

  async function loadDetailAndAudit(userId: string, actionFilter = auditFilter) {
    if (!userId) return;
    const [d, a] = await Promise.all([
      agentCoreMemoryDetail(token, agentId, userId),
      agentCoreMemoryAudit(token, agentId, {
        user_id: userId,
        action: actionFilter || undefined,
        limit: 120,
      }),
    ]);
    setDetail(d);
    setAudit(a);
    if (!rollbackKey && d.snapshots.length > 0) {
      setRollbackKey(d.snapshots[0].key);
    }
  }

  useEffect(() => {
    let alive = true;
    setErr(null);
    loadUsers()
      .catch((e) => {
        if (!alive) return;
        setErr(e instanceof Error ? e.message : "Could not load core memory users");
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [agentId, token]);

  useEffect(() => {
    if (!selectedUser) return;
    let alive = true;
    setErr(null);
    loadDetailAndAudit(selectedUser)
      .catch((e) => {
        if (!alive) return;
        setErr(e instanceof Error ? e.message : "Could not load core memory");
      });
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedUser, token, agentId]);

  const selectedSummary = useMemo(() => users.find((u) => u.scope_user_id === selectedUser) ?? null, [users, selectedUser]);

  const tokenPct = detail ? Math.min(100, Math.round((detail.token_count / Math.max(1, detail.max_tokens)) * 100)) : 0;

  const xmlPreview = useMemo(() => (detail ? buildCoreXml(detail) : ""), [detail]);
  const rawPreview = useMemo(() => {
    if (!detail) return "";
    const payload = {
      session_id: "__persistent__",
      key: "__core__",
      user_id: detail.scope_user_id,
      agent_id: detail.agent_id,
      token_count: detail.token_count,
      max_tokens: detail.max_tokens,
      updated_at: detail.updated_at ?? null,
      value: detail.sections,
    };
    return JSON.stringify(payload, null, 2);
  }, [detail]);

  async function saveSection(section: string) {
    if (!selectedUser) return;
    setBusy(true);
    setErr(null);
    try {
      await patchAgentCoreMemorySection(token, agentId, {
        user_id: selectedUser,
        section,
        content: editDraft,
        reason: "Manual operator edit from Core memory tab",
      });
      setEditingSection(null);
      setEditDraft("");
      await Promise.all([loadUsers(userFilter), loadDetailAndAudit(selectedUser)]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not save section");
    } finally {
      setBusy(false);
    }
  }

  async function doRollback() {
    if (!selectedUser || !rollbackKey) return;
    setBusy(true);
    setErr(null);
    try {
      await rollbackAgentCoreMemory(token, agentId, {
        user_id: selectedUser,
        snapshot_key: rollbackKey,
        reason: "Manual rollback from Core memory tab",
      });
      setShowRollback(false);
      await Promise.all([loadUsers(userFilter), loadDetailAndAudit(selectedUser)]);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not rollback core memory");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-0">
      {err ? (
        <div className="mx-7 mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-2 text-[12px] text-error">{err}</div>
      ) : null}

      <div className="grid grid-cols-2 border-b border-border bg-bg md:grid-cols-4">
        <div className="border-r border-border px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.05em] text-subtle">Users with core</div>
          <div className="text-[24px] font-medium leading-tight">{stats.users_with_core}</div>
        </div>
        <div className="border-r border-border px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.05em] text-subtle">Self-edit ops (7d)</div>
          <div className="text-[24px] font-medium leading-tight">{stats.self_edit_ops_7d}</div>
        </div>
        <div className="border-r border-border px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.05em] text-subtle">Avg core size</div>
          <div className="text-[24px] font-medium leading-tight">{stats.avg_core_size}</div>
          <div className="text-[11px] text-subtle">of 4K token limit</div>
        </div>
        <div className="px-4 py-3">
          <div className="text-[10px] uppercase tracking-[0.05em] text-subtle">Snapshots stored</div>
          <div className="text-[24px] font-medium leading-tight">{stats.snapshots_stored}</div>
          <div className="text-[11px] text-subtle">persistent keys</div>
        </div>
      </div>

      <div className="flex min-h-[620px]">
        <aside className="w-[260px] shrink-0 border-r border-border bg-bg">
          <div className="border-b border-border p-3">
            <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-subtle">Users · {users.length}</div>
            <input
              value={userFilter}
              onChange={(e) => {
                const next = e.target.value;
                setUserFilter(next);
                void loadUsers(next).catch(() => undefined);
              }}
              placeholder="Filter by user_id…"
              className="h-[30px] w-full rounded-[8px] border border-border2 bg-bg2 px-2.5 text-[12px] outline-none focus:border-[#888]"
            />
          </div>
          <div className="max-h-[calc(100vh-330px)] overflow-y-auto p-1.5">
            {users.map((u) => (
              <button
                key={u.scope_user_id}
                type="button"
                onClick={() => setSelectedUser(u.scope_user_id)}
                className={clsx(
                  "mb-1 block w-full rounded-[8px] border px-2.5 py-2 text-left",
                  selectedUser === u.scope_user_id ? "border-border bg-bg2" : "border-transparent hover:bg-bg2",
                )}
              >
                <div className="mb-1 flex items-center justify-between gap-2">
                  <span className="truncate font-mono text-[12px] font-medium">{u.scope_user_id}</span>
                  <span
                    className={clsx(
                      "rounded-full px-1.5 py-[1px] text-[9px] font-medium",
                      u.status === "stale" ? "bg-[#faeeda] text-[#854f0b]" : "bg-[#eaf3de] text-[#3b6d11]",
                    )}
                  >
                    {u.status}
                  </span>
                </div>
                <div className="truncate text-[11px] text-subtle">{u.preview || "—"}</div>
                <div className="mt-1 flex items-center justify-between text-[10px] text-subtle">
                  <span>{u.ops_total} ops</span>
                  <span>{u.token_count} tok</span>
                </div>
              </button>
            ))}
            {users.length === 0 ? <p className="p-3 text-[12px] text-subtle">No core users yet.</p> : null}
          </div>
        </aside>

        <section className="min-w-0 flex-1 border-r border-border bg-bg">
          <div className="flex items-center gap-2 border-b border-border px-4 py-3">
            <span className="font-mono text-[13px] font-medium">{selectedUser || "—"}</span>
            <span className="text-border2">·</span>
            <span className="text-[11px] text-subtle">
              last updated {fmtDateTime(detail?.updated_at)} · {detail?.user_ops_total ?? 0} core ops
            </span>
            <div className="ml-auto flex items-center gap-2">
              {canManage ? <button
                type="button"
                disabled={!detail || detail.snapshots.length === 0 || busy}
                onClick={() => setShowRollback(true)}
                className="rounded-[5px] border border-[#f09595] bg-[#fcebeb] px-2.5 py-1 text-[11px] text-[#a32d2d] hover:bg-[#fee2e2] disabled:opacity-50"
              >
                Rollback
              </button> : null}
              <button
                type="button"
                disabled={!xmlPreview}
                onClick={() => void navigator.clipboard.writeText(xmlPreview)}
                className="rounded-[5px] border border-ink bg-ink px-2.5 py-1 text-[11px] text-white hover:opacity-90 disabled:opacity-50"
              >
                Copy XML
              </button>
            </div>
          </div>

          <div className="flex border-b border-border px-4">
            {(["sections", "xml", "raw"] as ViewMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setViewMode(mode)}
                className={clsx(
                  "border-b-2 px-3 py-2 text-[12px]",
                  viewMode === mode ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink",
                )}
              >
                {mode === "sections" ? "Sections" : mode === "xml" ? "XML / System prompt" : "Raw JSON"}
              </button>
            ))}
          </div>

          <div className="max-h-[calc(100vh-390px)] overflow-y-auto p-4">
            {viewMode === "sections" && detail ? (
              <div className="space-y-3">
                <div className="rounded-[12px] border border-border bg-bg px-4 py-3">
                  <div className="mb-2 flex items-center justify-between text-[12px]">
                    <span className="font-medium">Token usage</span>
                    <span className="font-mono text-subtle">
                      {detail.token_count} / {detail.max_tokens}
                    </span>
                  </div>
                  <div className="h-2 overflow-hidden rounded bg-bg3">
                    <div className={clsx("h-full rounded", tokenClass(tokenPct))} style={{ width: `${tokenPct}%` }} />
                  </div>
                  <div className="mt-1.5 flex justify-between font-mono text-[10px] text-subtle">
                    <span>{tokenPct}% used</span>
                    <span>{Math.max(0, detail.max_tokens - detail.token_count)} tokens remaining</span>
                  </div>
                </div>

                {detail.section_order.map((section) => {
                  const value = detail.sections[section] ?? "";
                  const isEditing = editingSection === section;
                  const sectionMeta = SECTION_META[section] ?? { icon: "🧠", bg: "#f3f2ef" };
                  return (
                    <div key={section} className="overflow-hidden rounded-[12px] border border-border bg-bg">
                      <div className="flex items-center gap-2 border-b border-border bg-bg2 px-3 py-2.5">
                        <span className="inline-flex h-6 w-6 items-center justify-center rounded-[5px]" style={{ background: sectionMeta.bg }}>
                          {sectionMeta.icon}
                        </span>
                        <span className="flex-1 font-mono text-[12px] font-medium">{section}</span>
                        <span className="rounded bg-bg3 px-1.5 py-0.5 font-mono text-[10px] text-subtle">
                          {detail.section_tokens[section] ?? 0} tok
                        </span>
                        <span
                          className={clsx(
                            "rounded-full px-1.5 py-[1px] text-[9px] font-medium",
                            value.trim() ? "bg-[#eaf3de] text-[#3b6d11]" : "bg-[#faeeda] text-[#854f0b]",
                          )}
                        >
                          {value.trim() ? "has data" : "empty"}
                        </span>
                        {canManage ? <button
                          type="button"
                          onClick={() => {
                            setEditingSection(section);
                            setEditDraft(value);
                          }}
                          className="rounded px-2 py-[2px] text-[11px] text-subtle hover:bg-bg3 hover:text-ink"
                        >
                          Edit
                        </button> : null}
                      </div>
                      <div className="px-3 py-3">
                        {!isEditing ? (
                          value.trim() ? (
                            <pre className="whitespace-pre-wrap font-mono text-[12px] leading-6 text-ink">{value}</pre>
                          ) : (
                            <div className="text-[12px] italic text-subtle">
                              No current value. Agent will populate this section during next session.
                            </div>
                          )
                        ) : canManage ? (
                          <div>
                            <textarea
                              value={editDraft}
                              onChange={(e) => setEditDraft(e.target.value)}
                              className="min-h-[110px] w-full resize-y rounded-[8px] border border-border2 px-2.5 py-2 font-mono text-[12px] outline-none focus:border-[#888]"
                            />
                            <div className="mt-2 flex items-center justify-between">
                              <span className="text-[11px] text-subtle">Manual edits are logged as actor: operator</span>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  onClick={() => {
                                    setEditingSection(null);
                                    setEditDraft("");
                                  }}
                                  className="rounded-[5px] border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={busy}
                                  onClick={() => void saveSection(section)}
                                  className="rounded-[5px] border border-ink bg-ink px-2.5 py-1 text-[11px] text-white hover:opacity-90 disabled:opacity-50"
                                >
                                  Save
                                </button>
                              </div>
                            </div>
                          </div>
                        ) : value.trim() ? (
                          <pre className="whitespace-pre-wrap font-mono text-[12px] leading-6 text-ink">{value}</pre>
                        ) : (
                          <div className="text-[12px] italic text-subtle">No current value. Agent will populate this section during next session.</div>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            ) : null}

            {viewMode === "xml" ? (
              <div>
                <div className="mb-2 text-[11px] text-subtle">
                  This block can be injected into the system prompt for selected user scope.
                </div>
                <pre className="overflow-auto whitespace-pre-wrap rounded-[8px] border border-border bg-bg3 p-3 font-mono text-[11px] leading-6 text-ink">
                  {xmlPreview || "<core_memory></core_memory>"}
                </pre>
              </div>
            ) : null}

            {viewMode === "raw" ? (
              <pre className="overflow-auto whitespace-pre-wrap rounded-[8px] border border-border bg-bg3 p-3 font-mono text-[11px] leading-6 text-ink">
                {rawPreview || "{}"}
              </pre>
            ) : null}
          </div>
        </section>

        <aside className="w-[300px] shrink-0 bg-bg">
          <div className="flex items-center justify-between border-b border-border px-3.5 py-3">
            <div className="text-[10px] font-semibold uppercase tracking-[0.06em] text-subtle">Audit timeline</div>
            <select
              value={auditFilter}
              onChange={(e) => {
                const next = e.target.value;
                setAuditFilter(next);
                if (selectedUser) void loadDetailAndAudit(selectedUser, next).catch(() => undefined);
              }}
              className="rounded-[5px] border border-border2 bg-bg px-1.5 py-1 text-[11px]"
            >
              <option value="">All ops</option>
              <option value="core_memory_update">core_memory_update</option>
              <option value="core_memory_rollback">core_memory_rollback</option>
            </select>
          </div>
          <div className="max-h-[calc(100vh-330px)] overflow-y-auto p-2.5">
            {detail?.snapshots?.[0] ? (
              <div className="mb-2 rounded-[8px] border border-border bg-bg2 px-3 py-2 text-[11px]">
                <div className="font-medium text-ink">Latest snapshot</div>
                <div className="mt-1 font-mono text-subtle">{parseSnapshotLabel(detail.snapshots[0].key)}</div>
              </div>
            ) : null}
            {audit.map((row) => (
              <div key={row.id} className="mb-2 flex gap-2 rounded-[8px] border border-transparent px-2 py-1.5 hover:border-border hover:bg-bg2">
                <div className="flex shrink-0 flex-col items-center">
                  <span className={clsx("mt-0.5 h-2.5 w-2.5 rounded-full border-[1.5px]", actionDotClass(row.action))} />
                  <span className="mt-1 h-full w-px bg-border" />
                </div>
                <div className="min-w-0 flex-1 pb-1.5">
                  <div className={clsx("text-[11px] font-medium", actionClass(row.action))}>{row.action}</div>
                  <div className="mb-1 font-mono text-[10px] text-subtle">{row.section || row.target_kind || "—"}</div>
                  {row.rationale ? <div className="mb-1 text-[11px] leading-5 text-ink">{row.rationale}</div> : null}
                  <div className="font-mono text-[10px] text-subtle">{fmtDateTime(row.created_at)}</div>
                  {row.before || row.after ? (
                    <div className="mt-1 rounded bg-bg3 px-2 py-1 font-mono text-[10px]">
                      {row.before ? <div className="text-[#a32d2d] line-through">{row.before}</div> : null}
                      {row.after ? <div className="text-[#3b6d11]">{row.after}</div> : null}
                    </div>
                  ) : null}
                </div>
              </div>
            ))}
            {audit.length === 0 ? <p className="p-2 text-[12px] text-subtle">No core-memory operations yet.</p> : null}
          </div>
        </aside>
      </div>

      {showRollback && canManage ? (
        <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/25 p-4">
          <div className="w-full max-w-[420px] rounded-[12px] border border-border bg-bg p-5">
            <div className="mb-1 text-[14px] font-medium">Rollback core memory</div>
            <p className="mb-3 text-[12px] leading-5 text-subtle">
              Restore selected user core memory from snapshot. Current state will be preserved as a new snapshot before rollback.
            </p>
            <select
              value={rollbackKey}
              onChange={(e) => setRollbackKey(e.target.value)}
              className="mb-4 h-[34px] w-full rounded-[8px] border border-border2 bg-bg2 px-2.5 font-mono text-[12px]"
            >
              {detail?.snapshots.map((s) => (
                <option key={s.key} value={s.key}>
                  {parseSnapshotLabel(s.key)}
                </option>
              ))}
            </select>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowRollback(false)}
                className="rounded-[5px] border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || !rollbackKey}
                onClick={() => void doRollback()}
                className="rounded-[5px] border border-[#f09595] bg-[#fcebeb] px-2.5 py-1 text-[11px] text-[#a32d2d] hover:bg-[#fee2e2] disabled:opacity-50"
              >
                Confirm rollback
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}

