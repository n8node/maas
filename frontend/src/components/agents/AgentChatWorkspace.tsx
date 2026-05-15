"use client";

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

function noMatchText(memoryType: string): string {
  const t = memoryType.toLowerCase();
  if (t === "reflective") return "No matching reflective reactions found.";
  if (t === "episodic") return "No matching episodes found.";
  if (t === "wiki") return "No matching wiki segments found.";
  if (t === "rag") return "No matching RAG chunks found.";
  if (t === "working") return "No matching working keys found.";
  if (t === "graph") return "No matching graph entities found.";
  return "No matching records found.";
}

type Props = {
  agent: AgentDTO;
  token: string;
  sortedLayers: AgentLayerDTO[];
  onNavigateTab: (
    tab: "playground" | "chat" | "context" | "snapshots" | "layers" | "health" | "settings",
    opts?: { user_id?: string; session_id?: string },
  ) => void;
};

export function AgentChatWorkspace({ agent, token, sortedLayers, onNavigateTab }: Props) {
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

  const latestAssistantWithMetaId = useCallback((messages: AgentChatMessageDTO[]): number | null => {
    for (let i = messages.length - 1; i >= 0; i--) {
      const m = messages[i];
      if (m.role === "assistant" && m.meta != null && typeof m.meta === "object") {
        return m.id;
      }
    }
    return null;
  }, []);

  const loadChatMessages = useCallback(
    async (cid: string, preferLatest = false) => {
      if (!token || !agentId) return;
      const msgs = await listAgentChatMessages(token, agentId, cid, 300);
      setChatMessages(msgs);
      const latestId = latestAssistantWithMetaId(msgs);
      if (preferLatest) {
        setSelectedAssistantId(latestId);
      }
      return msgs;
    },
    [token, agentId, latestAssistantWithMetaId],
  );

  useEffect(() => {
    setErr(null);
    loadChats().catch(() => setErr("Could not load chats"));
  }, [loadChats]);

  useEffect(() => {
    if (!chatId) return;
    loadChatMessages(chatId, true).catch(() => setErr("Could not load messages"));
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
  const writeRows = useMemo(() => {
    const w = inspectMeta?.writes;
    if (!Array.isArray(w)) return [] as Record<string, unknown>[];
    return w as Record<string, unknown>[];
  }, [inspectMeta]);
  const writeByType = useMemo(() => {
    const m = new Map<string, Record<string, unknown>>();
    for (const w of writeRows) {
      const mt = String(w.memory_type ?? "").toLowerCase();
      if (!mt) continue;
      if (!m.has(mt)) m.set(mt, w);
    }
    return m;
  }, [writeRows]);

  const tokensLlm = typeof inspectMeta?.tokens_llm === "number" ? inspectMeta.tokens_llm : 0;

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
      await loadChatMessages(chatId, true);
      await loadChats();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Send failed");
    } finally {
      setBusy(false);
      setPipelineTick(PIPELINE_STEPS.length);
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
  const turnCount = Math.floor(chatMessages.length / 2);
  const effectiveScopeUser = chatUserScope.trim() || activeChat?.scope_user_id?.trim() || "";

  function pipelineStageState(i: number): "done" | "active" | "queued" {
    if (busy) {
      if (pipelineTick > i) return "done";
      if (pipelineTick === i) return "active";
      return "queued";
    }
    return inspectMeta ? "done" : "queued";
  }

  return (
    <div className="flex min-h-[calc(100vh-52px)] flex-col overflow-hidden bg-[#f3f2ef]">
      <div className="flex h-[52px] shrink-0 items-center border-b border-[#e8e7e3] bg-white">
        <div className="flex h-full min-w-0 items-center gap-2 border-r border-[#e8e7e3] px-5">
          <span className="h-2 w-2 rounded-full bg-[#639922]" />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-medium">{agent.name}</div>
            <div className="truncate text-[11px] text-[#888780]">{sortedLayers.length} layers · weighted</div>
          </div>
        </div>
        <div className="flex h-full items-end px-1">
          {(
            [
              ["playground", "Playground"],
              ["chat", "Chat"],
              ["context", "Context"],
              ["snapshots", "Snapshots"],
              ["layers", "Layers"],
              ["health", "Health"],
              ["settings", "Settings"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => onNavigateTab(id)}
              className={clsx(
                "h-full border-b-2 px-[14px] text-[12px] text-[#5f5e5a]",
                id === "chat" ? "border-b-[#1a1a1a] font-medium text-[#1a1a1a]" : "border-b-transparent",
              )}
            >
              {label}
            </button>
          ))}
        </div>
        <div className="ml-auto flex items-center gap-2 px-4">
          <button
            type="button"
            disabled={!effectiveScopeUser}
            onClick={() =>
              onNavigateTab("context", {
                user_id: effectiveScopeUser,
                session_id: chatId ?? undefined,
              })
            }
            className="rounded-[5px] border border-[#d3d1c7] px-2.5 py-1 text-[11px] text-[#5f5e5a] disabled:opacity-40"
          >
            Context
          </button>
          <button
            type="button"
            disabled={!effectiveScopeUser}
            onClick={() =>
              onNavigateTab("snapshots", {
                user_id: effectiveScopeUser,
                session_id: chatId ?? undefined,
              })
            }
            className="rounded-[5px] border border-[#d3d1c7] px-2.5 py-1 text-[11px] text-[#5f5e5a] disabled:opacity-40"
          >
            Snapshots
          </button>
          <input
            className="h-7 w-[130px] rounded-[8px] border border-[#d3d1c7] bg-[#f8f8f7] px-[9px] font-mono text-[11px]"
            value={chatUserScope}
            onChange={(e) => setChatUserScope(e.target.value)}
            placeholder="scope: user_id"
          />
          <button
            type="button"
            disabled={!chatId || busy}
            onClick={() => void handleClearChat()}
            className="rounded-[5px] border border-[#d3d1c7] px-2.5 py-1 text-[11px] text-[#5f5e5a]"
          >
            Clear thread
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => void copySnippet()}
            className="rounded-[5px] border border-[#1a1a1a] bg-[#1a1a1a] px-2.5 py-1 text-[11px] text-white"
          >
            {snippetOpen ? "Copied" : "API snippet"}
          </button>
        </div>
      </div>

      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-[230px] shrink-0 flex-col border-r border-[#e8e7e3] bg-white">
          <div className="flex items-center justify-between border-b border-[#e8e7e3] px-3 py-3">
            <span className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#888780]">Sessions</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleNewChat()}
              className="rounded-[5px] border border-[#1a1a1a] bg-[#1a1a1a] px-2 py-0.5 text-[10px] text-white"
            >
              + New
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1.5">
            {[...groups.entries()].map(([scopeLabel, rows]) => (
              <div key={scopeLabel}>
                <div className="px-2 py-1.5 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#888780]">
                  {scopeLabel}
                </div>
                {rows.map((c) => (
                  <div
                    key={c.id}
                    className={clsx(
                      "mb-1 rounded-[8px] border px-2.5 py-2",
                      chatId === c.id ? "border-[#e8e7e3] bg-[#f8f8f7]" : "border-transparent hover:bg-[#f8f8f7]",
                    )}
                  >
                    <button type="button" className="w-full text-left" onClick={() => selectChatRow(c)}>
                      <div className="truncate text-[12px] font-medium">{c.title?.trim() || "Untitled chat"}</div>
                      <div className="truncate text-[11px] text-[#888780]">{formatAgentDate(c.updated_at || c.created_at)}</div>
                      <div className="mt-0.5 flex items-center justify-between text-[10px] text-[#888780]">
                        <span>{c.message_count ?? 0} turns</span>
                        <span className="rounded bg-[#f3f2ef] px-1.5 py-px font-mono text-[9px]">{c.scope_user_id || "default"}</span>
                      </div>
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => void handleDeleteChat(c.id)}
                      className="mt-1 text-[10px] text-[#a32d2d]"
                    >
                      delete
                    </button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </aside>

        <section className="flex min-h-0 flex-1 flex-col">
          <div className="flex items-center gap-2 border-b border-[#e8e7e3] bg-white px-4 py-2.5 text-[11px] text-[#888780]">
            <span className="rounded border border-[#e8e7e3] bg-[#f8f8f7] px-2 py-0.5 font-mono">{chatUserScope || "anonymous"}</span>
            <span>·</span>
            <span>{turnCount} turns</span>
            <span>·</span>
            <span>{tokensLlm || "—"} tokens this session</span>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-4">
            {chatMessages.map((m) => (
              <div key={m.id} className={clsx("mb-2 flex max-w-[85%] flex-col gap-1", m.role === "user" ? "ml-auto items-end" : "items-start")}>
                {m.role === "assistant" ? <div className="px-1 text-[10px] font-semibold uppercase tracking-[0.06em] text-[#888780]">Coach Bot</div> : null}
                <button
                  type="button"
                  onClick={() => m.role === "assistant" && setSelectedAssistantId(m.id)}
                  className={clsx(
                    "text-left",
                    m.role === "assistant" ? "cursor-pointer" : "cursor-default",
                  )}
                >
                  <div
                    className={clsx(
                      "rounded-[10px] px-[13px] py-[10px] text-[13px] leading-[1.55]",
                      m.role === "user"
                        ? "rounded-br-[10px] rounded-bl-[10px] rounded-tr-[10px] rounded-tl-[10px] bg-[#1a1a1a] text-white"
                        : "rounded-bl-[2px] border border-[#e8e7e3] bg-white text-[#1a1a1a]",
                    )}
                  >
                    {m.role === "assistant" ? renderRichMessage(m.content, (mt) => setInspectorLayerFocus(mt)) : m.content}
                  </div>
                </button>
                {m.role === "assistant" && metaWrites(m.meta).length > 0 ? (
                  <div className="flex flex-wrap gap-1 px-1">
                    {metaWrites(m.meta).map((w, i) => {
                      const mt = String(w.memory_type ?? "");
                      const badge = layerBadgeSpec(mt);
                      return (
                        <span key={i} className="rounded-[10px] border px-[7px] py-[2px] text-[10px]" style={{ background: badge.bg, color: badge.col }}>
                          {badge.short}
                        </span>
                      );
                    })}
                  </div>
                ) : null}
              </div>
            ))}
          </div>
          <div className="border-t border-[#e8e7e3] bg-white p-3">
            <div className="overflow-hidden rounded-[12px] border border-[#d3d1c7]">
              <div className="flex items-center gap-2 px-3 pt-2">
                <span className="rounded border border-[#e8e7e3] bg-[#f8f8f7] px-2 py-0.5 font-mono text-[10px] text-[#888780]">{chatUserScope || "anonymous"}</span>
              </div>
              <textarea
                className="min-h-[36px] w-full resize-y border-0 px-3 py-2 text-[13px] outline-none"
                placeholder="Message…"
                value={chatInput}
                onChange={(e) => setChatInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    void handleSendChat();
                  }
                }}
              />
              <div className="flex items-center justify-between border-t border-[#e8e7e3] px-3 py-2">
                <span className="text-[10px] text-[#888780]">Ctrl+Enter to send</span>
                <button
                  type="button"
                  disabled={!chatInput.trim() || busy || !chatId}
                  onClick={() => void handleSendChat()}
                  className="rounded-[6px] bg-[#1a1a1a] px-3.5 py-1.5 text-[12px] font-medium text-white disabled:opacity-40"
                >
                  Send
                </button>
              </div>
            </div>
          </div>
        </section>

        <aside className="flex w-[300px] shrink-0 flex-col border-l border-[#e8e7e3] bg-white">
          <div className="border-b border-[#e8e7e3] px-3.5 py-3">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-[#888780]">Memory inspector</div>
            <div className="text-[11px] text-[#888780]">Last turn · how the response was built</div>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-2.5">
            <div className="mb-3">
              <div className="mb-1.5 text-[10px] font-semibold uppercase tracking-[0.05em] text-[#888780]">Pipeline · this turn</div>
              <div className="flex items-center">
                {PIPELINE_STEPS.map((_, i) => {
                  const st = pipelineStageState(i);
                  return (
                    <Fragment key={i}>
                      <div className={clsx("z-[1] flex h-[13px] w-[13px] items-center justify-center rounded-full border text-[7px]", st === "done" ? "border-[#1a1a1a] bg-[#1a1a1a] text-white" : st === "active" ? "border-[#854f0b] bg-[#faeeda]" : "border-[#d3d1c7] bg-white")} />
                      {i < PIPELINE_STEPS.length - 1 ? <div className={clsx("h-px flex-1", st === "done" ? "bg-[#1a1a1a]" : "bg-[#e8e7e3]")} /> : null}
                    </Fragment>
                  );
                })}
              </div>
              <div className="mt-1 flex justify-between">
                {PIPELINE_STEPS.map((s) => <span key={s} className="text-[9px] text-[#888780]">{pipelineStageLabel(s)}</span>)}
              </div>
            </div>
            <div className="mb-3 grid grid-cols-3 gap-1.5">
              <div className="rounded-[6px] border border-[#e8e7e3] bg-[#f8f8f7] px-1 py-1.5 text-center"><div className="text-[14px] font-medium">{lastTurnMs ?? "—"}</div><div className="text-[9px] text-[#888780]">ms total</div></div>
              <div className="rounded-[6px] border border-[#e8e7e3] bg-[#f8f8f7] px-1 py-1.5 text-center"><div className="text-[14px] font-medium">{whyRows.length}</div><div className="text-[9px] text-[#888780]">layers hit</div></div>
              <div className="rounded-[6px] border border-[#e8e7e3] bg-[#f8f8f7] px-1 py-1.5 text-center"><div className="text-[14px] font-medium">{tokensLlm || "—"}</div><div className="text-[9px] text-[#888780]">tokens</div></div>
            </div>

            {layerTraceRows.map((row, idx) => {
              const mt = String(row.memory_type ?? "");
              const badge = layerBadgeSpec(mt);
              const impact = String(row.impact ?? "none");
              const preview = typeof row.evidence_preview === "string" ? row.evidence_preview : "";
              const summary = typeof row.summary === "string" ? row.summary : "";
              const status = String(row.status ?? "");
              const saved = writeByType.get(mt.toLowerCase());
              const savedPreview = typeof saved?.preview === "string" ? String(saved.preview) : "";
              const savedOk = saved ? saved.ok !== false : null;
              return (
                <details key={`${idx}-${mt}`} className="mb-2 overflow-hidden rounded-[8px] border border-[#e8e7e3]" open={idx < 2}>
                  <summary className="flex cursor-pointer items-center gap-2 px-2.5 py-2 text-[12px]">
                    <span className="h-[7px] w-[7px] rounded-full" style={{ background: badge.col }} />
                    <span className="flex-1">{prettyMemoryName(mt)}</span>
                    <span className={clsx("rounded px-1.5 py-0.5 text-[10px]", impact === "high" ? "bg-[#eaf3de] text-[#3b6d11]" : impact === "medium" ? "bg-[#faeeda] text-[#854f0b]" : "bg-[#f8f8f7] text-[#888780]")}>
                      {impactLabel(impact)}
                    </span>
                  </summary>
                  <div className="border-t border-[#e8e7e3] px-2.5 py-2 text-[11px] text-[#5f5e5a]">
                    {status === "ok" || status === "info" ? (
                      <>
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-[#888780]">
                          Used for this answer
                        </div>
                        {summary ? <div className="mb-1 text-[11px] text-[#888780]">{summary}</div> : null}
                        <div>{preview || "Context used, snippet unavailable."}</div>
                      </>
                    ) : (
                      <>
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-[#888780]">
                          Not used for this answer
                        </div>
                        <div>{summary || noMatchText(mt)}</div>
                      </>
                    )}
                    {saved ? (
                      <div className="mt-2 border-t border-[#e8e7e3] pt-2">
                        <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-[#888780]">
                          Saved after this reply
                        </div>
                        <div className={clsx("text-[11px]", savedOk ? "text-[#3b6d11]" : "text-[#a32d2d]")}>
                          {savedOk ? "Saved" : "Failed"}
                        </div>
                        <div className="text-[11px] text-[#5f5e5a]">{savedPreview || "Memory updated."}</div>
                      </div>
                    ) : null}
                  </div>
                </details>
              );
            })}

            <div className="mt-2 rounded-[8px] border border-[#e8e7e3] bg-[#f8f8f7] p-2.5">
              <div className="mb-1 text-[10px] font-semibold uppercase tracking-[0.05em] text-[#888780]">Equivalent API call</div>
              <pre className="overflow-x-auto text-[10px] leading-[1.6] text-[#5f5e5a]">{curlSnippet}</pre>
            </div>
          </div>
        </aside>
      </div>
    </div>
  );

}
