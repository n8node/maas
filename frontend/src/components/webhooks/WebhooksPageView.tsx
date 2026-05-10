"use client";

import { useEffect, useMemo, useState } from "react";

import {
  createWebhookRequest,
  deleteWebhookRequest,
  listAgents,
  listInstances,
  listWebhookDeliveriesRequest,
  listWebhooksRequest,
  patchWebhookRequest,
  testWebhookRequest,
  type AgentDTO,
  type MemoryInstanceDTO,
  type WebhookDTO,
  type WebhookDeliveryDTO,
} from "@/lib/api";
import { getToken } from "@/lib/token";

const EVENT_OPTIONS = [
  "memory.ingest.completed",
  "memory.ingest.failed",
  "concept.created",
  "concept.updated",
  "concept.state_changed",
  "gardener.proposals_ready",
  "tokens.threshold_reached",
  "tokens.exhausted",
];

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

export function WebhooksPageView() {
  const token = getToken() ?? "";
  const [webhooks, setWebhooks] = useState<WebhookDTO[]>([]);
  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);
  const [agents, setAgents] = useState<AgentDTO[]>([]);
  const [deliveries, setDeliveries] = useState<Record<string, WebhookDeliveryDTO[]>>({});
  const [form, setForm] = useState<FormState>(EMPTY_FORM);
  const [secretHint, setSecretHint] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  async function loadAll() {
    if (!token) return;
    setLoading(true);
    setErr(null);
    try {
      const [whs, inst, ags] = await Promise.all([
        listWebhooksRequest(token),
        listInstances(token).catch(() => []),
        listAgents(token).catch(() => []),
      ]);
      setWebhooks(whs);
      setInstances(inst);
      setAgents(ags);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load webhooks");
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    void loadAll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  const stats = useMemo(() => {
    const active = webhooks.filter((x) => x.enabled).length;
    const today = webhooks.reduce((acc, w) => acc + (w.stats?.deliveries_today ?? 0), 0);
    const success =
      webhooks.length === 0
        ? 0
        : Math.round(
            (webhooks.reduce((acc, w) => acc + (w.stats?.success_rate_7d ?? 0), 0) / webhooks.length) * 100,
          );
    const failed = webhooks.filter((x) => x.consecutive_failures > 0).length;
    return { active, today, success, failed };
  }, [webhooks]);

  async function createWebhook() {
    if (!token) return;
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
    setBusy(true);
    setErr(null);
    try {
      await testWebhookRequest(token, item.id, item.events[0] ?? "memory.ingest.completed");
      const rows = await listWebhookDeliveriesRequest(token, item.id, 10);
      setDeliveries((prev) => ({ ...prev, [item.id]: rows }));
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not test webhook");
    } finally {
      setBusy(false);
    }
  }

  async function removeWebhook(item: WebhookDTO) {
    if (!token) return;
    if (!window.confirm(`Delete webhook ${item.url}?`)) return;
    setBusy(true);
    setErr(null);
    try {
      await deleteWebhookRequest(token, item.id);
      await loadAll();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not delete webhook");
    } finally {
      setBusy(false);
    }
  }

  async function expandDeliveries(item: WebhookDTO) {
    if (!token) return;
    if (deliveries[item.id]) return;
    try {
      const rows = await listWebhookDeliveriesRequest(token, item.id, 10);
      setDeliveries((prev) => ({ ...prev, [item.id]: rows }));
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load deliveries");
    }
  }

  return (
    <div className="mx-auto w-full max-w-5xl px-7 py-8">
      <div className="grid gap-3 sm:grid-cols-4">
        <StatCard label="Active" value={String(stats.active)} />
        <StatCard label="Delivered today" value={String(stats.today)} />
        <StatCard label="Success 7d" value={`${stats.success}%`} />
        <StatCard label="With failures" value={String(stats.failed)} />
      </div>

      <div className="mt-4 rounded-xl border border-border bg-bg p-4">
        <div className="text-[11px] font-medium uppercase tracking-[0.08em] text-subtle">New webhook</div>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <input
            className="h-9 rounded-lg border border-border2 bg-bg px-3 text-sm"
            placeholder="https://your-app.com/webhook"
            value={form.url}
            onChange={(e) => setForm((prev) => ({ ...prev, url: e.target.value }))}
          />
          <select
            className="h-9 rounded-lg border border-border2 bg-bg px-3 text-sm"
            value={form.scopeType}
            onChange={(e) =>
              setForm((prev) => ({ ...prev, scopeType: e.target.value as FormState["scopeType"], scopeID: "" }))
            }
          >
            <option value="all">All instances and agents</option>
            <option value="instance">Specific instance</option>
            <option value="agent">Specific agent</option>
          </select>
          {form.scopeType === "instance" ? (
            <select
              className="h-9 rounded-lg border border-border2 bg-bg px-3 text-sm sm:col-span-2"
              value={form.scopeID}
              onChange={(e) => setForm((prev) => ({ ...prev, scopeID: e.target.value }))}
            >
              <option value="">Select instance</option>
              {instances.map((inst) => (
                <option key={inst.id} value={inst.id}>
                  {inst.name} ({inst.memory_type})
                </option>
              ))}
            </select>
          ) : null}
          {form.scopeType === "agent" ? (
            <select
              className="h-9 rounded-lg border border-border2 bg-bg px-3 text-sm sm:col-span-2"
              value={form.scopeID}
              onChange={(e) => setForm((prev) => ({ ...prev, scopeID: e.target.value }))}
            >
              <option value="">Select agent</option>
              {agents.map((agent) => (
                <option key={agent.id} value={agent.id}>
                  {agent.name}
                </option>
              ))}
            </select>
          ) : null}
        </div>
        <div className="mt-3 flex flex-wrap gap-2">
          {EVENT_OPTIONS.map((event) => {
            const checked = form.events.includes(event);
            return (
              <button
                key={event}
                type="button"
                onClick={() =>
                  setForm((prev) => ({
                    ...prev,
                    events: checked ? prev.events.filter((x) => x !== event) : [...prev.events, event],
                  }))
                }
                className={`rounded-full border px-2.5 py-1 text-[11px] ${
                  checked ? "border-ink bg-bg2 text-ink" : "border-border2 text-muted"
                }`}
              >
                {event}
              </button>
            );
          })}
        </div>
        <div className="mt-3 flex items-center justify-between">
          {secretHint ? (
            <div className="text-xs text-success-text">
              Secret (save now): <span className="font-mono">{secretHint}</span>
            </div>
          ) : (
            <div className="text-xs text-subtle">Webhook payloads are signed with `X-MemoryService-Signature`.</div>
          )}
          <button
            type="button"
            disabled={busy}
            onClick={() => void createWebhook()}
            className="rounded-lg bg-ink px-3 py-2 text-xs font-medium text-white disabled:opacity-50"
          >
            Create webhook
          </button>
        </div>
      </div>

      {err ? <div className="mt-4 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-xs text-error">{err}</div> : null}

      <div className="mt-4 space-y-3">
        {!loading && webhooks.length === 0 ? (
          <div className="rounded-xl border border-border bg-bg p-5 text-sm text-muted">
            No webhooks yet. Create one above to receive real-time events in your app.
          </div>
        ) : null}

        {webhooks.map((item) => (
          <details
            key={item.id}
            className="rounded-xl border border-border bg-bg p-4"
            onToggle={(e) => {
              if ((e.currentTarget as HTMLDetailsElement).open) void expandDeliveries(item);
            }}
          >
            <summary className="cursor-pointer list-none">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <div className="truncate font-mono text-[12px] text-ink">{item.url}</div>
                  <div className="mt-1 text-[11px] text-subtle">
                    {item.enabled ? "Active" : "Paused"} · failures: {item.consecutive_failures} · today:{" "}
                    {item.stats?.deliveries_today ?? 0}
                  </div>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {item.events.map((ev) => (
                      <span key={ev} className="rounded-full border border-border2 px-2 py-0.5 text-[10px] text-muted">
                        {ev}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    className="rounded-md border border-border2 px-2 py-1 text-[11px] text-muted"
                    onClick={(e) => {
                      e.preventDefault();
                      void runTest(item);
                    }}
                    disabled={busy}
                  >
                    Test
                  </button>
                  <button
                    type="button"
                    className="rounded-md border border-border2 px-2 py-1 text-[11px] text-muted"
                    onClick={(e) => {
                      e.preventDefault();
                      void toggleWebhook(item, !item.enabled);
                    }}
                    disabled={busy}
                  >
                    {item.enabled ? "Pause" : "Enable"}
                  </button>
                  <button
                    type="button"
                    className="rounded-md border border-error-border px-2 py-1 text-[11px] text-error"
                    onClick={(e) => {
                      e.preventDefault();
                      void removeWebhook(item);
                    }}
                    disabled={busy}
                  >
                    Delete
                  </button>
                </div>
              </div>
            </summary>
            <div className="mt-3 border-t border-border pt-3">
              <div className="mb-2 text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Last deliveries</div>
              <div className="space-y-1">
                {(deliveries[item.id] ?? []).map((row) => (
                  <div key={row.id} className="grid grid-cols-[1fr_auto_auto] gap-2 rounded-md border border-border px-2.5 py-2 text-xs">
                    <div className="min-w-0">
                      <div className="truncate font-mono text-[11px] text-ink">{row.event}</div>
                      <div className="truncate text-[10px] text-subtle">{row.error_text || row.response_body || "—"}</div>
                    </div>
                    <div className="text-[11px] text-subtle">{row.response_status ?? "—"}</div>
                    <div className={row.status === "delivered" ? "text-success-text" : "text-error"}>{row.status}</div>
                  </div>
                ))}
                {(deliveries[item.id] ?? []).length === 0 ? <div className="text-xs text-subtle">No deliveries yet.</div> : null}
              </div>
            </div>
          </details>
        ))}
      </div>
    </div>
  );
}

function StatCard({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border border-border bg-bg px-4 py-3">
      <div className="text-lg font-medium text-ink">{value}</div>
      <div className="mt-1 text-[10px] uppercase tracking-[0.08em] text-subtle">{label}</div>
    </div>
  );
}
