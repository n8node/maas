"use client";

import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  CircleCheck,
  Clock3,
  Code2,
  CreditCard,
  HelpCircle,
  MessageCircleMore,
  Paperclip,
  Plus,
  RefreshCw,
  Camera,
  Search,
  Send,
  Ticket,
  Wrench,
  X,
} from "lucide-react";

import { InstancesShell } from "@/components/instances/InstancesShell";
import { meRequest, type MeUser } from "@/lib/api";
import {
  createUserSupportTicket,
  getUserSupportTicket,
  listUserSupportTickets,
  patchUserSupportStatus,
  postUserSupportMessage,
  type SupportCategory,
  type SupportEventDTO,
  type SupportMessageDTO,
  type SupportPriority,
  type SupportStatus,
  type SupportTicketDTO,
} from "@/lib/support-api";
import { clearToken, getToken } from "@/lib/token";

const SUPPORT_READ_STORAGE_PREFIX = "support_ticket_read_v1:";

function supportReadStorageKey(userEmail: string): string {
  return `${SUPPORT_READ_STORAGE_PREFIX}${(userEmail || "").toLowerCase()}`;
}

function markTicketRead(userEmail: string, ticketID: number, seenAtISO: string) {
  if (typeof window === "undefined") return;
  if (!userEmail || !Number.isFinite(ticketID) || ticketID <= 0) return;
  try {
    const key = supportReadStorageKey(userEmail);
    const raw = window.localStorage.getItem(key);
    const map = raw ? (JSON.parse(raw) as Record<string, string>) : {};
    map[String(ticketID)] = seenAtISO;
    window.localStorage.setItem(key, JSON.stringify(map));
    window.dispatchEvent(new Event("support-ticket-read"));
  } catch {
    // ignore localStorage serialization errors
  }
}

function getCategoryLabel(category: SupportCategory): string {
  return (
    {
      billing: "Billing",
      technical: "Technical",
      feature: "Feature",
      general: "General",
    }[category] ?? "General"
  );
}

function getCategoryBadgeClass(category: SupportCategory): string {
  return (
    {
      billing: "bg-[#f5f3ff] text-[#5b21b6]",
      technical: "bg-[#e6f1fb] text-[#185fa5]",
      feature: "bg-[#eaf3de] text-[#3b6d11]",
      general: "bg-bg2 text-muted",
    }[category] ?? "bg-bg2 text-muted"
  );
}

function getStatusLabel(status: SupportStatus): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function getStatusBadgeClass(status: SupportStatus): string {
  return (
    {
      open: "bg-[#e6f1fb] text-[#185fa5]",
      pending: "bg-[#faeeda] text-[#854f0b]",
      resolved: "bg-[#eaf3de] text-[#3b6d11]",
      closed: "bg-bg2 text-muted",
    }[status] ?? "bg-bg2 text-muted"
  );
}

function getPriorityBadgeClass(priority: SupportPriority): string {
  if (priority === "urgent") return "bg-[#fcebeb] text-[#a32d2d]";
  if (priority === "high") return "bg-[#faeeda] text-[#854f0b]";
  return "";
}

export default function NewSupportTicketPage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [tickets, setTickets] = useState<SupportTicketDTO[]>([]);
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | SupportStatus>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [draftMessage, setDraftMessage] = useState("");
  const [messages, setMessages] = useState<SupportMessageDTO[]>([]);
  const [events, setEvents] = useState<SupportEventDTO[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [modalOpen, setModalOpen] = useState(false);
  const [newSubject, setNewSubject] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newPriority, setNewPriority] = useState<SupportPriority>("normal");
  const [selectedCategory, setSelectedCategory] = useState<SupportCategory>("technical");
  const [requestedTicketID, setRequestedTicketID] = useState<number | null>(null);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const apiBase = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    meRequest(token)
      .then(setUser)
      .catch(() => {
        clearToken();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    if (!loading && !user && !getToken()) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  useEffect(() => {
    if (!token || !user) return;
    setBusy(true);
    setError(null);
    void listUserSupportTickets(token, { status: statusFilter, q: searchQuery })
      .then((rows) => setTickets(rows))
      .catch((err: unknown) => setError(err instanceof Error ? err.message : "Could not load tickets"))
      .finally(() => setBusy(false));
  }, [token, user, statusFilter, searchQuery]);

  useEffect(() => {
    if (typeof window === "undefined") return;
    const rawTicketID = new URLSearchParams(window.location.search).get("ticket");
    const ticketID = Number(rawTicketID);
    if (!rawTicketID || !Number.isFinite(ticketID) || ticketID <= 0) {
      setRequestedTicketID(null);
      return;
    }
    setRequestedTicketID(ticketID);
  }, []);

  function logout() {
    clearToken();
    router.replace("/login");
  }

  const currentTicket = useMemo(
    () => tickets.find((ticket) => ticket.id === currentId) ?? null,
    [currentId, tickets],
  );

  useEffect(() => {
    if (!messagesContainerRef.current) return;
    messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
  }, [currentId, messages.length]);

  const openTicket = useCallback(async (ticketId: number) => {
    if (!token) return;
    setCurrentId(ticketId);
    setDraftMessage("");
    try {
      const thread = await getUserSupportTicket(token, ticketId);
      setMessages(thread.messages);
      setEvents(thread.events ?? []);
      setTickets((prev) => prev.map((ticket) => (ticket.id === ticketId ? thread.ticket : ticket)));
      if (thread.messages.length > 0 && thread.messages[thread.messages.length - 1]?.sender_type === "admin" && user?.email) {
        markTicketRead(user.email, thread.ticket.id, thread.ticket.last_message_at);
      }
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not load ticket");
    }
  }, [token, user?.email]);

  useEffect(() => {
    if (!requestedTicketID) return;
    if (tickets.length === 0) return;
    if (currentId === requestedTicketID) return;
    if (!tickets.some((ticket) => ticket.id === requestedTicketID)) return;
    void openTicket(requestedTicketID);
  }, [requestedTicketID, tickets, currentId, openTicket]);

  const refreshListSilently = useCallback(async () => {
    if (!token || !user) return;
    try {
      const rows = await listUserSupportTickets(token, { status: statusFilter, q: searchQuery });
      setTickets(rows);
    } catch {
      // silent background refresh failure
    }
  }, [token, user, statusFilter, searchQuery]);

  const refreshCurrentTicketSilently = useCallback(
    async (ticketId: number) => {
      if (!token) return;
      try {
        const thread = await getUserSupportTicket(token, ticketId);
        setMessages(thread.messages);
        setEvents(thread.events ?? []);
        setTickets((prev) => prev.map((ticket) => (ticket.id === ticketId ? thread.ticket : ticket)));
      if (thread.messages.length > 0 && thread.messages[thread.messages.length - 1]?.sender_type === "admin" && user?.email) {
        markTicketRead(user.email, thread.ticket.id, thread.ticket.last_message_at);
      }
      } catch {
        // silent background refresh failure
      }
    },
    [token, user?.email],
  );

  useEffect(() => {
    if (!token || !user) return;
    const es = new EventSource(
      `${apiBase}/support/tickets/stream?access_token=${encodeURIComponent(token)}`,
    );
    es.addEventListener("support.ticket", (event) => {
      let payload: { ticket_id?: number } = {};
      try {
        payload = JSON.parse((event as MessageEvent).data) as { ticket_id?: number };
      } catch {
        payload = {};
      }
      void refreshListSilently();
      if (payload.ticket_id && currentId === payload.ticket_id) {
        void refreshCurrentTicketSilently(payload.ticket_id);
      }
    });
    return () => {
      es.close();
    };
  }, [apiBase, token, user, currentId, refreshCurrentTicketSilently, refreshListSilently]);

  async function updateTicketStatus(ticketId: number, status: SupportStatus) {
    if (!token) return;
    setBusy(true);
    try {
      const thread = await patchUserSupportStatus(token, ticketId, status);
      setMessages(thread.messages);
      setEvents(thread.events ?? []);
      setTickets((prev) => prev.map((ticket) => (ticket.id === ticketId ? thread.ticket : ticket)));
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not update status");
    } finally {
      setBusy(false);
    }
  }

  async function sendMessage() {
    if (!token) return;
    if (!currentTicket) return;
    const text = draftMessage.trim();
    if (!text) return;
    setBusy(true);
    try {
      const thread = await postUserSupportMessage(token, currentTicket.id, { body: text });
      setMessages(thread.messages);
      setEvents(thread.events ?? []);
      setTickets((prev) => prev.map((ticket) => (ticket.id === currentTicket.id ? thread.ticket : ticket)));
      setDraftMessage("");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not send message");
    } finally {
      setBusy(false);
    }
  }

  async function createTicket() {
    if (!token) return;
    const subject = newSubject.trim();
    const description = newDescription.trim();
    if (!subject) return;
    if (!description) return;
    setBusy(true);
    try {
      const thread = await createUserSupportTicket(token, {
        subject,
        category: selectedCategory,
        priority: newPriority,
        description,
      });
      setTickets((prev) => [thread.ticket, ...prev.filter((row) => row.id !== thread.ticket.id)]);
      setCurrentId(thread.ticket.id);
      setMessages(thread.messages);
      setEvents(thread.events ?? []);
      setModalOpen(false);
      setNewSubject("");
      setNewDescription("");
      setNewPriority("normal");
      setSelectedCategory("technical");
      setDraftMessage("");
      setError(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not create ticket");
    } finally {
      setBusy(false);
    }
  }

  const ticketIsDone = currentTicket?.status === "resolved" || currentTicket?.status === "closed";

  function eventLabel(event: SupportEventDTO): string {
    switch (event.event_type) {
      case "ticket_created":
        return "Ticket created";
      case "status_changed":
        return "Status changed";
      case "message_from_user":
        return "User message sent";
      case "message_from_admin":
        return "Admin reply sent";
      case "message_from_telegram":
        return "Message received from Telegram";
      case "telegram_topic_created":
        return "Telegram topic created";
      case "telegram_topic_closed":
        return "Telegram topic closed";
      case "telegram_topic_reopened":
        return "Telegram topic reopened";
      case "telegram_topic_recreated":
        return "Telegram topic recreated";
      case "telegram_topic_reopen_fallback_created":
        return "Telegram topic recreated (fallback)";
      default:
        return event.event_type;
    }
  }

  if (loading || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3">
        <p className="text-sm text-muted">Loading…</p>
      </main>
    );
  }

  return (
    <InstancesShell user={user} onLogout={logout} title="Support">
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <aside className="flex w-[320px] shrink-0 flex-col border-r border-border bg-bg">
          <div className="border-b border-border px-4 pb-3 pt-4">
            <div className="mb-2.5 flex items-center justify-between gap-2">
              <span className="text-[15px] font-medium text-ink">Support</span>
              <button
                type="button"
                onClick={() => setModalOpen(true)}
                className="inline-flex items-center gap-1 rounded-md bg-ink px-2.5 py-1.5 text-[12px] font-semibold text-bg hover:opacity-90"
              >
                <Plus className="h-3.5 w-3.5" />
                New ticket
              </button>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-subtle" />
              <input
                type="text"
                value={searchQuery}
                onChange={(event) => setSearchQuery(event.target.value)}
                placeholder="Search tickets..."
                className="w-full rounded-md border border-border2 bg-white py-1.5 pl-8 pr-2.5 text-[13px] text-ink outline-none placeholder:text-subtle focus:border-[#185fa5]"
              />
            </div>
          </div>

          <div className="border-b border-border px-3 pt-2">
            <div className="flex items-center gap-1">
              {(["all", "open", "pending", "resolved"] as const).map((filter) => (
                <button
                  key={filter}
                  type="button"
                  onClick={() => setStatusFilter(filter)}
                  className={`border-b-2 px-2.5 py-1.5 text-[12px] capitalize ${
                    statusFilter === filter
                      ? "border-ink font-medium text-ink"
                      : "border-transparent text-subtle hover:text-ink"
                  }`}
                >
                  {filter}
                </button>
              ))}
            </div>
          </div>

          <div className="min-h-0 flex-1 overflow-y-auto">
            {busy && tickets.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13px] text-subtle">Loading tickets...</div>
            ) : tickets.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13px] text-subtle">No tickets found</div>
            ) : (
              tickets.map((ticket) => {
                const lastMessage = ticket.last_message_text ?? "";
                const preview = lastMessage.length > 52 ? `${lastMessage.slice(0, 52)}...` : lastMessage;
                return (
                  <button
                    key={ticket.id}
                    type="button"
                    onClick={() => openTicket(ticket.id)}
                    className={`block w-full border-b border-border px-4 py-3 text-left transition hover:bg-bg2 ${
                      ticket.id === currentId ? "bg-white" : "bg-transparent"
                    }`}
                  >
                    <div className="mb-1.5 flex items-start gap-2">
                      <span className="line-clamp-2 flex-1 text-[13px] font-medium text-ink">{ticket.subject}</span>
                    </div>
                    <div className="mb-1.5 flex items-center gap-1.5 overflow-hidden">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${getCategoryBadgeClass(ticket.category)}`}>
                        {getCategoryLabel(ticket.category)}
                      </span>
                      <span className="truncate text-[12px] text-subtle">{preview}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-subtle">{new Date(ticket.updated_at).toLocaleString()}</span>
                      <div className="flex items-center gap-1">
                        {ticket.priority !== "normal" ? (
                          <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${getPriorityBadgeClass(ticket.priority)}`}>
                            {ticket.priority === "urgent" ? "Urgent" : "High"}
                          </span>
                        ) : null}
                        <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${getStatusBadgeClass(ticket.status)}`}>
                          {getStatusLabel(ticket.status)}
                        </span>
                      </div>
                    </div>
                  </button>
                );
              })
            )}
          </div>
        </aside>

        <section className="flex min-w-0 flex-1 flex-col bg-white">
          {error ? <div className="border-b border-error-border bg-error-bg px-4 py-2 text-[12px] text-error">{error}</div> : null}
          {!currentTicket ? (
            <div className="flex flex-1 flex-col items-center justify-center gap-2 text-subtle">
              <MessageCircleMore className="h-8 w-8" />
              <div className="text-[14px] font-medium text-muted">Select a ticket</div>
              <div className="text-[13px]">Or create a new one to get help</div>
            </div>
          ) : (
            <>
              <header className="border-b border-border px-5 pb-3 pt-4">
                <div className="mb-2 flex items-start gap-2">
                  <h2 className="flex-1 text-[15px] font-medium leading-[1.3] text-ink">{currentTicket.subject}</h2>
                  <div className="flex items-center gap-1.5">
                    {ticketIsDone ? (
                      <button
                        type="button"
                        onClick={() => updateTicketStatus(currentTicket.id, "open")}
                        className="inline-flex items-center gap-1 rounded-md border border-border2 px-2.5 py-1 text-[12px] font-medium text-muted hover:bg-bg2 hover:text-ink"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Reopen
                      </button>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => updateTicketStatus(currentTicket.id, "resolved")}
                          className="inline-flex items-center gap-1 rounded-md border border-[#c9e2ab] px-2.5 py-1 text-[12px] font-medium text-[#3b6d11] hover:bg-[#eaf3de]"
                        >
                          <CircleCheck className="h-3.5 w-3.5" />
                          Resolve
                        </button>
                        <button
                          type="button"
                          onClick={() => updateTicketStatus(currentTicket.id, "closed")}
                          className="inline-flex items-center gap-1 rounded-md border border-[#f09595] px-2.5 py-1 text-[12px] font-medium text-[#a32d2d] hover:bg-[#fcebeb]"
                        >
                          <X className="h-3.5 w-3.5" />
                          Close
                        </button>
                      </>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className="font-mono text-[11px] text-subtle">#{currentTicket.id}</span>
                  <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${getStatusBadgeClass(currentTicket.status)}`}>
                    {getStatusLabel(currentTicket.status)}
                  </span>
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${getCategoryBadgeClass(currentTicket.category)}`}>
                    {getCategoryLabel(currentTicket.category)}
                  </span>
                  {currentTicket.priority !== "normal" ? (
                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${getPriorityBadgeClass(currentTicket.priority)}`}>
                      {currentTicket.priority === "urgent" ? "Urgent" : "High"}
                    </span>
                  ) : null}
                  <span className="ml-auto text-[11px] text-subtle">Opened {new Date(currentTicket.created_at).toLocaleString()}</span>
                </div>
              </header>

              <div ref={messagesContainerRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">
                <div className="flex items-center gap-2 text-[11px] text-subtle">
                  <div className="h-px flex-1 bg-border" />
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-bg2 px-2.5 py-0.5">
                    <Ticket className="h-3 w-3" />
                      Ticket opened · {new Date(currentTicket.created_at).toLocaleString()}
                  </span>
                  <div className="h-px flex-1 bg-border" />
                </div>

                {messages.map((message) => {
                  const fromUser = message.sender_type === "user";
                  return (
                    <div key={message.id} className={`flex gap-2.5 ${fromUser ? "flex-row-reverse" : ""}`}>
                      <div
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                          fromUser ? "bg-[#185fa5] text-white" : "bg-ink text-white"
                        }`}
                      >
                        {fromUser ? "YOU" : "SUP"}
                      </div>
                      <div className={`flex max-w-[72%] flex-col gap-1 ${fromUser ? "items-end" : "items-start"}`}>
                        <span className="text-[11px] text-subtle">{message.sender_name}</span>
                        <div
                          className={`rounded-[12px] border px-3 py-2.5 text-[13px] leading-[1.55] ${
                            fromUser
                              ? "rounded-tr-[4px] border-transparent bg-ink text-white"
                              : "rounded-tl-[4px] border-border bg-bg3 text-ink"
                          }`}
                        >
                          {message.body}
                        </div>
                        <span className="text-[10px] text-subtle">{new Date(message.created_at).toLocaleString()}</span>
                      </div>
                    </div>
                  );
                })}

                {ticketIsDone ? (
                  <div className="flex items-center gap-2 text-[11px] text-subtle">
                    <div className="h-px flex-1 bg-border" />
                    <span className="inline-flex items-center gap-1 rounded-full border border-border bg-[#eaf3de] px-2.5 py-0.5 text-[#3b6d11]">
                      <CircleCheck className="h-3 w-3" />
                      Ticket {currentTicket.status}
                    </span>
                    <div className="h-px flex-1 bg-border" />
                  </div>
                ) : null}

                {events.length > 0 ? (
                  <div className="rounded-[10px] border border-border bg-bg3 p-3">
                    <div className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-subtle">Ticket history</div>
                    <div className="space-y-2">
                      {events.map((event) => (
                        <div key={event.id} className="rounded-md border border-border bg-white px-2.5 py-2">
                          <div className="text-[12px] font-medium text-ink">{eventLabel(event)}</div>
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

              {ticketIsDone ? (
                <div className="border-t border-border px-4 py-3">
                  <div className="flex justify-center">
                    <button
                      type="button"
                      onClick={() => updateTicketStatus(currentTicket.id, "open")}
                      className="inline-flex items-center gap-1 rounded-md border border-border2 px-3 py-1.5 text-[12px] font-medium text-muted hover:bg-bg2 hover:text-ink"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Reopen ticket
                    </button>
                  </div>
                </div>
              ) : (
                <div className="border-t border-border px-4 pb-3.5 pt-3">
                  <div className="overflow-hidden rounded-[10px] border border-border2 focus-within:border-[#185fa5]">
                    <textarea
                      value={draftMessage}
                      onChange={(event) => setDraftMessage(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter" && !event.shiftKey) {
                          event.preventDefault();
                          sendMessage();
                        }
                      }}
                      placeholder="Write a message..."
                      className="min-h-[72px] max-h-[150px] w-full resize-y border-none bg-white px-3.5 pb-1.5 pt-2.5 text-[13px] leading-[1.5] text-ink outline-none placeholder:text-subtle"
                    />
                    <div className="flex items-center gap-2 bg-white px-2.5 pb-2.5 pt-1.5">
                      <div className="flex flex-1 items-center gap-0.5">
                        <button type="button" className="rounded-md p-1.5 text-subtle hover:bg-bg2 hover:text-muted" title="Attach file">
                          <Paperclip className="h-4 w-4" />
                        </button>
                        <button type="button" className="rounded-md p-1.5 text-subtle hover:bg-bg2 hover:text-muted" title="Screenshot">
                          <Camera className="h-4 w-4" />
                        </button>
                        <button type="button" className="rounded-md p-1.5 text-subtle hover:bg-bg2 hover:text-muted" title="Code block">
                          <Code2 className="h-4 w-4" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={sendMessage}
                        disabled={!draftMessage.trim() || busy}
                        className="inline-flex items-center gap-1 rounded-md bg-ink px-3 py-1.5 text-[13px] font-semibold text-bg disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <Send className="h-3.5 w-3.5" />
                        Send
                      </button>
                    </div>
                  </div>
                  <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-subtle">
                    <Clock3 className="h-3.5 w-3.5" />
                    Typical response: under 2 hours · Enter to send
                  </div>
                </div>
              )}
            </>
          )}
        </section>
      </div>

      {modalOpen ? (
        <div
          role="button"
          tabIndex={0}
          onClick={(event) => {
            if (event.target === event.currentTarget) {
              setModalOpen(false);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") setModalOpen(false);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-3"
        >
          <div
            className="w-full max-w-[480px] rounded-[10px] border border-border2 bg-white px-6 pb-6 pt-5"
            onClick={(event) => event.stopPropagation()}
          >
            <div className="mb-4 flex items-center justify-between">
              <span className="text-[16px] font-medium text-ink">New support ticket</span>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="inline-flex h-7 w-7 items-center justify-center rounded-md text-muted hover:bg-bg2"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="mb-3.5">
              <label className="mb-1.5 block text-[12px] font-semibold text-muted">Category</label>
              <div className="grid grid-cols-2 gap-2">
                {([
                  {
                    key: "technical",
                    title: "Technical",
                    desc: "Bugs, errors, API",
                    icon: <Wrench className="h-4 w-4 text-[#185fa5]" />,
                  },
                  {
                    key: "billing",
                    title: "Billing",
                    desc: "Plans, payments",
                    icon: <CreditCard className="h-4 w-4 text-[#5b21b6]" />,
                  },
                  {
                    key: "feature",
                    title: "Feature request",
                    desc: "Ideas, suggestions",
                    icon: <Plus className="h-4 w-4 text-[#3b6d11]" />,
                  },
                  {
                    key: "general",
                    title: "General",
                    desc: "Other questions",
                    icon: <HelpCircle className="h-4 w-4 text-subtle" />,
                  },
                ] as const).map((category) => {
                  const isSelected = selectedCategory === category.key;
                  return (
                    <button
                      key={category.key}
                      type="button"
                      onClick={() => setSelectedCategory(category.key)}
                      className={`flex items-center gap-2 rounded-md border px-2.5 py-2 text-left ${
                        isSelected ? "border-[#b5d4f4] bg-[#e6f1fb]" : "border-border2 hover:bg-bg2"
                      }`}
                    >
                      {category.icon}
                      <span className="min-w-0">
                        <span className="block text-[12px] font-medium text-ink">{category.title}</span>
                        <span className="block truncate text-[11px] text-subtle">{category.desc}</span>
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="mb-3.5">
              <label htmlFor="new-ticket-subject" className="mb-1.5 block text-[12px] font-semibold text-muted">
                Subject
              </label>
              <input
                id="new-ticket-subject"
                type="text"
                value={newSubject}
                onChange={(event) => setNewSubject(event.target.value)}
                placeholder="Briefly describe the issue..."
                className="w-full rounded-md border border-border2 bg-white px-2.5 py-2 text-[13px] text-ink outline-none placeholder:text-subtle focus:border-[#185fa5]"
              />
            </div>

            <div className="mb-3.5">
              <label htmlFor="new-ticket-priority" className="mb-1.5 block text-[12px] font-semibold text-muted">
                Priority
              </label>
              <select
                id="new-ticket-priority"
                value={newPriority}
                onChange={(event) => setNewPriority(event.target.value as SupportPriority)}
                className="w-full rounded-md border border-border2 bg-white px-2.5 py-2 text-[13px] text-ink outline-none focus:border-[#185fa5]"
              >
                <option value="normal">Normal</option>
                <option value="high">High</option>
                <option value="urgent">Urgent</option>
              </select>
            </div>

            <div className="mb-4">
              <label htmlFor="new-ticket-description" className="mb-1.5 block text-[12px] font-semibold text-muted">
                Description
              </label>
              <textarea
                id="new-ticket-description"
                value={newDescription}
                onChange={(event) => setNewDescription(event.target.value)}
                placeholder="Describe what happened, what you expected, and steps to reproduce..."
                className="min-h-[90px] w-full resize-y rounded-md border border-border2 bg-white px-2.5 py-2 text-[13px] leading-[1.5] text-ink outline-none placeholder:text-subtle focus:border-[#185fa5]"
              />
            </div>

            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="rounded-md border border-border2 px-3.5 py-1.5 text-[13px] text-muted hover:bg-bg2"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={createTicket}
                disabled={busy}
                className="rounded-md bg-ink px-4 py-1.5 text-[13px] font-semibold text-bg hover:opacity-90 disabled:cursor-not-allowed disabled:opacity-50"
              >
                Submit ticket
              </button>
            </div>
          </div>
      </div>
      ) : null}
    </InstancesShell>
  );
}
