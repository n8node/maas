"use client";

import { useRouter } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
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
  Screenshot,
  Search,
  Send,
  Ticket,
  ToolCase,
  X,
} from "lucide-react";

import { InstancesShell } from "@/components/instances/InstancesShell";
import { meRequest, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

type TicketStatus = "open" | "pending" | "resolved" | "closed";
type TicketCategory = "billing" | "technical" | "feature" | "general";
type TicketPriority = "normal" | "high" | "urgent";
type Sender = "S" | "U";

type TicketMessage = {
  from: Sender;
  text: string;
  time: string;
  pending?: boolean;
};

type SupportTicket = {
  id: number;
  subject: string;
  cat: TicketCategory;
  status: TicketStatus;
  unread: boolean;
  priority: TicketPriority;
  created: string;
  updated: string;
  msgs: TicketMessage[];
};

const INITIAL_TICKETS: SupportTicket[] = [
  {
    id: 1042,
    subject: "Wiki concept extraction is duplicating entries",
    cat: "technical",
    status: "open",
    unread: true,
    priority: "high",
    created: "10 min ago",
    updated: "10 min ago",
    msgs: [
      {
        from: "S",
        text: "Hello! Thanks for reaching out. Could you share the instance ID and an example of the duplicate entry you are seeing?",
        time: "10 min ago",
      },
      {
        from: "U",
        text: 'Sure, instance is inst_abc123. After ingesting a 40-page PDF the concept "user authentication" appears 3 times with different confidence scores. This breaks my graph queries.',
        time: "8 min ago",
      },
      {
        from: "S",
        text: "Got it. This looks like an edge case with Phase 0 Gardener proposals when the same concept appears in very distinct sections of a large document. A manual gardener run usually fixes it. I will escalate to engineering and follow up. Would you like me to run a repair on your instance in the meantime?",
        time: "5 min ago",
      },
    ],
  },
  {
    id: 1041,
    subject: "How does FIFO billing work for token packs?",
    cat: "billing",
    status: "pending",
    unread: false,
    priority: "normal",
    created: "2h ago",
    updated: "1h ago",
    msgs: [
      {
        from: "U",
        text: "I bought a token pack last week but I am not sure which tokens get spent first — the subscription ones or the pack?",
        time: "2h ago",
      },
      {
        from: "S",
        text: "Great question! The system uses FIFO ordering. Your monthly subscription tokens are always spent first. Only once those are fully consumed does the system draw from purchased token packs. You can see a real-time breakdown on the Billing page.",
        time: "1h ago",
      },
      {
        from: "U",
        text: "That makes sense, thanks! One follow-up — do purchased packs expire?",
        time: "55 min ago",
      },
      {
        from: "S",
        text: "Checking on this and will get back to you shortly.",
        time: "50 min ago",
        pending: true,
      },
    ],
  },
  {
    id: 1039,
    subject: "MCP server connection drops after 30 minutes",
    cat: "technical",
    status: "open",
    unread: false,
    priority: "high",
    created: "1 day ago",
    updated: "3h ago",
    msgs: [
      {
        from: "U",
        text: "The Claude Desktop MCP connection disconnects exactly after 30 minutes and requires a manual restart. Happens every single time.",
        time: "1 day ago",
      },
      {
        from: "S",
        text: "Thanks for the detailed report. This is likely a keep-alive timeout issue on the SSE connection. Can you share your MCP server config and Node.js version?",
        time: "23h ago",
      },
      {
        from: "U",
        text: 'Node 20.11.0. Config: { "timeout": 0, "keepAlive": true }. Still drops at the 30 min mark.',
        time: "22h ago",
      },
      {
        from: "S",
        text: "We reproduced this internally. It is related to how Nginx proxies the SSE connection — patch is in review. Expected fix is in the next release within 48h. I will update this ticket when it ships.",
        time: "3h ago",
      },
    ],
  },
  {
    id: 1037,
    subject: "Feature request: batch delete for RAG chunks",
    cat: "feature",
    status: "pending",
    unread: false,
    priority: "normal",
    created: "2 days ago",
    updated: "1 day ago",
    msgs: [
      {
        from: "U",
        text: "Would love a way to delete RAG chunks in bulk by source ID or metadata tag. We ingest versioned documents and need to clean up old versions regularly.",
        time: "2 days ago",
      },
      {
        from: "S",
        text: "This is a great idea — several users have requested something similar. I have added it to the product backlog with your use case. We are planning a bulk operations API for Q3. I will tag you when it is officially on the roadmap.",
        time: "1 day ago",
      },
    ],
  },
  {
    id: 1033,
    subject: "Can one API key be used across multiple projects?",
    cat: "general",
    status: "resolved",
    unread: false,
    priority: "normal",
    created: "4 days ago",
    updated: "4 days ago",
    msgs: [
      {
        from: "U",
        text: "Do API keys have project scope or are they account-wide? I want to use one key for both staging and production environments.",
        time: "4 days ago",
      },
      {
        from: "S",
        text: "API keys are account-wide. For isolating staging vs production we recommend creating separate instances and using instance IDs in request params rather than different keys. That gives you isolation without key management overhead.",
        time: "4 days ago",
      },
      {
        from: "U",
        text: "Perfect, exactly what I needed. Thanks!",
        time: "4 days ago",
      },
      {
        from: "S",
        text: "Happy to help! Marking this as resolved. Feel free to open a new ticket anytime.",
        time: "4 days ago",
      },
    ],
  },
  {
    id: 1028,
    subject: "Webhook deliveries failing with 403 error",
    cat: "technical",
    status: "resolved",
    unread: false,
    priority: "normal",
    created: "6 days ago",
    updated: "5 days ago",
    msgs: [
      {
        from: "U",
        text: "All webhook deliveries are returning 403 from our endpoint. The HMAC signature validation keeps failing even though the secret is correct.",
        time: "6 days ago",
      },
      {
        from: "S",
        text: "The HMAC signature is computed over the raw request body bytes. A very common issue is validating against a re-serialized version of the JSON. Make sure you validate the raw body, not a parsed-and-re-encoded version.",
        time: "6 days ago",
      },
      {
        from: "U",
        text: "That was exactly it — we were parsing then re-encoding. All fixed now!",
        time: "5 days ago",
      },
    ],
  },
];

const AUTO_REPLIES = [
  "Thanks for the update! I will look into this and get back to you shortly.",
  "Got it, that context is helpful. Give me a moment to check with the team.",
  "Understood — I will follow up once I have more information for you.",
  "Thanks! I have noted this and will update the ticket as soon as I have an answer.",
];

function getCategoryLabel(category: TicketCategory): string {
  return (
    {
      billing: "Billing",
      technical: "Technical",
      feature: "Feature",
      general: "General",
    }[category] ?? "General"
  );
}

function getCategoryBadgeClass(category: TicketCategory): string {
  return (
    {
      billing: "bg-[#f5f3ff] text-[#5b21b6]",
      technical: "bg-[#e6f1fb] text-[#185fa5]",
      feature: "bg-[#eaf3de] text-[#3b6d11]",
      general: "bg-bg2 text-muted",
    }[category] ?? "bg-bg2 text-muted"
  );
}

function getStatusLabel(status: TicketStatus): string {
  return status.charAt(0).toUpperCase() + status.slice(1);
}

function getStatusBadgeClass(status: TicketStatus): string {
  return (
    {
      open: "bg-[#e6f1fb] text-[#185fa5]",
      pending: "bg-[#faeeda] text-[#854f0b]",
      resolved: "bg-[#eaf3de] text-[#3b6d11]",
      closed: "bg-bg2 text-muted",
    }[status] ?? "bg-bg2 text-muted"
  );
}

function getPriorityBadgeClass(priority: TicketPriority): string {
  if (priority === "urgent") return "bg-[#fcebeb] text-[#a32d2d]";
  if (priority === "high") return "bg-[#faeeda] text-[#854f0b]";
  return "";
}

export default function NewSupportTicketPage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [tickets, setTickets] = useState<SupportTicket[]>(INITIAL_TICKETS);
  const [currentId, setCurrentId] = useState<number | null>(null);
  const [statusFilter, setStatusFilter] = useState<"all" | TicketStatus>("all");
  const [searchQuery, setSearchQuery] = useState("");
  const [draftMessage, setDraftMessage] = useState("");

  const [modalOpen, setModalOpen] = useState(false);
  const [newSubject, setNewSubject] = useState("");
  const [newDescription, setNewDescription] = useState("");
  const [newPriority, setNewPriority] = useState<TicketPriority>("normal");
  const [selectedCategory, setSelectedCategory] = useState<TicketCategory>("technical");

  const [nextTicketNumber, setNextTicketNumber] = useState(1042);
  const pendingTimersRef = useRef<number[]>([]);
  const messagesContainerRef = useRef<HTMLDivElement | null>(null);
  const messageInputRef = useRef<HTMLTextAreaElement | null>(null);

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

  function logout() {
    clearToken();
    router.replace("/login");
  }

  const filteredTickets = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    return tickets.filter((ticket) => {
      const statusMatches = statusFilter === "all" || ticket.status === statusFilter;
      const queryMatches =
        query.length === 0 || ticket.subject.toLowerCase().includes(query) || String(ticket.id).includes(query);
      return statusMatches && queryMatches;
    });
  }, [searchQuery, statusFilter, tickets]);

  const currentTicket = useMemo(
    () => tickets.find((ticket) => ticket.id === currentId) ?? null,
    [currentId, tickets],
  );

  useEffect(() => {
    if (!messagesContainerRef.current) return;
    messagesContainerRef.current.scrollTop = messagesContainerRef.current.scrollHeight;
  }, [currentId, currentTicket?.msgs.length]);

  useEffect(() => {
    const timers = pendingTimersRef.current;
    return () => {
      timers.forEach((timer) => window.clearTimeout(timer));
    };
  }, []);

  function openTicket(ticketId: number) {
    setCurrentId(ticketId);
    setDraftMessage("");
    setTickets((prev) => prev.map((ticket) => (ticket.id === ticketId ? { ...ticket, unread: false } : ticket)));
  }

  function updateTicketStatus(ticketId: number, status: TicketStatus) {
    setTickets((prev) =>
      prev.map((ticket) => (ticket.id === ticketId ? { ...ticket, status, updated: "just now" } : ticket)),
    );
  }

  function sendMessage() {
    if (!currentTicket) return;
    const text = draftMessage.trim();
    if (!text) return;

    const ticketId = currentTicket.id;
    const userMessage: TicketMessage = { from: "U", text, time: "just now" };
    setDraftMessage("");

    setTickets((prev) =>
      prev.map((ticket) =>
        ticket.id === ticketId
          ? {
              ...ticket,
              updated: "just now",
              msgs: [...ticket.msgs, userMessage],
            }
          : ticket,
      ),
    );

    const timer = window.setTimeout(() => {
      const supportReply: TicketMessage = {
        from: "S",
        text: AUTO_REPLIES[Math.floor(Math.random() * AUTO_REPLIES.length)] ?? AUTO_REPLIES[0],
        time: "just now",
      };
      setTickets((prev) =>
        prev.map((ticket) =>
          ticket.id === ticketId
            ? {
                ...ticket,
                updated: "just now",
                msgs: [...ticket.msgs, supportReply],
              }
            : ticket,
        ),
      );
    }, 1600);

    pendingTimersRef.current.push(timer);
  }

  function createTicket() {
    const subject = newSubject.trim();
    const description = newDescription.trim();
    if (!subject) return;
    if (!description) return;

    const newId = nextTicketNumber + 1;
    const createdTicket: SupportTicket = {
      id: newId,
      subject,
      cat: selectedCategory,
      status: "open",
      unread: false,
      priority: newPriority,
      created: "just now",
      updated: "just now",
      msgs: [
        { from: "U", text: description, time: "just now" },
        {
          from: "S",
          text: "Thanks for reaching out! We have received your ticket and will respond within 2 hours. Feel free to add any additional details here.",
          time: "just now",
        },
      ],
    };

    setNextTicketNumber(newId);
    setTickets((prev) => [createdTicket, ...prev]);
    setCurrentId(newId);
    setModalOpen(false);
    setNewSubject("");
    setNewDescription("");
    setNewPriority("normal");
    setSelectedCategory("technical");
    setDraftMessage("");
  }

  const ticketIsDone = currentTicket?.status === "resolved" || currentTicket?.status === "closed";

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
            {filteredTickets.length === 0 ? (
              <div className="px-4 py-8 text-center text-[13px] text-subtle">No tickets found</div>
            ) : (
              filteredTickets.map((ticket) => {
                const lastMessage = ticket.msgs[ticket.msgs.length - 1]?.text ?? "";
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
                      {ticket.unread ? <span className="mt-1 h-1.5 w-1.5 shrink-0 rounded-full bg-[#185fa5]" /> : null}
                    </div>
                    <div className="mb-1.5 flex items-center gap-1.5 overflow-hidden">
                      <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${getCategoryBadgeClass(ticket.cat)}`}>
                        {getCategoryLabel(ticket.cat)}
                      </span>
                      <span className="truncate text-[12px] text-subtle">{preview}</span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] text-subtle">{ticket.updated}</span>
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
                  <span className={`rounded px-1.5 py-0.5 text-[10px] font-medium ${getCategoryBadgeClass(currentTicket.cat)}`}>
                    {getCategoryLabel(currentTicket.cat)}
                  </span>
                  {currentTicket.priority !== "normal" ? (
                    <span className={`rounded-full px-1.5 py-0.5 text-[10px] font-semibold ${getPriorityBadgeClass(currentTicket.priority)}`}>
                      {currentTicket.priority === "urgent" ? "Urgent" : "High"}
                    </span>
                  ) : null}
                  <span className="ml-auto text-[11px] text-subtle">Opened {currentTicket.created}</span>
                </div>
              </header>

              <div ref={messagesContainerRef} className="flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto px-5 py-5">
                <div className="flex items-center gap-2 text-[11px] text-subtle">
                  <div className="h-px flex-1 bg-border" />
                  <span className="inline-flex items-center gap-1 rounded-full border border-border bg-bg2 px-2.5 py-0.5">
                    <Ticket className="h-3 w-3" />
                    Ticket opened · {currentTicket.created}
                  </span>
                  <div className="h-px flex-1 bg-border" />
                </div>

                {currentTicket.msgs.map((message, index) => {
                  const fromUser = message.from === "U";
                  return (
                    <div key={`${currentTicket.id}-${index}`} className={`flex gap-2.5 ${fromUser ? "flex-row-reverse" : ""}`}>
                      <div
                        className={`mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold ${
                          fromUser ? "bg-[#185fa5] text-white" : "bg-ink text-white"
                        }`}
                      >
                        {fromUser ? "ER" : "MS"}
                      </div>
                      <div className={`flex max-w-[72%] flex-col gap-1 ${fromUser ? "items-end" : "items-start"}`}>
                        <span className="text-[11px] text-subtle">{fromUser ? "erman.ai" : "Mnemoniqa Support"}</span>
                        <div
                          className={`rounded-[12px] border px-3 py-2.5 text-[13px] leading-[1.55] ${
                            fromUser
                              ? "rounded-tr-[4px] border-transparent bg-ink text-white"
                              : "rounded-tl-[4px] border-border bg-bg3 text-ink"
                          }`}
                        >
                          {message.text}
                          {message.pending ? (
                            <div className="mt-1.5 inline-flex items-center gap-1 text-[11px] text-subtle">
                              <Clock3 className="h-3 w-3" />
                              Awaiting reply
                            </div>
                          ) : null}
                        </div>
                        <span className="text-[10px] text-subtle">{message.time}</span>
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
                      ref={messageInputRef}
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
                          <Screenshot className="h-4 w-4" />
                        </button>
                        <button type="button" className="rounded-md p-1.5 text-subtle hover:bg-bg2 hover:text-muted" title="Code block">
                          <Code2 className="h-4 w-4" />
                        </button>
                      </div>
                      <button
                        type="button"
                        onClick={sendMessage}
                        disabled={!draftMessage.trim()}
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
                    icon: <ToolCase className="h-4 w-4 text-[#185fa5]" />,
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
                onChange={(event) => setNewPriority(event.target.value as TicketPriority)}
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
                className="rounded-md bg-ink px-4 py-1.5 text-[13px] font-semibold text-bg hover:opacity-90"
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
