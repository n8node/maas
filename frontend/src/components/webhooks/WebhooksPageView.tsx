"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";
import { HelpCircle } from "lucide-react";

import { PageHelpDrawer } from "@/components/dashboard/PageHelpDrawer";
import {
  billingMeRequest,
  organizationsList,
  createWebhookRequest,
  deleteWebhookRequest,
  listAgents,
  listInstances,
  listWebhookDeliveriesRequest,
  listWebhooksRequest,
  patchWebhookRequest,
  resolvePageHelp,
  testWebhookRequest,
  type AgentDTO,
  type MemoryInstanceDTO,
  type WebhookDTO,
  type WebhookDeliveryDTO,
} from "@/lib/api";
import { WebhookSignatureExamples } from "@/components/webhooks/WebhookSignatureExamples";
import { getToken } from "@/lib/token";

const EVENT_GROUPS: { id: string; title: string; events: string[] }[] = [
  {
    id: "ingest",
    title: "Memory lifecycle",
    events: [
      "memory.ingest.completed",
      "memory.ingest.failed",
      "memory.document.indexed",
      "memory.document.updated",
      "memory.document.deleted",
    ],
  },
  {
    id: "concept",
    title: "Concepts",
    events: ["concept.created", "concept.updated", "concept.state_changed", "concept.merged", "concept.split"],
  },
  {
    id: "gardener",
    title: "Gardener",
    events: ["gardener.triage_completed", "gardener.proposals_ready", "gardener.refactor_completed"],
  },
  { id: "billing", title: "Billing", events: ["tokens.threshold_reached", "tokens.exhausted"] },
  {
    id: "repair",
    title: "Repair & Reflective",
    events: ["repair.item_added", "repair.item_resolved", "reaction.detected", "pattern.discovered"],
  },
  { id: "agent", title: "Agent", events: ["agent.query.completed", "agent.layer.health_degraded"] },
];
const ALL_EVENTS = Array.from(new Set(EVENT_GROUPS.flatMap((g) => g.events)));

type FormState = {
  url: string;
  events: string[];
  scopeType: "all" | "instance" | "agent";
  scopeID: string;
};

const EMPTY_FORM: FormState = {
  url: "",
  events: ["memory.ingest.completed"],
  scopeType: "all",
  scopeID: "",
};

type ListFilter = "all" | "failures" | "deliveries";

function ChipCheckIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="10" height="10" viewBox="0 0 10 10" fill="none" aria-hidden>
      <polyline points="1.5,5 4,7.5 8.5,2" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function LockIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
      <rect x="2.5" y="6" width="9" height="6.5" rx="1.5" stroke="currentColor" strokeWidth="1.1" />
      <path d="M4.5 6V4a2.5 2.5 0 015 0v2" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
    </svg>
  );
}

function InfoIcon({ className }: { className?: string }) {
  return (
    <svg className={className} width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
      <circle cx="6" cy="6" r="4.5" stroke="currentColor" strokeWidth="1.1" />
      <path d="M6 5.5v3" stroke="currentColor" strokeWidth="1.1" strokeLinecap="round" />
      <circle cx="6" cy="4" r="0.6" fill="currentColor" />
    </svg>
  );
}

function formatDeliveryTime(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString("en-GB", {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    });
  } catch {
    return iso;
  }
}

function formatDurationMs(ms: number): string {
  const rounded = Math.round(ms);
  const withSpaces = rounded.toString().replace(/\B(?=(\d{3})+(?!\d))/g, " ");
  return `${withSpaces}ms`;
}

function formatWebhookId(id: string): string {
  const compact = id.replace(/-/g, "");
  return `wh_${compact.slice(0, 6)}`;
}

function httpCellClass(status: number | null | undefined): string {
  if (status == null) return "text-warn-text";
  if (status >= 500) return "text-error";
  if (status >= 400) return "text-warn-text";
  return "text-success-text";
}

function httpCellLabel(status: number | null | undefined, row: WebhookDeliveryDTO): string {
  if (status != null) {
    if (status === 200) return "200 OK";
    if (status === 504) return "504 Timeout";
    return String(status);
  }
  if (row.error_text) return row.error_text.slice(0, 24) + (row.error_text.length > 24 ? "…" : "");
  return "—";
}

function scopeLabel(item: WebhookDTO, instances: MemoryInstanceDTO[], agents: AgentDTO[]): string {
  if (item.instance_id) {
    const inst = instances.find((i) => i.id === item.instance_id);
    return inst ? `${inst.memory_type} — ${inst.name}` : "Specific instance";
  }
  if (item.agent_id) {
    const ag = agents.find((a) => a.id === item.agent_id);
    return ag ? `Agent — ${ag.name}` : "Specific agent";
  }
  return "All instances and agents";
}

export function WebhooksPageView() {
  const token = getToken() ?? "";
  const pathname = usePathname();
  const organizationWorkspace = pathname.startsWith("/organizations/");
  const [webhooks, setWebhooks] = useState<WebhookDTO[]>([]);
  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);
  const [agents, setAgents] = useState<AgentDTO[]>([]);
  const [planName, setPlanName] = useState<string>("");
  const [deliveries, setDeliveries] = useState<Record<string, WebhookDeliveryDTO[]>>({});
  const [deliveryLimit, setDeliveryLimit] = useState<Record<string, number>>({});
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [secretHint, setSecretHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [listFilter, setListFilter] = useState<ListFilter>("all");
  const [payloadOpen, setPayloadOpen] = useState<WebhookDeliveryDTO | null>(null);
  const [payloadWebhookId, setPayloadWebhookId] = useState<string | null>(null);
  const [panelTab, setPanelTab] = useState<"payload" | "response" | "headers">("payload");
  const [editing, setEditing] = useState<WebhookDTO | null>(null);
  const [editDraft, setEditDraft] = useState<{ url: string; events: string[] } | null>(null);
  const [testBusyId, setTestBusyId] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasHelpForPage, setHasHelpForPage] = useState(false);

  const loadAll = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setErr(null);
    try {
      const [whs, inst, ags, bill, organizations] = await Promise.all([
        listWebhooksRequest(token),
        listInstances(token).catch(() => []),
        listAgents(token).catch(() => []),
        billingMeRequest(token).catch(() => null),
        organizationWorkspace ? organizationsList(token).catch(() => null) : Promise.resolve(null),
      ]);
      setWebhooks(whs);
      setInstances(Array.isArray(inst) ? inst : []);
      setAgents(Array.isArray(ags) ? ags : []);
      const organizationID = pathname.match(/^\/organizations\/([^/]+)/)?.[1];
      const activeOrganization = organizations?.organizations.find((organization) => organization.id === organizationID);
      setPlanName(activeOrganization?.plan_name ?? bill?.plan?.name ?? "Free");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load webhooks");
    } finally {
      setLoading(false);
    }
  }, [token, organizationWorkspace, pathname]);

  useEffect(() => {
    setWebhooks([]);
    setDeliveries({});
    setDeliveryLimit({});
    setExpandedId(null);
    setEditing(null);
    setEditDraft(null);
    void loadAll();
  }, [loadAll, pathname]);

  useEffect(() => {
    if (!token || !pathname) return;
    let canceled = false;
    resolvePageHelp(token, pathname)
      .then((d) => {
        if (!canceled) setHasHelpForPage(d.found === true);
      })
      .catch(() => {
        if (!canceled) setHasHelpForPage(false);
      });
    return () => {
      canceled = true;
    };
  }, [token, pathname]);

  const stats = useMemo(() => {
    const active = webhooks.filter((x) => x.enabled).length;
    const today = webhooks.reduce((acc, w) => acc + (w.stats?.deliveries_today ?? 0), 0);
    let total7 = 0;
    let ok7 = 0;
    for (const w of webhooks) {
      const d7 = w.stats?.deliveries_7d ?? 0;
      if (d7 <= 0) continue;
      total7 += d7;
      ok7 += Math.round((w.stats?.success_rate_7d ?? 0) * d7);
    }
    const fail7 = total7 - ok7;
    const successPct = total7 > 0 ? ((ok7 / total7) * 100).toFixed(1) : "—";
    const withFailures = webhooks.filter((w) => {
      const d7 = w.stats?.deliveries_7d ?? 0;
      const ok = d7 > 0 ? Math.round((w.stats?.success_rate_7d ?? 0) * d7) : 0;
      const failed = d7 > ok;
      return w.consecutive_failures > 0 || failed;
    }).length;
    return { active, today, successPct, fail7, withFailures, total7, ok7 };
  }, [webhooks]);

  const filteredWebhooks = useMemo(() => {
    let rows = webhooks;
    if (listFilter === "failures") {
      rows = rows.filter((w) => {
        const d7 = w.stats?.deliveries_7d ?? 0;
        const ok = d7 > 0 ? Math.round((w.stats?.success_rate_7d ?? 0) * d7) : 0;
        return w.consecutive_failures > 0 || d7 > ok;
      });
    } else if (listFilter === "deliveries") {
      rows = rows.filter((w) => (w.stats?.deliveries_7d ?? 0) > 0);
    }
    return rows;
  }, [webhooks, listFilter]);

  async function ensureDeliveries(item: WebhookDTO, limit = 10) {
    if (!token) return;
    const cur = deliveryLimit[item.id] ?? 10;
    const want = Math.max(cur, limit);
    try {
      const rows = await listWebhookDeliveriesRequest(token, item.id, want);
      setDeliveries((prev) => ({ ...prev, [item.id]: rows }));
      setDeliveryLimit((prev) => ({ ...prev, [item.id]: want }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load deliveries");
    }
  }

  function toggleExpand(item: WebhookDTO) {
    if (expandedId === item.id) {
      setExpandedId(null);
      return;
    }
    setExpandedId(item.id);
    void ensureDeliveries(item, 10);
  }

  function toggleEvent(ev: string) {
    setForm((prev) => ({
      ...prev,
      events: prev.events.includes(ev) ? prev.events.filter((x) => x !== ev) : [...prev.events, ev],
    }));
  }

  function toggleGroupAll(groupId: string) {
    const group = EVENT_GROUPS.find((g) => g.id === groupId);
    if (!group) return;
    const allOn = group.events.every((e) => form.events.includes(e));
    setForm((prev) => {
      let next = [...prev.events];
      if (allOn) {
        next = next.filter((e) => !group.events.includes(e));
      } else {
        for (const e of group.events) {
          if (!next.includes(e)) next.push(e);
        }
      }
      return { ...prev, events: next };
    });
  }

  async function createWebhook() {
    if (!token) return;
    if (!form.url.trim()) {
      setErr("URL is required");
      return;
    }
    if (form.events.length === 0) {
      setErr("Select at least one event");
      return;
    }
    setBusy(true);
    setErr(null);
    setSecretHint(null);
    try {
      const body: { url: string; events: string[]; instance_id?: string; agent_id?: string } = {
        url: form.url.trim(),
        events: form.events,
      };
      if (form.scopeType === "instance" && form.scopeID) body.instance_id = form.scopeID;
      if (form.scopeType === "agent" && form.scopeID) body.agent_id = form.scopeID;
      const res = await createWebhookRequest(token, body);
      setSecretHint(res.secret);
      setForm(EMPTY_FORM);
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not create webhook");
    } finally {
      setBusy(false);
    }
  }

  function resetForm() {
    setForm(EMPTY_FORM);
    setSecretHint(null);
  }

  async function toggleWebhook(item: WebhookDTO, enabled: boolean) {
    if (!token) return;
    setBusy(true);
    setErr(null);
    try {
      await patchWebhookRequest(token, item.id, { enabled });
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update webhook");
    } finally {
      setBusy(false);
    }
  }

  async function runTest(item: WebhookDTO) {
    if (!token) return;
    setTestBusyId(item.id);
    setErr(null);
    try {
      await testWebhookRequest(token, item.id, item.events[0] ?? "memory.ingest.completed");
      await ensureDeliveries(item, deliveryLimit[item.id] ?? 10);
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not test webhook");
    } finally {
      setTestBusyId(null);
    }
  }

  async function removeWebhook(item: WebhookDTO) {
    if (!token) return;
    if (!window.confirm(`Delete webhook ${item.url}?`)) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteWebhookRequest(token, item.id);
      if (expandedId === item.id) setExpandedId(null);
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not delete webhook");
    } finally {
      setBusy(false);
    }
  }

  function startEdit(item: WebhookDTO) {
    setEditing(item);
    setEditDraft({ url: item.url, events: [...item.events] });
  }

  async function saveEdit() {
    if (!token || !editing || !editDraft) return;
    if (!editDraft.url.trim()) {
      setErr("URL is required");
      return;
    }
    if (editDraft.events.length === 0) {
      setErr("Select at least one event");
      return;
    }
    setBusy(true);
    setErr(null);
    try {
      await patchWebhookRequest(token, editing.id, { url: editDraft.url.trim(), events: editDraft.events });
      setEditing(null);
      setEditDraft(null);
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not update webhook");
    } finally {
      setBusy(false);
    }
  }

  function openPayload(row: WebhookDTO, d: WebhookDeliveryDTO) {
    setPayloadWebhookId(row.id);
    setPayloadOpen(d);
    setPanelTab("payload");
  }

  return (
    <>
      <div className="flex min-h-screen flex-col">
        {/* Topbar */}
        <header className="sticky top-0 z-10 flex h-[52px] shrink-0 items-center justify-between border-b border-border bg-bg px-6">
          <div className="flex items-center gap-1.5 text-[12px] text-subtle">
            <Link href="/" className="text-subtle hover:text-ink">
              Dashboard
            </Link>
            <span className="text-border2">›</span>
            <span className="font-medium text-ink">Webhooks</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
            >
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              What is this?
              {hasHelpForPage ? <span className="h-2 w-2 rounded-full bg-[#639922]" aria-hidden /> : null}
            </button>
          </div>
        </header>

        {/* Page head */}
        <div className="flex shrink-0 items-start justify-between border-b border-border bg-bg px-6 py-4">
          <div>
            <h1 className="text-[18px] font-medium tracking-tight text-ink">Webhooks</h1>
            <p className="mt-1 max-w-2xl text-[12px] text-subtle">
              Receive real-time events from this {organizationWorkspace ? "organization" : "personal"} workspace. Payloads are signed with HMAC-SHA256.
            </p>
          </div>
        </div>

        {/* Stat strip */}
        <div className="grid shrink-0 grid-cols-2 border-b border-border bg-bg md:grid-cols-4">
          <div className="border-b border-border px-5 py-3.5 md:border-b-0 md:border-r">
            <div className="text-[10px] font-medium uppercase tracking-[0.04em] text-subtle">Active webhooks</div>
            <div className="mt-0.5 text-[20px] font-medium tracking-tight text-ink">{stats.active}</div>
            <div className="mt-0.5 text-[11px] text-subtle">
              {organizationWorkspace ? "Organization workspace" : "Personal workspace"} · {planName} plan
            </div>
          </div>
          <div className="border-b border-border px-5 py-3.5 md:border-b-0 md:border-r md:last:border-r-0">
            <div className="text-[10px] font-medium uppercase tracking-[0.04em] text-subtle">Delivered today</div>
            <div className="mt-0.5 text-[20px] font-medium tracking-tight text-success-text">{stats.today}</div>
            <div className="mt-0.5 text-[11px] text-subtle">Across all endpoints today</div>
          </div>
          <div className="border-b border-border px-5 py-3.5 md:border-b-0 md:border-r">
            <div className="text-[10px] font-medium uppercase tracking-[0.04em] text-subtle">Success rate (7d)</div>
            <div className="mt-0.5 text-[20px] font-medium tracking-tight text-success-text">{stats.successPct}%</div>
            <div className="mt-0.5 text-[11px] text-subtle">
              {stats.fail7 > 0 ? `${stats.fail7} failure(s) this week` : "No failures in period"}
            </div>
          </div>
          <div className="px-5 py-3.5">
            <div className="text-[10px] font-medium uppercase tracking-[0.04em] text-subtle">With failures</div>
            <div className="mt-0.5 text-[20px] font-medium tracking-tight text-error">{stats.withFailures}</div>
            <div className="mt-0.5 text-[11px] text-subtle">needs attention</div>
          </div>
        </div>

        <div className="px-6 py-5 pb-12">
          {/* Create card */}
          <div className="mb-5 rounded-[12px] border border-border bg-bg px-5 py-[18px]">
            <div className="text-[11px] font-semibold uppercase tracking-[0.06em] text-subtle">New webhook</div>

            <div className="mt-3.5 grid grid-cols-1 gap-2.5 lg:grid-cols-[1fr_200px]">
              <input
                className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-3 font-mono text-[12px] text-ink placeholder:text-subtle focus:border-muted focus:outline-none"
                placeholder="https://your-app.com/webhook"
                value={form.url}
                onChange={(e) => setForm((p) => ({ ...p, url: e.target.value }))}
              />
              <select
                className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-3 text-[12px] text-ink focus:border-muted focus:outline-none"
                value={form.scopeType}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    scopeType: e.target.value as FormState["scopeType"],
                    scopeID: "",
                  }))
                }
              >
                <option value="all">All instances and agents</option>
                <option value="instance">Specific instance…</option>
                <option value="agent">Specific agent…</option>
              </select>
            </div>

            {form.scopeType === "instance" ? (
              <select
                className="mt-3 h-[34px] w-full rounded-lg border border-border2 bg-bg px-3 text-[12px] focus:border-muted focus:outline-none"
                value={form.scopeID}
                onChange={(e) => setForm((p) => ({ ...p, scopeID: e.target.value }))}
              >
                <option value="">Select instance</option>
                {instances.map((inst) => (
                  <option key={inst.id} value={inst.id}>
                    {inst.memory_type} — {inst.name}
                  </option>
                ))}
              </select>
            ) : null}
            {form.scopeType === "agent" ? (
              <select
                className="mt-3 h-[34px] w-full rounded-lg border border-border2 bg-bg px-3 text-[12px] focus:border-muted focus:outline-none"
                value={form.scopeID}
                onChange={(e) => setForm((p) => ({ ...p, scopeID: e.target.value }))}
              >
                <option value="">Select agent</option>
                {agents.map((agent) => (
                  <option key={agent.id} value={agent.id}>
                    {agent.name}
                  </option>
                ))}
              </select>
            ) : null}

            <div className="mt-3.5 grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3">
              {EVENT_GROUPS.map((grp) => (
                <div key={grp.id} className="overflow-hidden rounded-lg border border-border">
                  <div className="flex items-center justify-between border-b border-border bg-bg2 px-3 py-2">
                    <span className="text-[10px] font-semibold uppercase tracking-[0.06em] text-muted">{grp.title}</span>
                    <button
                      type="button"
                      onClick={() => toggleGroupAll(grp.id)}
                      className="text-[10px] text-subtle underline decoration-subtle/70 hover:text-ink"
                    >
                      {grp.events.every((e) => form.events.includes(e)) ? "none" : "all"}
                    </button>
                  </div>
                  <div className="px-1 py-1.5">
                    {grp.events.map((ev) => {
                      const on = form.events.includes(ev);
                      return (
                        <button
                          key={ev}
                          type="button"
                          onClick={() => toggleEvent(ev)}
                          className={`mb-1 mr-1 inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 font-mono text-[11px] transition-colors ${
                            on
                              ? "border-ink bg-ink text-bg"
                              : "border-border2 bg-bg text-muted hover:border-muted hover:text-ink"
                          }`}
                        >
                          {on ? <ChipCheckIcon className="shrink-0 text-bg" /> : null}
                          {ev}
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>

            <div className="mt-3.5 flex flex-wrap items-center gap-2.5 rounded-lg bg-bg2 px-3 py-2.5 text-[12px]">
              <LockIcon className="shrink-0 text-subtle" />
              <div className="min-w-0 flex-1">
                <div className="text-[12px] font-medium text-ink">
                  Signing secret{" "}
                  <span className="text-[11px] font-normal text-subtle">(generated when you create the endpoint)</span>
                </div>
                <p className="mt-1 text-[11px] leading-snug text-subtle">
                  Copy the secret from the confirmation message after creation. It is only shown once.
                </p>
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-subtle">
                <InfoIcon className="shrink-0" />
                <span>
                  Header{" "}
                  <code className="rounded bg-bg3 px-1 py-px font-mono text-[10px] text-muted">X-MemoryService-Signature</code>
                </span>
              </div>
            </div>

            {secretHint ? (
              <div className="mt-3 rounded-lg border border-success-bg bg-success-bg/40 px-3 py-2 text-[11px] text-success-text">
                <span className="font-medium">Save this secret now:</span>{" "}
                <span className="break-all font-mono">{secretHint}</span>
              </div>
            ) : null}

            <div className="mt-3.5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex items-start gap-1.5 text-[11px] text-subtle">
                <InfoIcon className="mt-0.5 shrink-0" />
                <span>
                  Delivery timeout 10s · Auto-retry with backoff · After 10 consecutive failures the endpoint is paused
                  automatically
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={resetForm}
                  className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-muted hover:bg-bg2"
                >
                  Reset
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void createWebhook()}
                  className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
                >
                  Create webhook
                </button>
              </div>
            </div>
          </div>

          <WebhookSignatureExamples />

          {err ? (
            <div className="mb-5 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-xs text-error">{err}</div>
          ) : null}

          {/* List header */}
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="text-[12px] font-semibold uppercase tracking-[0.06em] text-subtle">Active webhooks</div>
            <select
              className="h-7 rounded-md border border-border2 bg-bg px-2 text-[11px] text-muted focus:outline-none"
              value={listFilter}
              onChange={(e) => setListFilter(e.target.value as ListFilter)}
            >
              <option value="all">All events</option>
              <option value="failures">Failures only</option>
              <option value="deliveries">With deliveries</option>
            </select>
          </div>

          {loading ? (
            <p className="text-sm text-muted">Loading…</p>
          ) : filteredWebhooks.length === 0 ? (
            <div className="rounded-[12px] border border-border bg-bg px-6 py-12 text-center">
              <div className="mb-2 text-[28px] opacity-45">🔗</div>
              <div className="text-[14px] font-medium text-ink">No webhooks yet</div>
              <p className="mt-1 text-[12px] text-subtle">Create an endpoint above to receive events in your application.</p>
            </div>
          ) : (
            filteredWebhooks.map((item) => {
              const d7 = item.stats?.deliveries_7d ?? 0;
              const ok7 = d7 > 0 ? Math.round((item.stats?.success_rate_7d ?? 0) * d7) : 0;
              const fail7 = d7 - ok7;
              const expanded = expandedId === item.id;
              const rows = deliveries[item.id] ?? [];
              const dotClass =
                !item.enabled ? "bg-subtle" : item.consecutive_failures > 0 || fail7 > 0 ? "bg-error" : "bg-success";
              const showEvents = item.events.slice(0, 4);
              const more = item.events.length - showEvents.length;
              const isEdit = editing?.id === item.id;

              return (
                <div key={item.id} className="mb-2.5 overflow-hidden rounded-[12px] border border-border bg-bg">
                  <div
                    role="button"
                    tabIndex={0}
                    onClick={() => toggleExpand(item)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        toggleExpand(item);
                      }
                    }}
                    className="flex cursor-pointer items-center gap-3 border-b border-transparent px-4 py-3 transition-colors hover:bg-bg2"
                  >
                    <div className={`h-2 w-2 shrink-0 rounded-full ${dotClass}`} />
                    <div className="min-w-0 flex-1">
                      <div className="truncate font-mono text-[12px] font-medium text-ink">{item.url}</div>
                      <div className="mt-0.5 text-[11px] text-subtle">
                        {scopeLabel(item, instances, agents)} · Created{" "}
                        {new Date(item.created_at).toLocaleDateString("en-GB", { day: "numeric", month: "short" })}
                        {item.consecutive_failures > 0 ? (
                          <>
                            {" "}
                            · <span className="font-medium text-error">Failures need attention</span>
                          </>
                        ) : null}
                      </div>
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {showEvents.map((ev) => (
                          <span
                            key={ev}
                            className="rounded border border-border bg-bg2 px-1.5 py-px font-mono text-[10px] text-muted"
                          >
                            {ev}
                          </span>
                        ))}
                        {more > 0 ? (
                          <span className="rounded border border-border bg-bg2 px-1.5 py-px font-mono text-[10px] text-subtle">
                            +{more} more
                          </span>
                        ) : null}
                      </div>
                    </div>
                    <div className="hidden shrink-0 items-center gap-3.5 sm:flex">
                      <div className="text-right">
                        <div className={`text-[13px] font-medium ${ok7 > 0 ? "text-success-text" : "text-ink"}`}>{ok7}</div>
                        <div className="text-[10px] text-subtle">delivered (7d)</div>
                      </div>
                      <div className="text-right">
                        <div className={`text-[13px] font-medium ${fail7 > 0 ? "text-error" : "text-ink"}`}>{fail7}</div>
                        <div className="text-[10px] text-subtle">failures (7d)</div>
                      </div>
                      <div className="text-right">
                        <div className="text-[13px] font-medium text-ink">
                          {rows.length > 0
                            ? `${Math.round(rows.reduce((a, r) => a + r.duration_ms, 0) / rows.length)}ms`
                            : "—"}
                        </div>
                        <div className="text-[10px] text-subtle">avg latency</div>
                      </div>
                    </div>
                    <div className="flex shrink-0 items-center gap-1.5" onClick={(e) => e.stopPropagation()}>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={item.enabled}
                        onClick={() => void toggleWebhook(item, !item.enabled)}
                        disabled={busy}
                        className={`relative h-4 w-7 shrink-0 rounded-full transition-colors after:absolute after:left-0.5 after:top-0.5 after:h-2.5 after:w-2.5 after:rounded-full after:bg-white after:transition-all ${
                          item.enabled ? "bg-ink after:left-[15px]" : "bg-border2"
                        }`}
                      />
                      <button
                        type="button"
                        disabled={testBusyId === item.id}
                        onClick={() => void runTest(item)}
                        className="rounded-md border border-border2 px-2 py-1 text-[11px] text-muted hover:bg-bg2 disabled:opacity-60"
                      >
                        {testBusyId === item.id ? "Sending…" : "Send test"}
                      </button>
                      <button
                        type="button"
                        onClick={() => startEdit(item)}
                        className="rounded-md border border-border2 px-2 py-1 text-[11px] text-muted hover:bg-bg2"
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        onClick={() => void removeWebhook(item)}
                        disabled={busy}
                        className="rounded-md border border-error-border px-2 py-1 text-[11px] text-error hover:bg-error-bg disabled:opacity-50"
                      >
                        Delete
                      </button>
                    </div>
                  </div>

                  {isEdit && editDraft ? (
                    <div className="border-b border-border bg-bg2 px-4 py-3">
                      <div className="text-[11px] font-medium text-subtle">Edit webhook</div>
                      <input
                        className="mt-2 h-[34px] w-full max-w-xl rounded-lg border border-border2 bg-bg px-3 font-mono text-[12px] focus:outline-none"
                        value={editDraft.url}
                        onChange={(e) => setEditDraft((d) => (d ? { ...d, url: e.target.value } : d))}
                      />
                      <div className="mt-2 flex flex-wrap gap-1">
                        {ALL_EVENTS.map((ev) => {
                          const on = editDraft.events.includes(ev);
                          return (
                            <button
                              key={ev}
                              type="button"
                              onClick={() =>
                                setEditDraft((d) =>
                                  d
                                    ? {
                                        ...d,
                                        events: on ? d.events.filter((x) => x !== ev) : [...d.events, ev],
                                      }
                                    : d,
                                )
                              }
                              className={`rounded-full border px-2 py-0.5 font-mono text-[10px] ${
                                on ? "border-ink bg-ink text-bg" : "border-border2 bg-bg text-muted"
                              }`}
                            >
                              {ev}
                            </button>
                          );
                        })}
                      </div>
                      <div className="mt-3 flex gap-2">
                        <button
                          type="button"
                          onClick={() => void saveEdit()}
                          disabled={busy}
                          className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bg disabled:opacity-50"
                        >
                          Save
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setEditing(null);
                            setEditDraft(null);
                          }}
                          className="rounded-lg border border-border2 px-3 py-1.5 text-[12px] text-muted"
                        >
                          Cancel
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {expanded ? (
                    <div className="border-t border-border">
                      <div className="grid grid-cols-[minmax(0,100px)_1fr_72px_72px_56px_56px] gap-2 border-b border-border bg-bg2 px-4 py-2 text-[10px] font-semibold uppercase tracking-[0.05em] text-subtle sm:grid-cols-[100px_1fr_80px_80px_70px_70px]">
                        <div>Time</div>
                        <div>Event</div>
                        <div>HTTP</div>
                        <div>Duration</div>
                        <div>Attempt</div>
                        <div className="text-right"> </div>
                      </div>
                      {rows.length === 0 ? (
                        <div className="px-4 py-6 text-center text-[12px] text-subtle">No deliveries yet.</div>
                      ) : (
                        rows.map((row) => {
                          const failed = row.status !== "delivered";
                          const st = row.response_status;
                          return (
                            <div
                              key={row.id}
                              role="button"
                              tabIndex={0}
                              onClick={() => openPayload(item, row)}
                              onKeyDown={(e) => {
                                if (e.key === "Enter" || e.key === " ") {
                                  e.preventDefault();
                                  openPayload(item, row);
                                }
                              }}
                              className={`grid cursor-pointer grid-cols-[minmax(0,100px)_1fr_72px_72px_56px_56px] gap-2 border-b border-border px-4 py-2.5 text-[11px] last:border-b-0 hover:bg-bg2 sm:grid-cols-[100px_1fr_80px_80px_70px_70px] ${
                                failed ? "bg-error-bg/25" : ""
                              }`}
                            >
                              <div className="font-mono text-subtle">{formatDeliveryTime(row.created_at)}</div>
                              <div className="truncate font-mono text-ink">{row.event}</div>
                              <div className={`font-mono ${httpCellClass(st)}`}>{httpCellLabel(st, row)}</div>
                              <div className="font-mono text-muted">{formatDurationMs(row.duration_ms)}</div>
                              <div className={failed ? "font-medium text-error" : "text-subtle"}>{row.attempts}/4</div>
                              <div className="flex justify-end">
                                <button
                                  type="button"
                                  onClick={(e) => {
                                    e.stopPropagation();
                                    openPayload(item, row);
                                  }}
                                  className="rounded-md border border-border2 px-2 py-0.5 text-[11px] text-muted hover:bg-bg"
                                >
                                  View
                                </button>
                              </div>
                            </div>
                          );
                        })
                      )}
                      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-border bg-bg2 px-4 py-2.5">
                        <div className="flex flex-wrap gap-2">
                          {d7 > rows.length ? (
                            <button
                              type="button"
                              onClick={() => void ensureDeliveries(item, Math.min(100, d7))}
                              className="rounded-md border border-border2 bg-bg px-2 py-1 text-[11px] text-muted hover:bg-bg2"
                            >
                              View all {d7} deliveries
                            </button>
                          ) : (
                            <span className="text-[11px] text-subtle">
                              {d7 === 0 ? "No deliveries in the last 7 days" : `Showing ${rows.length} deliveries`}
                            </span>
                          )}
                        </div>
                        <div className="font-mono text-[11px] text-subtle">
                          Endpoint ID: {formatWebhookId(item.id)} · Secret: whsec_••••••••
                        </div>
                      </div>
                    </div>
                  ) : null}
                </div>
              );
            })
          )}
        </div>
      </div>
      <PageHelpDrawer open={helpOpen} path={pathname ?? "/webhooks"} onClose={() => setHelpOpen(false)} />

      {/* Payload panel */}
      <div
        className={`fixed inset-0 z-50 bg-black/20 transition-opacity ${payloadOpen ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0"}`}
        onClick={() => setPayloadOpen(null)}
        aria-hidden
      />
      <div
        className={`fixed bottom-0 right-0 top-0 z-[51] flex w-full max-w-[520px] flex-col border-l border-border bg-bg shadow-xl transition-transform duration-200 ease-out sm:w-[520px] ${
          payloadOpen ? "translate-x-0" : "translate-x-full"
        }`}
      >
        {payloadOpen ? (
          <>
            <div className="flex shrink-0 items-start gap-2.5 border-b border-border px-[18px] py-3.5">
              <div className="min-w-0 flex-1">
                <div className="text-[13px] font-medium text-ink">{payloadOpen.event}</div>
                <div className="mt-1 flex flex-wrap items-center gap-2">
                  <span
                    className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                      payloadOpen.response_status != null && payloadOpen.response_status >= 500
                        ? "bg-error-bg text-error"
                        : payloadOpen.response_status != null && payloadOpen.response_status >= 400
                          ? "bg-warn-bg text-warn-text"
                          : payloadOpen.status === "delivered"
                            ? "bg-success-bg text-success-text"
                            : "bg-bg2 text-subtle"
                    }`}
                  >
                    {payloadOpen.response_status != null
                      ? `${payloadOpen.response_status}${payloadOpen.response_status === 200 ? " OK" : ""}`
                      : payloadOpen.status}
                  </span>
                  <span className="text-[11px] text-subtle">{formatDurationMs(payloadOpen.duration_ms)}</span>
                  <span
                    className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[10px] font-medium ${
                      payloadOpen.status === "delivered"
                        ? "bg-success-bg text-success-text"
                        : "bg-error-bg text-error"
                    }`}
                  >
                    <span
                      className={`h-1 w-1 rounded-full ${payloadOpen.status === "delivered" ? "bg-success" : "bg-error"}`}
                    />
                    {payloadOpen.status === "delivered" ? "Delivered" : "Failed"}
                  </span>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setPayloadOpen(null)}
                className="flex h-6 w-6 shrink-0 items-center justify-center rounded border border-border2 text-subtle hover:bg-bg2"
                aria-label="Close"
              >
                <svg width="11" height="11" viewBox="0 0 12 12" fill="none" aria-hidden>
                  <path d="M2 2l8 8M10 2l-8 8" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" />
                </svg>
              </button>
            </div>
            <div className="min-h-0 flex-1 overflow-y-auto px-[18px] py-3.5">
              <div className="mb-4">
                <div className="mb-2 text-[10px] font-semibold uppercase tracking-[0.06em] text-subtle">Delivery info</div>
                <div className="flex gap-2 py-1 text-[12px]">
                  <span className="w-[100px] shrink-0 text-subtle">Delivery ID</span>
                  <span className="break-all font-mono text-ink">dlv_{String(payloadOpen.id)}</span>
                </div>
                {payloadWebhookId ? (
                  <div className="flex gap-2 py-1 text-[12px]">
                    <span className="w-[100px] shrink-0 text-subtle">Webhook</span>
                    <span className="font-mono text-ink">{formatWebhookId(payloadWebhookId)}</span>
                  </div>
                ) : null}
                <div className="flex gap-2 py-1 text-[12px]">
                  <span className="w-[100px] shrink-0 text-subtle">Timestamp</span>
                  <span className="font-mono text-ink">{new Date(payloadOpen.created_at).toISOString().replace("T", " ").slice(0, 19)} UTC</span>
                </div>
                <div className="flex gap-2 py-1 text-[12px]">
                  <span className="w-[100px] shrink-0 text-subtle">Attempt</span>
                  <span className="font-mono text-ink">{payloadOpen.attempts} of 4</span>
                </div>
              </div>
              <div>
                <div className="mb-2 flex border-b border-border">
                  {(
                    [
                      ["payload", "Payload"],
                      ["response", "Response"],
                      ["headers", "Headers"],
                    ] as const
                  ).map(([key, label]) => (
                    <button
                      key={key}
                      type="button"
                      onClick={() => setPanelTab(key)}
                      className={`border-b-2 px-3 py-1.5 text-[12px] ${
                        panelTab === key
                          ? "border-ink font-medium text-ink"
                          : "border-transparent text-muted hover:text-ink"
                      }`}
                    >
                      {label}
                    </button>
                  ))}
                </div>
                {panelTab === "payload" ? (
                  <pre className="max-h-[50vh] overflow-auto rounded-lg border border-border bg-bg3 p-3 font-mono text-[11px] leading-relaxed text-muted">
                    {JSON.stringify(payloadOpen.payload ?? {}, null, 2)}
                  </pre>
                ) : null}
                {panelTab === "response" ? (
                  <pre className="max-h-[50vh] overflow-auto rounded-lg border border-border bg-bg3 p-3 font-mono text-[11px] leading-relaxed text-muted">
                    {payloadOpen.response_body || "—"}
                  </pre>
                ) : null}
                {panelTab === "headers" ? (
                  <pre className="max-h-[50vh] overflow-auto rounded-lg border border-border bg-bg3 p-3 font-mono text-[11px] leading-relaxed text-muted whitespace-pre-wrap">
                    {`Content-Type: application/json
X-MemoryService-Signature: sha256=…
X-MemoryService-Event: ${payloadOpen.event}
User-Agent: mnemoniqa-webhook-dispatcher/1.0`}
                  </pre>
                ) : null}
              </div>
            </div>
          </>
        ) : null}
      </div>
    </>
  );
}
