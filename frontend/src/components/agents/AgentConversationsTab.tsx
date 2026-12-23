"use client";

import { useCallback, useEffect, useMemo, useState } from "react";
import clsx from "clsx";
import { Flag, MessageSquare } from "lucide-react";

import { MEMORY_INSTANCE_PILL_SPECS } from "@/components/instances/MemoryTypePillsRow";
import {
  getAgentConversation,
  listAgentConversations,
  patchAgentConversation,
  type AgentConversationMessageDTO,
  type AgentConversationSessionDTO,
} from "@/lib/api";

type TabNav = "playground" | "chat" | "context" | "snapshots" | "core-memory";

type Props = {
  token: string;
  agentId: string;
  selfEditingEnabled: boolean;
  canManage: boolean;
  onNavigateTab: (t: TabNav, opts?: { user_id?: string; session_id?: string }) => void;
};

type ChannelFilter = "" | "api" | "sdk";

function formatRelative(iso: string): string {
  const t = new Date(iso).getTime();
  if (Number.isNaN(t)) return "recently";
  const min = Math.max(1, Math.floor((Date.now() - t) / 60000));
  if (min < 60) return `${min} min ago`;
  const h = Math.floor(min / 60);
  if (h < 24) return `${h}h ago`;
  const days = Math.floor(h / 24);
  if (days === 1) return "Yesterday";
  return `${days}d ago`;
}

function formatSessionStart(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString("en-US", {
      month: "short",
      day: "numeric",
      year: "numeric",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return "—";
  }
}

function formatMessageTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleTimeString("en-US", { hour: "2-digit", minute: "2-digit", second: "2-digit", hour12: false });
  } catch {
    return "";
  }
}

function channelStyle(ch: string): { bg: string; col: string } {
  switch (ch) {
    case "api":
      return { bg: "#e6f1fb", col: "#185fa5" };
    case "sdk":
      return { bg: "#eeedfe", col: "#534ab7" };
    case "dashboard_chat":
      return { bg: "#f3f2ef", col: "#5f5e5a" };
    case "mcp":
      return { bg: "#eaf3de", col: "#3b6d11" };
    default:
      return { bg: "#f3f2ef", col: "#888780" };
  }
}

function layerPill(mt: string): { col: string; bg: string } {
  const s = MEMORY_INSTANCE_PILL_SPECS.find((p) => p.id === mt.toLowerCase());
  if (s) return { col: s.col, bg: s.bg };
  return { col: "#888780", bg: "#f3f2ef" };
}

function parseSourceTags(meta: unknown): { memory_type: string; label: string }[] {
  if (!meta || typeof meta !== "object") return [];
  const o = meta as Record<string, unknown>;
  const raw = o.source_tags;
  if (!Array.isArray(raw)) return [];
  return raw
    .map((item) => {
      const r = item as Record<string, unknown>;
      const mt = String(r.memory_type ?? "");
      const label = String(r.label ?? mt);
      if (!mt) return null;
      return { memory_type: mt, label };
    })
    .filter((x): x is { memory_type: string; label: string } => x != null);
}

function layersUsedFromMessages(messages: AgentConversationMessageDTO[]): string[] {
  const set = new Set<string>();
  for (const m of messages) {
    if (m.role !== "assistant") continue;
    for (const t of parseSourceTags(m.meta)) {
      set.add(t.memory_type);
    }
  }
  return [...set].sort();
}

export function AgentConversationsTab({ token, agentId, selfEditingEnabled, canManage, onNavigateTab }: Props) {
  const [search, setSearch] = useState("");
  const [searchDebounced, setSearchDebounced] = useState("");
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>("");
  const [days] = useState(7);
  const [sessions, setSessions] = useState<AgentConversationSessionDTO[]>([]);
  const [totalCount, setTotalCount] = useState(0);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [detailSession, setDetailSession] = useState<AgentConversationSessionDTO | null>(null);
  const [messages, setMessages] = useState<AgentConversationMessageDTO[]>([]);
  const [listBusy, setListBusy] = useState(false);
  const [detailBusy, setDetailBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [flagBusy, setFlagBusy] = useState(false);

  useEffect(() => {
    const t = window.setTimeout(() => setSearchDebounced(search.trim()), 280);
    return () => window.clearTimeout(t);
  }, [search]);

  const loadList = useCallback(async () => {
    if (!token || !agentId) return;
    setListBusy(true);
    setErr(null);
    try {
      const res = await listAgentConversations(token, agentId, {
        q: searchDebounced || undefined,
        channel: channelFilter || undefined,
        days,
        limit: 100,
      });
      setSessions(res.sessions);
      setTotalCount(res.total_count);
      if (res.sessions.length === 0) {
        setSelectedId(null);
        setDetailSession(null);
        setMessages([]);
      } else if (!selectedId || !res.sessions.some((s) => s.id === selectedId)) {
        setSelectedId(res.sessions[0].id);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load conversations");
    } finally {
      setListBusy(false);
    }
  }, [token, agentId, searchDebounced, channelFilter, days, selectedId]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  const loadDetail = useCallback(
    async (sessionId: string) => {
      if (!token || !agentId) return;
      setDetailBusy(true);
      setErr(null);
      try {
        const res = await getAgentConversation(token, agentId, sessionId);
        setDetailSession(res.session);
        setMessages(res.messages);
      } catch (e) {
        setErr(e instanceof Error ? e.message : "Could not load transcript");
        setDetailSession(null);
        setMessages([]);
      } finally {
        setDetailBusy(false);
      }
    },
    [token, agentId],
  );

  useEffect(() => {
    if (!selectedId) return;
    void loadDetail(selectedId);
  }, [selectedId, loadDetail]);

  const selectedSummary = useMemo(
    () => sessions.find((s) => s.id === selectedId) ?? detailSession,
    [sessions, selectedId, detailSession],
  );

  const layersUsed = useMemo(() => layersUsedFromMessages(messages), [messages]);

  async function toggleFlag() {
    if (!canManage || !token || !agentId || !detailSession) return;
    setFlagBusy(true);
    try {
      const next = !detailSession.flagged_for_review;
      await patchAgentConversation(token, agentId, detailSession.id, { flagged_for_review: next });
      setDetailSession({ ...detailSession, flagged_for_review: next });
      setSessions((prev) => prev.map((s) => (s.id === detailSession.id ? { ...s, flagged_for_review: next } : s)));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update flag");
    } finally {
      setFlagBusy(false);
    }
  }

  function handleExport() {
    if (!detailSession) return;
    const blob = new Blob(
      [JSON.stringify({ session: detailSession, messages }, null, 2)],
      { type: "application/json" },
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `conversation-${detailSession.scope_user_id}-${detailSession.id.slice(0, 8)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const channelFilters: { id: ChannelFilter; label: string }[] = [
    { id: "", label: "All" },
    { id: "api", label: "api" },
    { id: "sdk", label: "sdk" },
  ];

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {err ? (
        <div className="border-b border-error-border bg-error-bg px-4 py-2 text-[12px] text-error">{err}</div>
      ) : null}

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-[280px] shrink-0 flex-col border-r border-border bg-bg">
          <div className="border-b border-border p-3">
            <input
              className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-3 text-[12px] outline-none focus:border-ink"
              placeholder="Search by user_id…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="mt-2 flex flex-wrap gap-1.5">
              <span className="rounded-md border border-ink bg-bg2 px-2 py-0.5 text-[10px] font-medium text-ink">
                Last {days}d
              </span>
              {channelFilters.map((f) => (
          <button
                  key={f.label}
                  type="button"
                  onClick={() => setChannelFilter(f.id)}
                  className={clsx(
                    "rounded-md border px-2 py-0.5 text-[10px] font-medium transition-colors",
                    channelFilter === f.id
                      ? "border-ink bg-bg2 text-ink"
                      : "border-border2 bg-bg text-muted hover:bg-bg2",
                  )}
                >
                  {f.label}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto p-2">
            {listBusy && sessions.length === 0 ? (
              <p className="p-3 text-[12px] text-subtle">Loading…</p>
            ) : null}
            {!listBusy && sessions.length === 0 ? (
              <p className="p-3 text-[12px] leading-relaxed text-subtle">
                No conversations in the last {days} days. Production turns appear when you log them via API or when you
                chat in the dashboard with a user_id scope.
              </p>
            ) : null}
            {sessions.map((s) => {
              const ch = channelStyle(s.channel);
              const active = s.id === selectedId;
              return (
                <button
                  key={s.id}
                  type="button"
                  onClick={() => setSelectedId(s.id)}
                  className={clsx(
                    "mb-1.5 w-full rounded-lg border px-3 py-2.5 text-left transition-colors",
                    active ? "border-border2 bg-bg2" : "border-transparent hover:bg-bg2",
                  )}
                >
                  <div className="flex items-start justify-between gap-2">
                    <span className="truncate font-mono text-[12px] font-medium text-ink">{s.scope_user_id}</span>
                    <span className="shrink-0 text-[10px] text-subtle">{formatRelative(s.last_message_at)}</span>
                  </div>
                  <p className="mt-1 line-clamp-2 text-[11px] leading-snug text-subtle">{s.preview || "—"}</p>
                  <div className="mt-2 flex items-center gap-2">
                    <span
                      className="rounded px-1.5 py-px text-[9px] font-medium uppercase"
                      style={{ backgroundColor: ch.bg, color: ch.col }}
                    >
                      {s.channel}
                    </span>
                    <span className="inline-flex items-center gap-0.5 text-[10px] text-subtle">
                      <MessageSquare className="h-3 w-3" aria-hidden />
                      {s.message_count}
                    </span>
                    {s.flagged_for_review ? (
                      <Flag className="ml-auto h-3 w-3 text-[#ba7517]" aria-label="Flagged" />
                    ) : null}
                  </div>
                </button>
              );
            })}
          </div>

          <div className="border-t border-border px-3 py-2 text-[10px] text-subtle">
            {totalCount} sessions · last {days} days
          </div>
        </aside>

        <section className="flex min-h-0 min-w-0 flex-1 flex-col bg-bg3">
          {!detailSession && !detailBusy ? (
            <div className="flex flex-1 items-center justify-center p-8 text-[13px] text-subtle">
              Select a conversation to view the transcript.
            </div>
          ) : null}

          {detailSession ? (
            <>
              <header className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-bg px-5 py-4">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-mono text-[15px] font-medium text-ink">{detailSession.scope_user_id}</h2>
                    <span
                      className="rounded px-2 py-0.5 text-[10px] font-medium uppercase"
                      style={{
                        backgroundColor: channelStyle(detailSession.channel).bg,
                        color: channelStyle(detailSession.channel).col,
                      }}
                    >
                      {detailSession.channel}
                    </span>
                    {detailSession.flagged_for_review ? (
                      <span className="rounded bg-[#faeeda] px-2 py-0.5 text-[10px] font-medium text-[#854f0b]">
                        Flagged
                      </span>
                    ) : null}
                  </div>
                  <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-subtle">
                    <span>{formatSessionStart(detailSession.created_at)}</span>
                    <span>{detailSession.message_count} messages</span>
                    <span>{detailSession.tokens_total.toLocaleString()} tokens</span>
                    {detailSession.latency_ms_avg != null ? (
                      <span>avg {detailSession.latency_ms_avg}ms</span>
                    ) : null}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-bg2"
                    onClick={() =>
                      onNavigateTab("chat", {
                        user_id: detailSession.scope_user_id,
                        session_id: detailSession.scope_session_id || undefined,
                      })
                    }
                  >
                    Open in Chat
                  </button>
                  <button
                    type="button"
                    className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-bg2"
                    onClick={() =>
                      onNavigateTab("context", {
                        user_id: detailSession.scope_user_id,
                        session_id: detailSession.scope_session_id || undefined,
                      })
                    }
                  >
                    Context
                  </button>
                  {selfEditingEnabled ? (
                    <button
                      type="button"
                      className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-bg2"
                      onClick={() => onNavigateTab("core-memory", { user_id: detailSession.scope_user_id })}
                    >
                      Core memory
                    </button>
                  ) : null}
                  <button
                    type="button"
                    className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-bg2"
                    onClick={handleExport}
                  >
                    Export
                  </button>
                </div>
              </header>

              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-5">
                {detailBusy ? <p className="text-[12px] text-subtle">Loading transcript…</p> : null}
                <div className="mx-auto max-w-3xl space-y-4">
                  {messages.map((m) => {
                    const isUser = m.role === "user";
                    const tags = parseSourceTags(m.meta);
                    return (
                      <div key={m.id} className={clsx("flex flex-col gap-1", isUser ? "items-end" : "items-start")}>
                        <span className="px-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-subtle">
                          {isUser ? "User" : "Assistant"}
                        </span>
                        <div
                          className={clsx(
                            "max-w-[92%] rounded-[10px] px-[13px] py-[10px] text-[13px] leading-[1.55]",
                            isUser
                              ? "bg-ink text-bg"
                              : "border border-border bg-bg text-ink",
                          )}
                        >
                          <p className="whitespace-pre-wrap">{m.content}</p>
                          {!isUser && tags.length > 0 ? (
                            <div className="mt-2 flex flex-wrap gap-1.5 border-t border-border pt-2">
                              {tags.map((t, i) => {
                                const pill = layerPill(t.memory_type);
                                return (
                                  <span
                                    key={`${t.memory_type}-${i}`}
                                    className="rounded px-1.5 py-px text-[9px] font-medium"
                                    style={{ backgroundColor: pill.bg, color: pill.col }}
                                  >
                                    {t.memory_type} — {t.label}
                                  </span>
                                );
                              })}
                            </div>
                          ) : null}
                        </div>
                        <span className="px-1 font-mono text-[10px] text-subtle">{formatMessageTime(m.created_at)}</span>
                      </div>
                    );
                  })}
                </div>
              </div>

              <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border bg-bg px-5 py-3">
                <div className="text-[11px] text-subtle">
                  <span>
                    Layers: {layersUsed.length > 0 ? layersUsed.join(", ") : "—"}
                  </span>
                  <span className="mx-2 text-border2">|</span>
                  <span className="font-mono">
                    Session: {detailSession.scope_session_id ? detailSession.scope_session_id.slice(0, 12) : "—"}
                  </span>
                </div>
                {canManage ? <button
                  type="button"
                  disabled={flagBusy}
                  onClick={() => void toggleFlag()}
                  className={clsx(
                    "inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[11px] font-medium transition-colors",
                    detailSession.flagged_for_review
                      ? "border-[#ba7517] bg-[#faeeda] text-[#854f0b]"
                      : "border-border2 bg-bg text-ink hover:bg-bg2",
                  )}
                >
                  <Flag className="h-3.5 w-3.5" aria-hidden />
                  {detailSession.flagged_for_review ? "Unflag" : "Flag for review"}
                </button> : null}
              </footer>
            </>
          ) : null}
        </section>
      </div>
    </div>
  );
}
