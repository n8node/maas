"use client";

import Link from "next/link";
import clsx from "clsx";
import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

import { MEMORY_INSTANCE_PILL_SPECS } from "@/components/instances/MemoryTypePillsRow";
import {
  clearAgentChatMessages,
  createAgentChat,
  deleteAgentChat,
  listAgentChats,
  listAgentChatMessages,
  postAgentChatMessage,
  saveAgentChatTurnEpisode,
  type AgentChatDTO,
  type AgentChatMessageDTO,
  type AgentDTO,
  type AgentLayerDTO,
} from "@/lib/api";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
const PIPELINE_STEPS = ["Embed", "Retrieve", "Rank", "Assemble", "Synthesise", "Save"] as const;

function memoryDot(mt: string): { col: string; bg: string } {
  const s = MEMORY_INSTANCE_PILL_SPECS.find((p) => p.id === mt.toLowerCase());
  if (s) return { col: s.col, bg: s.bg };
  return { col: "#888780", bg: "#f3f2ef" };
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

/** Relative weights for the influence strip (flex-grow). */
function impactFlex(v: string): number {
  const s = v.toLowerCase();
  if (s === "high") return 4;
  if (s === "medium") return 2;
  if (s === "low") return 1;
  return 0.5;
}

/** Map inline citation bracket to memory_type for inspector focus. */
function memoryTypeFromCitationToken(token: string): string | null {
  const t = token.toLowerCase();
  if (t.includes("rag")) return "rag";
  if (t.includes("wiki")) return "wiki";
  if (t.includes("[wk") || t.includes("working")) return "working";
  if (t.includes("ep") || t.includes("episodic")) return "episodic";
  if (t.includes("graph")) return "graph";
  if (t.includes("rf") || t.includes("reflect")) return "reflective";
  return null;
}

function citationClass(tag: string): string {
  const t = tag.toLowerCase();
  if (t.includes("rag")) return "text-[#185fa5] font-mono text-[11px] cursor-pointer hover:underline";
  if (t.includes("wiki")) return "text-[#534ab7] font-mono text-[11px] cursor-pointer hover:underline";
  if (t.includes("ep") || t.includes("episodic")) return "text-[#3b6d11] font-mono text-[11px] cursor-pointer hover:underline";
  if (t.includes("wk") || t.includes("working")) return "text-[#854f0b] font-mono text-[11px] cursor-pointer hover:underline";
  if (t.includes("rf") || t.includes("reflective")) return "text-[#993556] font-mono text-[11px] cursor-pointer hover:underline";
  return "text-accent font-mono text-[11px] cursor-pointer hover:underline";
}

function renderRichMessage(
  text: string,
  onCitationClick?: (memoryType: string | null, token: string) => void,
): ReactNode[] {
  const parts: ReactNode[] = [];
  const re = /(\[[^\]]+\])/g;
  let last = 0;
  let m: RegExpExecArray | null;
  let key = 0;
  while ((m = re.exec(text)) !== null) {
    if (m.index > last) {
      parts.push(<span key={`t-${key++}`}>{text.slice(last, m.index)}</span>);
    }
    const token = m[1];
    const mt = memoryTypeFromCitationToken(token);
    parts.push(
      <button
        key={`c-${key++}`}
        type="button"
        className={citationClass(token)}
        onClick={() => onCitationClick?.(mt ? mt.toLowerCase() : null, token)}
      >
        {token}
      </button>,
    );
    last = m.index + token.length;
  }
  if (last < text.length) {
    parts.push(<span key={`t-${key++}`}>{text.slice(last)}</span>);
  }
  return parts.length ? parts : [text];
}

function formatAgentDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
  } catch {
    return "—";
  }
}

function groupChatsByScope(list: AgentChatDTO[]): Map<string, AgentChatDTO[]> {
  const m = new Map<string, AgentChatDTO[]>();
  const sorted = [...list].sort((a, b) => {
    const ta = new Date(a.updated_at || a.created_at).getTime();
    const tb = new Date(b.updated_at || b.created_at).getTime();
    return tb - ta;
  });
  for (const c of sorted) {
    const key = c.scope_user_id?.trim() ? c.scope_user_id.trim() : "— Default scope";
    if (!m.has(key)) m.set(key, []);
    m.get(key)!.push(c);
  }
  return m;
}

function metaWrites(meta: unknown): Record<string, unknown>[] {
  if (!meta || typeof meta !== "object") return [];
  const w = (meta as Record<string, unknown>).writes;
  if (!Array.isArray(w)) return [];
  return w as Record<string, unknown>[];
}

type Props = {
  agent: AgentDTO;
  token: string;
  sortedLayers: AgentLayerDTO[];
};

export function AgentChatWorkspace({ agent, token, sortedLayers }: Props) {
  const agentId = agent.id;

  const [chats, setChats] = useState<AgentChatDTO[]>([]);
  const [chatId, setChatId] = useState<string | null>(null);
  const [chatMessages, setChatMessages] = useState<AgentChatMessageDTO[]>([]);
  const [chatInput, setChatInput] = useState("");
  const [chatUserScope, setChatUserScope] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [selectedAssistantId, setSelectedAssistantId] = useState<number | null>(null);
  const [inspectorLayerFocus, setInspectorLayerFocus] = useState<string | null>(null);
  const [lastTurnMs, setLastTurnMs] = useState<number | null>(null);
  const [pipelineTick, setPipelineTick] = useState(0);
  const [snippetOpen, setSnippetOpen] = useState(false);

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
    setErr(null);
    loadChats().catch(() => setErr("Could not load chats"));
  }, [loadChats]);

  useEffect(() => {
    if (!chatId) return;
    loadChatMessages(chatId).catch(() => setErr("Could not load messages"));
  }, [chatId, loadChatMessages]);

  useEffect(() => {
    if (!busy) return;
    setPipelineTick(0);
    const id = window.setInterval(() => {
      setPipelineTick((t) => Math.min(t + 1, PIPELINE_STEPS.length));
    }, 420);
    return () => window.clearInterval(id);
  }, [busy]);

  const groups = useMemo(() => groupChatsByScope(chats), [chats]);

  const inspectMeta = useMemo(() => {
    if (selectedAssistantId == null) return null;
    const m = chatMessages.find((x) => x.id === selectedAssistantId && x.role === "assistant");
    if (!m?.meta || typeof m.meta !== "object") return null;
    return m.meta as Record<string, unknown>;
  }, [chatMessages, selectedAssistantId]);

  const layerTraceRows = useMemo(() => {
    const layers = inspectMeta?.layers;
    if (!Array.isArray(layers)) return [];
    return layers as Record<string, unknown>[];
  }, [inspectMeta]);

  const whyRows = useMemo(
    () => layerTraceRows.filter((row) => ["ok", "info"].includes(String(row.status ?? ""))),
    [layerTraceRows],
  );

  const notUsedRows = useMemo(
    () => layerTraceRows.filter((row) => !["ok", "info"].includes(String(row.status ?? ""))),
    [layerTraceRows],
  );

  const writeRows = useMemo(() => {
    const w = inspectMeta?.writes;
    if (!Array.isArray(w)) return [];
    return w as Record<string, unknown>[];
  }, [inspectMeta]);

  const tokensLlm = typeof inspectMeta?.tokens_llm === "number" ? inspectMeta.tokens_llm : 0;

  const completedTurnForAssistant = useCallback(
    (asstId: number) => {
      const idx = chatMessages.findIndex((x) => x.id === asstId && x.role === "assistant");
      if (idx < 0) return null;
      let userMsg: AgentChatMessageDTO | null = null;
      for (let j = idx - 1; j >= 0; j--) {
        if (chatMessages[j].role === "user") {
          userMsg = chatMessages[j];
          break;
        }
      }
      if (!userMsg) return null;
      const asst = chatMessages[idx];
      const meta = asst.meta && typeof asst.meta === "object" ? (asst.meta as Record<string, unknown>) : null;
      return {
        assistantMessageId: asst.id,
        userMessageId: userMsg.id,
        saved: meta?.manual_episode_saved === true,
      };
    },
    [chatMessages],
  );

  useEffect(() => {
    let lastAsstWithMeta: number | null = null;
    for (let i = chatMessages.length - 1; i >= 0; i--) {
      const m = chatMessages[i];
      if (m.role === "assistant" && m.meta != null && typeof m.meta === "object") {
        lastAsstWithMeta = m.id;
        break;
      }
    }
    const stillThere =
      selectedAssistantId != null &&
      chatMessages.some((x) => x.id === selectedAssistantId && x.role === "assistant");
    if (!stillThere) {
      setSelectedAssistantId(lastAsstWithMeta);
    }
  }, [chatMessages, selectedAssistantId]);

  function selectChatRow(c: AgentChatDTO) {
    setChatId(c.id);
    setChatUserScope(c.scope_user_id ?? "");
    setChatMessages([]);
    setSelectedAssistantId(null);
    setInspectorLayerFocus(null);
  }

  async function handleNewChat() {
    if (!token || !agent) return;
    setBusy(true);
    setErr(null);
    try {
      const id = await createAgentChat(token, agent.id, {
        title: "",
        scope_user_id: chatUserScope.trim() || undefined,
      });
      await loadChats();
      setChatId(id);
      setChatMessages([]);
      setChatInput("");
      setSelectedAssistantId(null);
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
        setSelectedAssistantId(null);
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
      setSelectedAssistantId(null);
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
    const t0 = typeof performance !== "undefined" ? performance.now() : 0;
    try {
      await postAgentChatMessage(token, agent.id, chatId, {
        content: chatInput.trim(),
        top_k: 5,
        user_id: chatUserScope.trim() || undefined,
      });
      setChatInput("");
      const t1 = typeof performance !== "undefined" ? performance.now() : 0;
      if (t0 && t1) setLastTurnMs(Math.round(t1 - t0));
      await loadChatMessages(chatId);
      await loadChats();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Send failed");
    } finally {
      setBusy(false);
      setPipelineTick(PIPELINE_STEPS.length);
    }
  }

  async function handleManualSaveEpisodeTurn() {
    const turn = selectedAssistantId != null ? completedTurnForAssistant(selectedAssistantId) : null;
    if (!token || !agent || !chatId || !turn) return;
    setBusy(true);
    setErr(null);
    try {
      await saveAgentChatTurnEpisode(token, agent.id, chatId, turn.assistantMessageId, {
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

  const curlSnippet = useMemo(() => {
    const session = chatId ?? "<chat_id>";
    const q = chatInput.trim() || "<your message>";
    const uid = chatUserScope.trim();
    const body: Record<string, unknown> = { content: q, top_k: 5 };
    if (uid) body.user_id = uid;
    return `curl -sS -X POST \\
  "${API_BASE.replace(/\/$/, "")}/agents/${agentId}/chats/${session}/messages" \\
  -H "Authorization: Bearer $TOKEN" \\
  -H "Content-Type: application/json" \\
  -d '${JSON.stringify(body)}'`;
  }, [agentId, chatId, chatInput, chatUserScope]);

  async function copySnippet() {
    try {
      await navigator.clipboard.writeText(curlSnippet);
      setSnippetOpen(true);
      window.setTimeout(() => setSnippetOpen(false), 2000);
    } catch {
      setErr("Could not copy to clipboard");
    }
  }

  const activeChat = chats.find((c) => c.id === chatId);

  return (
    <div className="flex min-h-[72vh] flex-col border border-border bg-bg">
      {/* Top bar — agent + actions */}
      <div className="flex flex-wrap items-start justify-between gap-3 border-b border-border bg-bg px-4 py-3 md:px-5">
        <div className="min-w-0">
          <div className="text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Agent chat</div>
          <h2 className="mt-0.5 truncate text-[15px] font-medium text-ink">{agent.name}</h2>
          <p className="mt-0.5 max-w-xl text-[11px] text-subtle">
            Scoped thread with inline citations and per-turn memory inspector. Session id is the chat id.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={busy}
            onClick={() => void copySnippet()}
            className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-bg2 disabled:opacity-50"
          >
            {snippetOpen ? "Copied" : "API snippet"}
          </button>
          <button
            type="button"
            disabled={!chatId || busy}
            onClick={() => void handleClearChat()}
            className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-bg2 disabled:opacity-50"
          >
            Clear thread
          </button>
        </div>
      </div>

      <div className="grid flex-1 grid-cols-1 gap-0 lg:grid-cols-12 lg:divide-x lg:divide-border">
        {/* Sessions column */}
        <aside className="flex flex-col border-b border-border lg:col-span-3 lg:border-b-0 lg:bg-bg2/40">
          <div className="flex items-center justify-between gap-2 border-b border-border px-3 py-2.5">
            <span className="text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Sessions</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleNewChat()}
              className="rounded-lg bg-ink px-2.5 py-1 text-[11px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
            >
              New chat
            </button>
          </div>
          <div className="max-h-[min(52vh,560px)] flex-1 overflow-y-auto px-2 py-2">
            {chats.length === 0 ? (
              <p className="px-2 py-3 text-[12px] text-subtle">No chats yet. Create one to start.</p>
            ) : (
              [...groups.entries()].map(([scopeLabel, rows]) => (
                <div key={scopeLabel} className="mb-4">
                  <div className="px-2 py-1 text-[10px] font-medium uppercase tracking-[0.08em] text-muted">
                    Scope · {scopeLabel}
                  </div>
                  <ul className="space-y-1">
                    {rows.map((c) => (
                      <li key={c.id}>
                        <div className="flex items-stretch gap-0.5">
                          <button
                            type="button"
                            onClick={() => selectChatRow(c)}
                            className={clsx(
                              "min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-left text-[12px] transition-colors",
                              chatId === c.id
                                ? "border-ink bg-bg font-medium text-ink shadow-sm"
                                : "border-border bg-bg text-ink hover:border-border2",
                            )}
                          >
                            <span className="line-clamp-2">{c.title?.trim() ? c.title : "Untitled chat"}</span>
                            <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[10px] text-muted">
                              <span>{formatAgentDate(c.updated_at || c.created_at)}</span>
                              <span className="rounded bg-[#e6f1fb] px-1.5 py-px font-medium text-[#185fa5]">
                                {c.message_count ?? 0} msg
                              </span>
                            </span>
                          </button>
                          <button
                            type="button"
                            title="Delete chat"
                            disabled={busy}
                            onClick={() => void handleDeleteChat(c.id)}
                            className="shrink-0 rounded border border-border2 px-1.5 text-[11px] text-error hover:bg-error-bg disabled:opacity-50"
                          >
                            ×
                          </button>
                        </div>
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            )}
          </div>
        </aside>

        {/* Thread + pipeline */}
        <section className="flex min-h-[320px] flex-col lg:col-span-5">
          <div className="border-b border-border px-3 py-2.5 md:px-4">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Scope</span>
              <input
                className="h-[30px] min-w-[160px] flex-1 rounded-lg border border-border2 bg-bg px-2 font-mono text-[11px] outline-none focus:border-ink"
                placeholder="user_id (API scope)"
                value={chatUserScope}
                onChange={(e) => setChatUserScope(e.target.value)}
                disabled={!chatId || busy}
              />
              {activeChat?.id ? (
                <span className="rounded border border-border2 bg-bg2 px-2 py-0.5 font-mono text-[10px] text-subtle">
                  session: {activeChat.id.slice(0, 8)}…
                </span>
              ) : null}
            </div>
          </div>

          {/* Pipeline */}
          <div className="border-b border-border bg-bg2/30 px-3 py-2 md:px-4">
            <div className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.08em] text-muted">Pipeline</div>
            <div className="flex flex-wrap gap-1.5">
              {PIPELINE_STEPS.map((step, i) => {
                const active = busy ? pipelineTick > i : !!inspectMeta;
                const current = busy && pipelineTick === i;
                return (
                  <div
                    key={step}
                    className={clsx(
                      "flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-medium",
                      current
                        ? "border-ink bg-bg text-ink"
                        : active
                          ? "border-[#c5deb0] bg-[#eaf3de] text-[#3b6d11]"
                          : "border-border bg-bg text-subtle",
                    )}
                  >
                    <span className={active ? "text-[#639922]" : "text-text3"}>{active ? "✓" : "○"}</span>
                    {step}
                  </div>
                );
              })}
            </div>
            <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-subtle">
              <span>
                <span className="font-medium text-ink">{lastTurnMs != null ? `${lastTurnMs} ms` : "—"}</span> round-trip
              </span>
              <span>
                <span className="font-medium text-ink">{whyRows.length}</span> layers used
              </span>
              <span>
                <span className="font-medium text-ink">{tokensLlm || "—"}</span> chat tokens
              </span>
            </div>
          </div>

          {/* Influence bar */}
          {layerTraceRows.length > 0 ? (
            <div className="border-b border-border px-3 py-2 md:px-4">
              <div className="mb-1 text-[10px] font-medium uppercase tracking-[0.08em] text-muted">Influence by layer</div>
              <div className="flex h-2 w-full overflow-hidden rounded-full bg-border">
                {layerTraceRows.map((row, idx) => {
                  const mt = String(row.memory_type ?? "");
                  const dot = memoryDot(mt);
                  const imp = String(row.impact ?? "none");
                  const fl = impactFlex(imp);
                  const mtl = mt.toLowerCase();
                  return (
                    <div
                      key={`${String(row.instance_id)}-${idx}`}
                      title={`${prettyMemoryName(mt)} · ${impactLabel(imp)}`}
                      className="h-full min-w-[3px] shrink transition-opacity"
                      style={{
                        flexGrow: fl,
                        flexBasis: 0,
                        backgroundColor: dot.col,
                        opacity:
                          inspectorLayerFocus != null && inspectorLayerFocus !== mtl ? 0.35 : 1,
                      }}
                    />
                  );
                })}
              </div>
              <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-[10px] text-subtle">
                {layerTraceRows.map((row, idx) => {
                  const mt = String(row.memory_type ?? "");
                  const dot = memoryDot(mt);
                  return (
                    <span key={`leg-${idx}`} className="inline-flex items-center gap-1">
                      <span className="h-1.5 w-1.5 rounded-full" style={{ backgroundColor: dot.col }} />
                      {prettyMemoryName(mt)}
                    </span>
                  );
                })}
              </div>
            </div>
          ) : null}

          <div className="min-h-0 flex-1 overflow-y-auto px-3 py-3 md:px-4">
            {!chatId ? (
              <p className="text-[13px] text-subtle">Select or create a chat.</p>
            ) : (
              <div className="space-y-3">
                {chatMessages.map((m) => (
                  <div key={m.id} className={clsx(m.role === "user" ? "flex justify-end" : "flex justify-start")}>
                    <div
                      className={clsx(
                        "max-w-[min(100%,520px)] rounded-xl border px-3 py-2 text-[13px] leading-relaxed",
                        m.role === "user"
                          ? "border-border bg-bg2 text-ink"
                          : selectedAssistantId === m.id
                            ? "border-ink bg-bg shadow-sm"
                            : "border-border bg-bg",
                      )}
                    >
                      {m.role === "assistant" ? (
                        <button
                          type="button"
                          className="mb-1 block w-full text-left text-[10px] font-medium uppercase tracking-wide text-muted hover:text-ink"
                          onClick={() => {
                            setSelectedAssistantId(m.id);
                            setInspectorLayerFocus(null);
                          }}
                        >
                          Assistant · inspect
                        </button>
                      ) : (
                        <div className="mb-1 text-[10px] font-medium uppercase tracking-wide text-muted">You</div>
                      )}
                      {m.role === "user" &&
                      m.meta &&
                      typeof m.meta === "object" &&
                      (m.meta as Record<string, unknown>).starred_for_episode === true ? (
                        <div className="mb-1.5 inline-flex items-center gap-1 rounded bg-[#faeeda] px-2 py-0.5 text-[10px] font-medium text-[#854f0b]">
                          ⭐ Saved to episodic (manual star)
                        </div>
                      ) : null}
                      {m.role === "assistant" ? (
                        <div>
                          {renderRichMessage(m.content, (mtype) =>
                            setInspectorLayerFocus(mtype ?? null),
                          )}
                        </div>
                      ) : (
                        <div className="whitespace-pre-wrap">{m.content}</div>
                      )}
                      {m.role === "assistant" && metaWrites(m.meta).length > 0 ? (
                        <div className="mt-2 flex flex-wrap gap-1 border-t border-border pt-2">
                          {metaWrites(m.meta).map((w, i) => {
                            const mt = String(w.memory_type ?? "");
                            const ok = w.ok !== false;
                            const dot = memoryDot(mt);
                            return (
                              <span
                                key={i}
                                className={clsx(
                                  "inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-medium",
                                  ok ? "border-[#c5deb0] bg-[#eaf3de]" : "border-error-border bg-error-bg",
                                )}
                                style={{ color: dot.col }}
                              >
                                Memory saved · {prettyMemoryName(mt)}
                              </span>
                            );
                          })}
                        </div>
                      ) : null}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          <div className="border-t border-border bg-bg px-3 py-3 md:px-4">
            <textarea
              className="mb-2 min-h-[80px] w-full resize-y rounded-lg border border-border2 bg-bg px-3 py-2 text-[13px] text-ink outline-none focus:border-ink"
              placeholder="Message…"
              value={chatInput}
              onChange={(e) => setChatInput(e.target.value)}
              disabled={busy || !chatId}
              onKeyDown={(e) => {
                if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                  e.preventDefault();
                  void handleSendChat();
                }
              }}
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] text-muted">Ctrl+Enter to send · citations focus inspector</span>
              <button
                type="button"
                disabled={busy || !chatInput.trim() || !chatId}
                onClick={() => void handleSendChat()}
                className="rounded-lg bg-ink px-4 py-1.5 text-[12px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
              >
                Send
              </button>
            </div>
          </div>
        </section>

        {/* Inspector */}
        <aside className="flex flex-col border-t border-border bg-bg lg:col-span-4 lg:border-t-0">
          <div className="border-b border-border px-3 py-2.5 md:px-4">
            <h3 className="text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">Memory inspector</h3>
            <p className="mt-0.5 text-[11px] text-subtle">
              Select an assistant message in the thread to view retrieval trace and saves for that reply.
            </p>
          </div>
          <div className="max-h-[min(64vh,640px)] flex-1 overflow-y-auto px-3 py-3 md:px-4">
            {err ? <div className="mb-3 text-[12px] text-error">{err}</div> : null}
            {!inspectMeta ? (
              <p className="text-[12px] text-subtle">Click “Assistant · inspect” on a reply, or send a message first.</p>
            ) : (
              <div className="space-y-4">
                <div>
                  <div className="mb-2 text-[10px] font-medium uppercase text-muted">Evidence by layer</div>
                  {whyRows.length === 0 ? (
                    <p className="rounded-lg border border-border bg-bg2/50 px-2.5 py-2 text-[12px] text-subtle">
                      No layer contributed grounded context for this reply.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {whyRows.map((row, idx) => {
                        const mt = String(row.memory_type ?? "");
                        const dot = memoryDot(mt);
                        const impact = String(row.impact ?? "none");
                        const preview = typeof row.evidence_preview === "string" ? row.evidence_preview : "";
                        const summary = typeof row.summary === "string" ? row.summary : "";
                        const focused =
                          inspectorLayerFocus != null && inspectorLayerFocus === mt.toLowerCase();
                        return (
                          <li
                            key={`${String(row.instance_id ?? idx)}-${idx}`}
                            className={clsx(
                              "rounded-xl border bg-bg2/50 px-2.5 py-2",
                              focused ? "border-ink ring-1 ring-ink/20" : "border-border",
                            )}
                          >
                            <details open={focused}>
                              <summary className="cursor-pointer list-none">
                                <div className="flex items-center gap-2">
                                  <span className="h-2 w-2 rounded-full" style={{ backgroundColor: dot.col }} />
                                  <span className="font-medium text-[12px] text-ink">{prettyMemoryName(mt)}</span>
                                  <span className={clsx("ml-auto text-[11px] font-medium", impactClass(impact))}>
                                    {impactLabel(impact)}
                                  </span>
                                </div>
                              </summary>
                              {summary ? <p className="mt-1.5 text-[11px] text-subtle">{summary}</p> : null}
                              {preview ? <p className="mt-1 text-[11px] text-ink">“{preview}”</p> : null}
                            </details>
                          </li>
                        );
                      })}
                    </ul>
                  )}
                </div>

                <div>
                  <div className="mb-2 text-[10px] font-medium uppercase text-muted">Saved after this reply</div>
                  {writeRows.length === 0 ? (
                    <p className="rounded-lg border border-border bg-bg2/50 px-2.5 py-2 text-[12px] text-subtle">
                      No automatic memory writes for this turn.
                    </p>
                  ) : (
                    <ul className="space-y-2">
                      {writeRows.map((w, i) => {
                        const mt = String(w.memory_type ?? "");
                        const action = String(w.action ?? "");
                        const isEpisodic = mt.toLowerCase() === "episodic";
                        const turn =
                          selectedAssistantId != null ? completedTurnForAssistant(selectedAssistantId) : null;
                        const manuallySaved = isEpisodic && turn?.saved === true;
                        const ok = w.ok !== false;
                        const effectiveAction = manuallySaved ? "manual_save" : action;
                        const effectiveOk = manuallySaved ? true : ok;
                        const preview = typeof w.preview === "string" ? w.preview : "";
                        const summary =
                          manuallySaved
                            ? "Saved manually from inspector as one completed user + assistant turn."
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
                                  disabled={busy || !chatId || !turn}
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

                {notUsedRows.length > 0 ? (
                  <div>
                    <div className="mb-2 text-[10px] font-medium uppercase text-muted">Not used this turn</div>
                    <ul className="space-y-1.5">
                      {notUsedRows.map((row, idx) => {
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
                    Technical meta
                  </summary>
                  <pre className="mt-2 max-h-48 overflow-auto rounded bg-bg p-2 text-[10px] text-subtle">
                    {JSON.stringify(inspectMeta, null, 2)}
                  </pre>
                </details>
              </div>
            )}
          </div>
        </aside>
      </div>

      <div className="border-t border-border bg-bg2/30 px-3 py-2 text-[10px] text-subtle">
        Layers configured: {sortedLayers.filter((l) => l.enabled).length}/{sortedLayers.length} enabled ·{" "}
        {sortedLayers.map((l) => prettyMemoryName(l.memory_type)).join(", ") || "—"}
      </div>
    </div>
  );
}
