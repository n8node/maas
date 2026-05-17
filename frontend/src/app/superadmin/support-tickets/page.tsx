"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { CircleCheck, MessageCircleMore, RefreshCw, Search, Send, Ticket, X } from "lucide-react";

import { getToken } from "@/lib/token";
import {
  getAdminSupportTicket,
  listAdminSupportTickets,
  patchAdminSupportStatus,
  postAdminSupportMessage,
  type SupportEventDTO,
  type SupportMessageDTO,
  type SupportStatus,
  type SupportTicketDTO,
} from "@/lib/support-api";

function statusClass(status: SupportStatus): string {
  if (status === "open") return "bg-[#e6f1fb] text-[#185fa5]";
  if (status === "pending") return "bg-[#faeeda] text-[#854f0b]";
  if (status === "resolved") return "bg-[#eaf3de] text-[#3b6d11]";
  return "bg-bg2 text-muted";
}

function statusLabel(status: SupportStatus): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

export default function SuperadminSupportTicketsPage() {
  const token = getToken() ?? "";
  const [tickets, setTickets] = useState<SupportTicketDTO[]>([]);
  const [messages, setMessages] = useState<SupportMessageDTO[]>([]);
  const [events, setEvents] = useState<SupportEventDTO[]>([]);
  const [selectedID, setSelectedID] = useState<number | null>(null);
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<"all" | SupportStatus>("all");
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const msgRef = useRef<HTMLDivElement | null>(null);
  const apiBase = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

  const selected = useMemo(() => tickets.find((t) => t.id === selectedID) ?? null, [tickets, selectedID]);
  const done = selected?.status === "resolved" || selected?.status === "closed";

  useEffect(() => {
    if (!token) return;
    setBusy(true);
    setErr(null);
    void listAdminSupportTickets(token, { status, q: search })
      .then((rows) => setTickets(rows))
      .catch((e: unknown) => setErr(e instanceof Error ? e.message : "Could not load tickets"))
      .finally(() => setBusy(false));
  }, [token, search, status]);

  useEffect(() => {
    if (!msgRef.current) return;
    msgRef.current.scrollTop = msgRef.current.scrollHeight;
  }, [messages.length, selectedID]);

  async function openTicket(ticketID: number) {
    if (!token) return;
    setSelectedID(ticketID);
    try {
      const thread = await getAdminSupportTicket(token, ticketID);
      setTickets((prev) => prev.map((row) => (row.id === ticketID ? thread.ticket : row)));
      setMessages(thread.messages);
      setEvents(thread.events ?? []);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load ticket");
    }
  }

  const refreshListSilently = useCallback(async () => {
    if (!token) return;
    try {
      const rows = await listAdminSupportTickets(token, { status, q: search });
      setTickets(rows);
    } catch {
      // silent background refresh failure
    }
  }, [token, status, search]);

  const refreshCurrentTicketSilently = useCallback(
    async (ticketID: number) => {
      if (!token) return;
      try {
        const thread = await getAdminSupportTicket(token, ticketID);
        setTickets((prev) => prev.map((row) => (row.id === ticketID ? thread.ticket : row)));
        setMessages(thread.messages);
        setEvents(thread.events ?? []);
      } catch {
        // silent background refresh failure
      }
    },
    [token],
  );

  useEffect(() => {
    if (!token) return;
    const es = new EventSource(
      `${apiBase}/admin/support/tickets/stream?access_token=${encodeURIComponent(token)}`,
    );
    es.addEventListener("support.ticket", (event) => {
      let payload: { ticket_id?: number } = {};
      try {
        payload = JSON.parse((event as MessageEvent).data) as { ticket_id?: number };
      } catch {
        payload = {};
      }
      void refreshListSilently();
      if (payload.ticket_id && selectedID === payload.ticket_id) {
        void refreshCurrentTicketSilently(payload.ticket_id);
      }
    });
    return () => {
      es.close();
    };
  }, [apiBase, token, selectedID, refreshCurrentTicketSilently, refreshListSilently]);

  async function patchStatus(ticketID: number, next: SupportStatus) {
    if (!token) return;
    setBusy(true);
    try {
      const thread = await patchAdminSupportStatus(token, ticketID, next);
      setTickets((prev) => prev.map((row) => (row.id === ticketID ? thread.ticket : row)));
      setMessages(thread.messages);
      setEvents(thread.events ?? []);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update status");
    } finally {
      setBusy(false);
    }
  }

  async function sendReply() {
    if (!token || !selected || !draft.trim()) return;
    setBusy(true);
    try {
      const thread = await postAdminSupportMessage(token, selected.id, { body: draft.trim() });
      setDraft("");
      setTickets((prev) => prev.map((row) => (row.id === selected.id ? thread.ticket : row)));
      setMessages(thread.messages);
      setEvents(thread.events ?? []);
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not send reply");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex min-h-[calc(100vh-170px)] overflow-hidden rounded-[12px] border border-border bg-bg">
      <aside className="flex w-[320px] shrink-0 flex-col border-r border-border bg-bg">
        <div className="border-b border-border px-4 py-3">
          <div className="mb-2 text-[15px] font-medium text-ink">Support inbox</div>
          <div className="relative">
            <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search ticket, user, message..."
              className="w-full rounded-md border border-border2 bg-white py-1.5 pl-8 pr-2.5 text-[12px] outline-none focus:border-[#185fa5]"
            />
          </div>
        </div>
        <div className="border-b border-border px-3 pt-2">
          {(["all", "open", "pending", "resolved", "closed"] as const).map((row) => (
            <button
              key={row}
              type="button"
              onClick={() => setStatus(row)}
              className={`border-b-2 px-2.5 py-1.5 text-[12px] capitalize ${
                status === row ? "border-ink font-medium text-ink" : "border-transparent text-subtle hover:text-ink"
              }`}
            >
              {row}
            </button>
          ))}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {busy && tickets.length === 0 ? <div className="px-4 py-8 text-center text-[12px] text-subtle">Loading...</div> : null}
          {!busy && tickets.length === 0 ? <div className="px-4 py-8 text-center text-[12px] text-subtle">No tickets</div> : null}
          {tickets.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => void openTicket(row.id)}
              className={`block w-full border-b border-border px-4 py-3 text-left ${selectedID === row.id ? "bg-white" : "hover:bg-bg2"}`}
            >
              <div className="truncate text-[13px] font-medium text-ink">#{row.id} · {row.subject}</div>
              <div className="mt-1 truncate text-[11px] text-subtle">{row.user_email}</div>
              <div className="mt-1 flex items-center justify-between">
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${statusClass(row.status)}`}>
                  {statusLabel(row.status)}
                </span>
                <span className="text-[10px] text-subtle">{new Date(row.updated_at).toLocaleString()}</span>
              </div>
            </button>
          ))}
        </div>
      </aside>

      <section className="flex min-w-0 flex-1 flex-col bg-white">
        {err ? <div className="border-b border-error-border bg-error-bg px-4 py-2 text-[12px] text-error">{err}</div> : null}
        {!selected ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-2 text-subtle">
            <MessageCircleMore className="h-8 w-8" />
            <div className="text-[14px] font-medium">Select a ticket</div>
          </div>
        ) : (
          <>
            <header className="border-b border-border px-5 py-3">
              <div className="mb-2 flex items-start gap-2">
                <h2 className="flex-1 text-[15px] font-medium text-ink">#{selected.id} · {selected.subject}</h2>
                {done ? (
                  <button
                    type="button"
                    onClick={() => void patchStatus(selected.id, "open")}
                    className="inline-flex items-center gap-1 rounded-md border border-border2 px-2.5 py-1 text-[12px] hover:bg-bg2"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    Reopen
                  </button>
                ) : (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void patchStatus(selected.id, "resolved")}
                      className="inline-flex items-center gap-1 rounded-md border border-[#c9e2ab] px-2.5 py-1 text-[12px] text-[#3b6d11] hover:bg-[#eaf3de]"
                    >
                      <CircleCheck className="h-3.5 w-3.5" />
                      Resolve
                    </button>
                    <button
                      type="button"
                      onClick={() => void patchStatus(selected.id, "closed")}
                      className="inline-flex items-center gap-1 rounded-md border border-[#f09595] px-2.5 py-1 text-[12px] text-[#a32d2d] hover:bg-[#fcebeb]"
                    >
                      <X className="h-3.5 w-3.5" />
                      Close
                    </button>
                  </div>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-subtle">
                <span>{selected.user_email}</span>
                <span>·</span>
                <span>{selected.category}</span>
                <span>·</span>
                <span>{selected.priority}</span>
                <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${statusClass(selected.status)}`}>
                  {statusLabel(selected.status)}
                </span>
              </div>
            </header>

            <div ref={msgRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">
              <div className="flex items-center gap-2 text-[11px] text-subtle">
                <div className="h-px flex-1 bg-border" />
                <span className="inline-flex items-center gap-1 rounded-full border border-border bg-bg2 px-2 py-0.5">
                  <Ticket className="h-3 w-3" />
                  Ticket opened
                </span>
                <div className="h-px flex-1 bg-border" />
              </div>
              {messages.map((msg) => {
                const fromUser = msg.sender_type === "user";
                return (
                  <div key={msg.id} className={`flex gap-2.5 ${fromUser ? "" : "flex-row-reverse"}`}>
                    <div className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold ${fromUser ? "bg-[#185fa5] text-white" : "bg-ink text-white"}`}>
                      {fromUser ? "U" : "A"}
                    </div>
                    <div className={`flex max-w-[72%] flex-col gap-1 ${fromUser ? "items-start" : "items-end"}`}>
                      <span className="text-[11px] text-subtle">{msg.sender_name}</span>
                      <div className={`rounded-[12px] border px-3 py-2.5 text-[13px] leading-[1.55] ${fromUser ? "rounded-tl-[4px] border-border bg-bg3 text-ink" : "rounded-tr-[4px] border-transparent bg-ink text-white"}`}>
                        {msg.body}
                      </div>
                      <span className="text-[10px] text-subtle">{new Date(msg.created_at).toLocaleString()}</span>
                    </div>
                  </div>
                );
              })}

              {events.length > 0 ? (
                <div className="rounded-[10px] border border-border bg-bg3 p-3">
                  <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-subtle">Ticket history</div>
                  <div className="space-y-2">
                    {events.map((event) => (
                      <div key={event.id} className="rounded-md border border-border bg-white px-2.5 py-2">
                        <div className="text-[12px] font-medium text-ink">{event.event_type.replaceAll("_", " ")}</div>
                        <div className="text-[11px] text-subtle">
                          {event.actor_name ? `${event.actor_name} · ` : ""}
                          {new Date(event.created_at).toLocaleString()}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>

            {!done ? (
              <div className="border-t border-border px-4 py-3">
                <div className="flex gap-2">
                  <textarea
                    value={draft}
                    onChange={(e) => setDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && !e.shiftKey) {
                        e.preventDefault();
                        void sendReply();
                      }
                    }}
                    placeholder="Write admin reply..."
                    className="min-h-[80px] flex-1 resize-y rounded-md border border-border2 px-3 py-2 text-[13px] outline-none focus:border-[#185fa5]"
                  />
                  <button
                    type="button"
                    onClick={() => void sendReply()}
                    disabled={!draft.trim() || busy}
                    className="inline-flex h-fit items-center gap-1 rounded-md bg-ink px-3 py-2 text-[13px] font-semibold text-bg disabled:opacity-40"
                  >
                    <Send className="h-3.5 w-3.5" />
                    Send
                  </button>
                </div>
              </div>
            ) : null}
          </>
        )}
      </section>
    </div>
  );
}
