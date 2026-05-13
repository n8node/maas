"use client";

import Link from "next/link";
import clsx from "clsx";
import { Fragment, useCallback, useEffect, useMemo, useState, type ReactNode } from "react";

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

function citationPillClass(tag: string): string {
  const t = tag.toLowerCase();
  if (t.includes("rag")) return "bg-[#e6f1fb] text-[#185fa5]";
  if (t.includes("wiki")) return "bg-[#eeedfe] text-[#534ab7]";
  if (t.includes("ep") || t.includes("episodic")) return "bg-[#eaf3de] text-[#3b6d11]";
  if (t.includes("wk") || t.includes("working")) return "bg-[#faeeda] text-[#854f0b]";
  if (t.includes("rf") || t.includes("reflective")) return "bg-[#fbeaf0] text-[#993556]";
  return "bg-[#e6f1fb] text-[#185fa5]";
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
        className={clsx(
          "mx-0.5 inline align-baseline rounded px-1 py-px font-mono text-[10px] font-medium leading-none hover:opacity-90",
          citationPillClass(token),
        )}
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

/** Badge in inspector rows — matches design/33-agent-chat.html `.cb` */
function layerBadgeSpec(mt: string): { short: string; bg: string; col: string } {
  const s = mt.toLowerCase();
  if (s === "rag") return { short: "RAG", bg: "#e6f1fb", col: "#185fa5" };
  if (s === "wiki") return { short: "WK", bg: "#eeedfe", col: "#534ab7" };
  if (s === "episodic") return { short: "Ep", bg: "#eaf3de", col: "#3b6d11" };
  if (s === "working") return { short: "Wk", bg: "#faeeda", col: "#854f0b" };
  if (s === "reflective") return { short: "Rf", bg: "#fbeaf0", col: "#993556" };
  if (s === "graph") return { short: "Gr", bg: "#faece7", col: "#993c1d" };
  return { short: "•", bg: "#f3f2ef", col: "#888780" };
}

function pipelineStageLabel(step: string): string {
  if (step === "Synthesise") return "Synth";
  return step;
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

  function pipelineStageState(i: number): "done" | "active" | "queued" {
    if (busy) {
      if (pipelineTick > i) return "done";
      if (pipelineTick === i) return "active";
      return "queued";
    }
    return inspectMeta ? "done" : "queued";
  }

  return (
    <div className="min-h-0 font-sans text-[13px] text-ink antialiased">
      <div className="overflow-hidden rounded-[12px] border border-[#e8e7e3] bg-white shadow-[0_1px_0_rgba(0,0,0,.03)]">
        {/* Card header — design/33-agent-chat.html .card-h */}
        <div className="flex flex-wrap items-start justify-between gap-3 border-b border-[#e8e7e3] px-4 py-3.5 md:px-4">
          <div className="min-w-0 max-w-[min(100%,640px)]">
            <div className="text-[10px] font-medium uppercase tracking-[0.08em] text-[#888780]">Agent memory chat</div>
            <h2 className="mt-1 truncate text-[15px] font-medium text-[#1a1a1a]">{agent.name}</h2>
            <p className="mt-1 text-[11px] leading-[1.45] text-[#5f5e5a]">
              Scoped thread with inline citations. Session id equals chat id. Use scope for API user_id.
            </p>
            <div className="mt-2.5 inline-flex overflow-hidden rounded-lg border border-[#d3d1c7]">
              <span className="border-r border-[#d3d1c7] bg-[#f8f8f7] px-[13px] py-[5px] text-[12px] text-[#5f5e5a]">
                Playground
              </span>
              <span className="border-r border-[#d3d1c7] bg-[#1a1a1a] px-[13px] py-[5px] text-[12px] font-normal text-white">
                Chat
              </span>
              <span className="bg-[#f8f8f7] px-[13px] py-[5px] text-[12px] text-[#5f5e5a]">Layers</span>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void copySnippet()}
              className="rounded-[5px] border border-[#d3d1c7] bg-transparent px-2.5 py-1 text-[11px] text-[#5f5e5a] hover:bg-[#f8f8f7] disabled:opacity-50"
            >
              {snippetOpen ? "Copied" : "API snippet"}
            </button>
            <button
              type="button"
              disabled={!chatId || busy}
              onClick={() => void handleClearChat()}
              className="rounded-[5px] border border-[#d3d1c7] bg-transparent px-2.5 py-1 text-[11px] text-[#5f5e5a] hover:bg-[#f8f8f7] disabled:opacity-50"
            >
              Clear thread
            </button>
          </div>
        </div>

        <div className="grid min-h-[560px] grid-cols-1 lg:grid-cols-[232px_minmax(0,1fr)_308px]">
          {/* Sessions — left col */}
          <aside className="flex min-h-[320px] flex-col border-b border-[#e8e7e3] lg:min-h-0 lg:border-b-0 lg:border-r">
            <div className="flex items-center justify-between border-b border-[#e8e7e3] bg-[#f8f8f7] px-3.5 py-2.5">
              <span className="text-[11px] font-medium uppercase tracking-[0.05em] text-[#5f5e5a]">Sessions</span>
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleNewChat()}
                className="rounded-[5px] border border-[#1a1a1a] bg-[#1a1a1a] px-2.5 py-1 text-[11px] font-medium text-white hover:opacity-90 disabled:opacity-50"
              >
                New chat
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto bg-[#f8f8f7] px-2 py-2">
              {chats.length === 0 ? (
                <p className="px-2 py-4 text-[12px] text-[#888780]">No chats yet. Create one to start.</p>
              ) : (
                [...groups.entries()].map(([scopeLabel, rows]) => (
                  <div key={scopeLabel} className="mb-3">
                    <div className="px-2 py-2 text-[10px] font-medium uppercase tracking-[0.06em] text-[#888780]">
                      Scope · {scopeLabel}
                    </div>
                    <ul className="space-y-1.5">
                      {rows.map((c) => (
                        <li key={c.id}>
                          <div className="flex gap-1">
                            <button
                              type="button"
                              onClick={() => selectChatRow(c)}
                              className={clsx(
                                "min-w-0 flex-1 rounded-lg border px-2.5 py-2 text-left font-sans transition-colors",
                                chatId === c.id
                                  ? "border-[#1a1a1a] bg-white font-medium text-[#1a1a1a]"
                                  : "border-[#e8e7e3] bg-white text-[#1a1a1a] hover:border-[#d3d1c7] hover:bg-[#f8f8f7]",
                              )}
                            >
                              <div className="line-clamp-2 text-[12px] font-medium leading-snug">
                                {c.title?.trim() ? c.title : "Untitled chat"}
                              </div>
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 text-[10px] text-[#888780]">
                                <span>{formatAgentDate(c.updated_at || c.created_at)}</span>
                                <span className="rounded-[6px] bg-[#e6f1fb] px-1.5 py-px font-medium text-[#185fa5]">
                                  {c.message_count ?? 0} msg
                                </span>
                              </div>
                            </button>
                            <button
                              type="button"
                              title="Delete chat"
                              disabled={busy}
                              onClick={() => void handleDeleteChat(c.id)}
                              className="flex w-7 shrink-0 items-center justify-center rounded-lg border border-[#d3d1c7] bg-white text-[14px] leading-none text-[#a32d2d] hover:bg-[#fcebeb] disabled:opacity-50"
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

          {/* Thread center */}
          <section className="flex min-h-[320px] flex-col border-b border-[#e8e7e3] lg:min-h-0 lg:border-b-0 lg:border-r">
            <div className="border-b border-[#e8e7e3] bg-white px-3.5 py-2.5">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[10px] font-medium uppercase tracking-[0.05em] text-[#888780]">Scope</span>
                <input
                  className="h-[30px] min-w-[120px] flex-1 rounded-lg border border-[#d3d1c7] bg-white px-[9px] text-[12px] text-[#1a1a1a] outline-none focus:border-[#888780]"
                  placeholder="user_id (optional)"
                  value={chatUserScope}
                  onChange={(e) => setChatUserScope(e.target.value)}
                  disabled={!chatId || busy}
                />
                {activeChat?.id ? (
                  <span className="rounded border border-[#d3d1c7] bg-[#f8f8f7] px-2 py-0.5 font-mono text-[10px] text-[#888780]">
                    session: {activeChat.id.slice(0, 8)}…
                  </span>
                ) : null}
              </div>
            </div>

            <div className="border-b border-[#e8e7e3] bg-[#f8f8f7] px-3.5 py-2.5">
              <div className="text-[10px] font-medium uppercase tracking-[0.05em] text-[#888780]">Query pipeline</div>
              <div className="mt-2 flex items-center">
                {PIPELINE_STEPS.map((_, i) => {
                  const st = pipelineStageState(i);
                  const segDone = busy ? pipelineTick > i : !!inspectMeta;
                  return (
                    <Fragment key={i}>
                      <div
                        className={clsx(
                          "flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-full border text-[8px] leading-none",
                          st === "done" && "border-[#1a1a1a] bg-[#1a1a1a] text-white",
                          st === "active" && "border-[#ba7517] bg-[#faeeda] text-transparent",
                          st === "queued" && "border-[#e8e7e3] bg-white text-transparent",
                        )}
                      >
                        {st === "done" ? "✓" : ""}
                      </div>
                      {i < PIPELINE_STEPS.length - 1 ? (
                        <div
                          className={clsx(
                            "mx-0 min-h-px min-w-[4px] flex-1",
                            segDone ? "bg-[#1a1a1a]" : "bg-[#e8e7e3]",
                          )}
                          style={{ height: 1 }}
                        />
                      ) : null}
                    </Fragment>
                  );
                })}
              </div>
              <div className="mt-1 flex justify-between px-0.5">
                {PIPELINE_STEPS.map((step) => (
                  <span
                    key={step}
                    className="flex-1 text-center text-[8px] text-[#888780]"
                    title={step}
                  >
                    {pipelineStageLabel(step)}
                  </span>
                ))}
              </div>
              <div className="flex flex-wrap gap-x-4 gap-y-1 pt-2.5 text-[11px] text-[#5f5e5a]">
                <span>
                  <span className="font-medium text-[#1a1a1a]">{lastTurnMs != null ? lastTurnMs : "—"}</span> ms
                  round-trip
                </span>
                <span>
                  <span className="font-medium text-[#1a1a1a]">{whyRows.length}</span> layers used
                </span>
                <span>
                  <span className="font-medium text-[#1a1a1a]">{tokensLlm || "—"}</span> chat tokens
                </span>
              </div>
            </div>

            {layerTraceRows.length > 0 ? (
              <div className="border-b border-[#e8e7e3] bg-white px-3.5 py-2">
                <div className="text-[10px] font-medium uppercase tracking-[0.05em] text-[#888780]">
                  Influence by layer
                </div>
                <div className="mt-1.5 flex h-1.5 w-full overflow-hidden rounded-md bg-[#e8e7e3]">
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
                        className="h-full min-w-[3px] shrink-0 transition-opacity"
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
                <div className="mt-1.5 flex flex-wrap gap-x-2.5 gap-y-1 text-[10px] text-[#888780]">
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

            <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
              {!chatId ? (
                <p className="text-[12px] text-[#888780]">Select or create a chat.</p>
              ) : (
                <div className="space-y-1.5">
                  {chatMessages.map((m) => (
                    <div
                      key={m.id}
                      className={clsx("flex", m.role === "user" ? "justify-end" : "justify-start")}
                    >
                      <div
                        className={clsx(
                          "max-w-[92%] rounded-[12px] border px-3 py-2.5 text-[12px] leading-[1.6] text-[#1a1a1a]",
                          m.role === "user" ? "border-[#e8e7e3] bg-[#f8f8f7]" : "border-[#e8e7e3] bg-white",
                          m.role === "assistant" && selectedAssistantId === m.id && "border-[#1a1a1a] shadow-[0_0_0_1px_rgba(26,26,26,0.06)]",
                        )}
                      >
                        {m.role === "assistant" ? (
                          <button
                            type="button"
                            className="mb-1.5 block w-full cursor-pointer text-left text-[10px] font-medium uppercase tracking-[0.06em] text-[#888780] hover:text-[#1a1a1a]"
                            onClick={() => {
                              setSelectedAssistantId(m.id);
                              setInspectorLayerFocus(null);
                            }}
                          >
                            Assistant
                          </button>
                        ) : (
                          <div className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.06em] text-[#888780]">
                            You
                          </div>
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
                          <div className="text-[12px] leading-[1.6]">
                            {renderRichMessage(m.content, (mtype) => setInspectorLayerFocus(mtype ?? null))}
                          </div>
                        ) : (
                          <div className="whitespace-pre-wrap">{m.content}</div>
                        )}
                        {m.role === "assistant" && metaWrites(m.meta).length > 0 ? (
                          <div className="mt-2.5 flex flex-wrap gap-1.5 border-t border-[#e8e7e3] pt-2.5">
                            {metaWrites(m.meta).map((w, i) => {
                              const mt = String(w.memory_type ?? "");
                              const ok = w.ok !== false;
                              return (
                                <span
                                  key={i}
                                  className={clsx(
                                    "inline-flex items-center rounded-[10px] border px-2 py-0.5 text-[10px] font-medium",
                                    ok ? "border-[#c5deb0] bg-[#eaf3de] text-[#3b6d11]" : "border-[#f09595] bg-[#fcebeb] text-[#a32d2d]",
                                  )}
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

            <div className="border-t border-[#e8e7e3] bg-white px-3.5 py-3">
              <textarea
                className="mb-2 min-h-[88px] w-full resize-y rounded-lg border border-[#d3d1c7] bg-white px-[9px] py-2 text-[12px] leading-[1.5] text-[#1a1a1a] outline-none focus:border-[#888780]"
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
                <span className="text-[10px] text-[#888780]">
                  Ctrl+Enter to send · Citations focus inspector
                </span>
                <button
                  type="button"
                  disabled={busy || !chatInput.trim() || !chatId}
                  onClick={() => void handleSendChat()}
                  className="rounded-lg bg-[#1a1a1a] px-4 py-2 text-[13px] font-medium text-white hover:opacity-90 disabled:opacity-50"
                >
                  Send
                </button>
              </div>
            </div>
          </section>

          {/* Inspector */}
          <aside className="flex min-h-[280px] flex-col lg:min-h-0">
            <div className="border-b border-[#e8e7e3] px-3.5 py-3">
              <h3 className="text-[11px] font-medium uppercase tracking-[0.05em] text-[#5f5e5a]">
                Memory inspector
              </h3>
              <p className="mt-1.5 text-[11px] leading-[1.45] text-[#888780]">
                Select an assistant turn to inspect retrieval trace and memory writes.
              </p>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-3.5 py-3">
              {err ? <div className="mb-3 text-[12px] text-[#a32d2d]">{err}</div> : null}
              {!inspectMeta ? (
                <p className="text-[12px] text-[#888780]">
                  Send a message or click an Assistant bubble to inspect that reply.
                </p>
              ) : (
                <div className="space-y-3.5">
                  <div>
                    <div className="mb-2 text-[10px] font-medium uppercase tracking-[0.05em] text-[#888780]">
                      Evidence by layer
                    </div>
                    {whyRows.length === 0 ? (
                      <p className="rounded-lg border border-[#e8e7e3] bg-[#f8f8f7] px-2.5 py-2 text-[12px] text-[#888780]">
                        No layer contributed grounded context for this reply.
                      </p>
                    ) : (
                      <ul className="space-y-1.5">
                        {whyRows.map((row, idx) => {
                          const mt = String(row.memory_type ?? "");
                          const badge = layerBadgeSpec(mt);
                          const impact = String(row.impact ?? "none");
                          const preview =
                            typeof row.evidence_preview === "string" ? row.evidence_preview : "";
                          const summary = typeof row.summary === "string" ? row.summary : "";
                          const focused =
                            inspectorLayerFocus != null &&
                            inspectorLayerFocus === mt.toLowerCase();
                          return (
                            <li
                              key={`${String(row.instance_id ?? idx)}-${idx}`}
                              className={clsx(
                                "flex gap-2 rounded-lg border bg-white px-2.5 py-2",
                                focused ? "border-[#1a1a1a]" : "border-[#e8e7e3]",
                              )}
                            >
                              <span
                                className="mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                                style={{ backgroundColor: badge.bg, color: badge.col }}
                              >
                                {badge.short}
                              </span>
                              <div className="min-w-0 flex-1">
                                <div className="text-[12px]">
                                  {prettyMemoryName(mt)} ·{" "}
                                  <span className={impactClass(impact)}>{impactLabel(impact)}</span>
                                </div>
                                {summary ? (
                                  <p className="mt-1 text-[11px] leading-snug text-[#888780]">{summary}</p>
                                ) : null}
                                {preview ? (
                                  <p className="mt-1 text-[11px] leading-snug text-[#1a1a1a]">
                                    “{preview}”
                                  </p>
                                ) : null}
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  <div>
                    <div className="mb-2 text-[10px] font-medium uppercase tracking-[0.05em] text-[#888780]">
                      Saved after this reply
                    </div>
                    {writeRows.length === 0 ? (
                      <p className="rounded-lg border border-[#e8e7e3] bg-[#f8f8f7] px-2.5 py-2 text-[12px] text-[#888780]">
                        No automatic memory writes for this turn.
                      </p>
                    ) : (
                      <ul className="space-y-1.5">
                        {writeRows.map((w, i) => {
                          const mt = String(w.memory_type ?? "");
                          const badge = layerBadgeSpec(mt);
                          const action = String(w.action ?? "");
                          const isEpisodic = mt.toLowerCase() === "episodic";
                          const turn =
                            selectedAssistantId != null
                              ? completedTurnForAssistant(selectedAssistantId)
                              : null;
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
                            <li
                              key={i}
                              className="flex gap-2 rounded-lg border border-[#e8e7e3] bg-white px-2.5 py-2"
                            >
                              <span
                                className="mt-0.5 shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium"
                                style={{ backgroundColor: badge.bg, color: badge.col }}
                              >
                                {badge.short}
                              </span>
                              <div className="min-w-0 flex-1 text-[12px]">
                                <div>
                                  {prettyMemoryName(mt)} ·{" "}
                                  {effectiveAction === "skip" ? (
                                    <span className="text-[11px] font-medium text-[#854f0b]">Skipped</span>
                                  ) : effectiveOk ? (
                                    <span className="text-[11px] font-medium text-[#3b6d11]">Saved</span>
                                  ) : (
                                    <span className="text-[11px] font-medium text-[#a32d2d]">Failed</span>
                                  )}
                                </div>
                                {summary ? (
                                  <p className="mt-1 text-[11px] text-[#888780]">{summary}</p>
                                ) : null}
                                {preview ? (
                                  <p className="mt-1 text-[11px] text-[#1a1a1a]">“{preview}”</p>
                                ) : null}
                                {typeof w.error === "string" && w.error ? (
                                  <p className="mt-1 text-[11px] text-[#a32d2d]">{w.error}</p>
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
                                      className="rounded-[5px] border border-[#d3d1c7] bg-white px-2 py-1 text-[10px] font-medium text-[#1a1a1a] hover:bg-[#f8f8f7]"
                                    >
                                      Open instance
                                    </Link>
                                  ) : null}
                                  {key ? (
                                    <span className="rounded border border-[#d3d1c7] bg-[#f8f8f7] px-2 py-1 font-mono text-[10px] text-[#888780]">
                                      key: {key}
                                    </span>
                                  ) : null}
                                  {where ? <span className="text-[10px] text-[#888780]">{where}</span> : null}
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    )}
                  </div>

                  {notUsedRows.length > 0 ? (
                    <div>
                      <div className="mb-2 text-[10px] font-medium uppercase tracking-[0.05em] text-[#888780]">
                        Not used this turn
                      </div>
                      <ul className="space-y-1">
                        {notUsedRows.map((row, idx) => {
                          const mt = String(row.memory_type ?? "");
                          const st = String(row.status ?? "");
                          const summary = typeof row.summary === "string" ? row.summary : "";
                          return (
                            <li key={`${mt}-${idx}`} className="text-[11px] text-[#888780]">
                              <span className="font-medium text-[#1a1a1a]">{prettyMemoryName(mt)}</span>
                              {` · ${st}`}
                              {summary ? ` · ${summary}` : ""}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  ) : null}

                  <details className="rounded-lg border border-[#e8e7e3] bg-[#f8f8f7] px-2.5 py-2">
                    <summary className="cursor-pointer text-[10px] font-medium uppercase tracking-[0.05em] text-[#888780]">
                      Technical meta
                    </summary>
                    <pre className="mt-2 max-h-48 overflow-auto rounded bg-white p-2 font-mono text-[10px] text-[#888780]">
                      {JSON.stringify(inspectMeta, null, 2)}
                    </pre>
                  </details>
                </div>
              )}
            </div>
            <div className="border-t border-[#e8e7e3] bg-[#f8f8f7] px-3.5 py-2 text-[10px] text-[#888780]">
              Layers: {sortedLayers.filter((l) => l.enabled).length}/{sortedLayers.length} enabled ·{" "}
              {sortedLayers.map((l) => prettyMemoryName(l.memory_type)).join(", ") || "—"}
            </div>
          </aside>
        </div>
      </div>
    </div>
  );

}
