"use client";

import clsx from "clsx";
import { Check, Plus } from "lucide-react";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { ImpersonationBar } from "@/components/dashboard/ImpersonationBar";
import {
  adminImpersonate,
  adminOverview,
  adminUsersList,
  adminWorkersStatus,
  fetchPublicHealth,
  type AdminOverviewDTO,
  type AdminUserRowDTO,
  type AdminWorkersStatusDTO,
} from "@/lib/admin-api";
import { startImpersonationSession } from "@/lib/impersonation";
import { billingMeRequest, listAgents, listInstances, type BillingMeData, type MeUser, type UsageRecentActivityRowDTO } from "@/lib/api";
import { formatFileSize, formatRub, formatStorageGb, formatTokens } from "@/lib/format";
import { getToken } from "@/lib/token";

function formatRenewalDate(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  } catch {
    return iso;
  }
}

function planUsageBarClass(pct: number): string {
  if (pct >= 90) return "bg-error";
  if (pct >= 70) return "bg-warn";
  return "bg-success";
}

function formatRelativeTime(iso: string): string {
  const date = new Date(iso);
  const deltaMs = date.getTime() - Date.now();
  const absMs = Math.abs(deltaMs);
  const minute = 60 * 1000;
  const hour = 60 * minute;
  const day = 24 * hour;
  const rtf = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  if (absMs < hour) return rtf.format(Math.round(deltaMs / minute), "minute");
  if (absMs < day) return rtf.format(Math.round(deltaMs / hour), "hour");
  return rtf.format(Math.round(deltaMs / day), "day");
}

function humanizeOperation(op: string): string {
  const v = op.replace(/[_-]+/g, " ").trim();
  if (!v) return "Event";
  return v.charAt(0).toUpperCase() + v.slice(1);
}

type Props = {
  user: MeUser;
  onLogout: () => void;
};

export function OverviewDashboard({ user, onLogout }: Props) {
  const token = getToken() ?? "";
  const isSuperadmin = user.role === "superadmin";
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);
  const [billing, setBilling] = useState<BillingMeData | null>(null);
  const [recentActivity, setRecentActivity] = useState<UsageRecentActivityRowDTO[]>([]);
  const [adminData, setAdminData] = useState<AdminOverviewDTO | null>(null);
  const [workers, setWorkers] = useState<AdminWorkersStatusDTO | null>(null);
  const [publicHealth, setPublicHealth] = useState<{ status?: string; postgres?: string; version?: string } | null>(null);
  const [impersonateOpen, setImpersonateOpen] = useState(false);
  const [impersonateUsers, setImpersonateUsers] = useState<AdminUserRowDTO[]>([]);
  const [impersonateQuery, setImpersonateQuery] = useState("");
  const [impersonateBusy, setImpersonateBusy] = useState(false);
  const [impersonateErr, setImpersonateErr] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setLoading(true);
    setErr(null);
    try {
      const b = await billingMeRequest(token);
      setBilling(b);
      setRecentActivity(b.recent_activity?.rows ?? []);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load usage");
    }
    try {
      const [inst, ag] = await Promise.all([
        listInstances(token),
        listAgents(token).catch(() => []),
      ]);
      setInstanceCount(Array.isArray(inst) ? inst.length : 0);
      setAgentCount(Array.isArray(ag) ? ag.length : 0);
    } catch {
      setInstanceCount(0);
      setAgentCount(0);
    }
    if (isSuperadmin) {
      try {
        const [ov, ws, ph] = await Promise.all([adminOverview(token), adminWorkersStatus(token), fetchPublicHealth()]);
        setAdminData(ov);
        setWorkers(ws);
        setPublicHealth(ph);
      } catch {
        setAdminData(null);
        setWorkers(null);
        setPublicHealth(null);
      }
    }
    setLoading(false);
  }, [isSuperadmin, token]);

  const openImpersonationPicker = useCallback(async () => {
    if (!token) return;
    setImpersonateOpen(true);
    setImpersonateBusy(true);
    setImpersonateErr(null);
    try {
      const users = await adminUsersList(token, { limit: 50, status: "active" });
      setImpersonateUsers(users.filter((u) => u.role !== "superadmin"));
    } catch (e) {
      setImpersonateErr(e instanceof Error ? e.message : "Could not load users");
      setImpersonateUsers([]);
    } finally {
      setImpersonateBusy(false);
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const plan = billing?.plan;
  const sub = billing?.subscription;
  const buckets = useMemo(() => billing?.buckets ?? [], [billing]);
  const planBucket = useMemo(() => buckets.find((b) => b.bucket_type === "plan"), [buckets]);

  const monthly = plan?.monthly_tokens ?? 0;
  const usedPlan = planBucket?.tokens_used ?? 0;
  const pctPlanUsed = monthly > 0 ? Math.min(100, (usedPlan / monthly) * 100) : 0;
  const showTokenWarn = Boolean(plan && monthly > 0 && pctPlanUsed >= 70);

  const renewalLabel = sub?.current_period_end ? formatRenewalDate(sub.current_period_end) : "—";
  const planLabel = plan ? `${plan.name} plan` : "Free plan";

  const instancesCap = plan?.max_instances ?? 2;
  const instancesDisplayCap = instancesCap >= 100000 ? "∞" : instancesCap;
  const agentsCap = plan?.max_agents ?? 1;
  const agentsDisplayCap = agentsCap >= 100000 ? "∞" : agentsCap;
  const storageCapMb = plan?.max_storage_mb ?? 0;
  const storageCapLabel = storageCapMb > 0 ? formatStorageGb(storageCapMb) : "—";
  const storageUsedBytes = billing?.storage_used_bytes ?? 0;
  const storageLimitBytes = billing?.storage_limit_bytes ?? (storageCapMb > 0 ? storageCapMb * 1024 * 1024 : 0);
  const storageUsedPct = storageLimitBytes > 0 ? Math.min(100, (storageUsedBytes / storageLimitBytes) * 100) : 0;

  const localPart = user.email.split("@")[0] ?? user.email;
  const workerHealth = workers?.health ?? "ok";
  const workerHealthLabel = workerHealth === "error" ? "Issues detected" : workerHealth === "warning" ? "Needs attention" : "All OK";
  const workerDotClass = workerHealth === "error" ? "bg-error" : workerHealth === "warning" ? "bg-warn" : "bg-success";
  const workerTextClass = workerHealth === "error" ? "text-error" : workerHealth === "warning" ? "text-warn-text" : "text-success-text";
  const queueDepth = workers?.queue_depth ?? 0;
  const visibleImpersonateUsers = impersonateUsers.filter((u) => {
    const q = impersonateQuery.trim().toLowerCase();
    if (!q) return true;
    return u.email.toLowerCase().includes(q) || u.id.toLowerCase().includes(q);
  });

  return (
    <div className="min-h-screen bg-bg3 pl-[220px]">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instanceCount}
        agentCount={agentCount}
        isSuperadmin={isSuperadmin}
        onLogout={onLogout}
      />

      <div className="flex min-h-screen flex-col">
        <ImpersonationBar />
        <header className="sticky top-0 z-10 flex h-[52px] items-center justify-between border-b border-border bg-bg px-7">
          <span className="text-[15px] font-medium text-ink">Overview</span>
          <div className="flex items-center gap-2">
            <Link
              href="/instances/new"
              className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bg hover:opacity-90"
            >
              <Plus className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              New instance
            </Link>
          </div>
        </header>

        <div className="max-w-6xl p-7 text-[13px]">
          <div className="mb-6">
            <h1 className="text-2xl font-medium tracking-tight text-ink sm:text-[26px]">Hello, {localPart}</h1>
            <p className="mt-1 text-sm text-subtle">Memory infrastructure for AI agents — your workspace at a glance.</p>
          </div>

          {err ? (
            <div className="mb-5 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-xs text-error">{err}</div>
          ) : null}

          {loading ? (
            <p className="text-sm text-muted">Loading usage…</p>
          ) : (
            <>
              {showTokenWarn ? (
                <div className="mb-5 flex gap-2.5 rounded-lg border border-warn-border bg-warn-bg px-4 py-3 text-xs leading-relaxed text-warn-text">
                  <svg className="mt-0.5 shrink-0" width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                    <path d="M7 1.5L13 12.5H1L7 1.5z" stroke="#ba7517" strokeWidth="1" />
                    <line x1="7" y1="5.5" x2="7" y2="8.5" stroke="#ba7517" strokeWidth="1" />
                    <circle cx="7" cy="10.5" r="0.7" fill="#ba7517" />
                  </svg>
                  <div>
                    <strong>You have used {Math.round(pctPlanUsed)}% of this period&apos;s subscription tokens.</strong> When the
                    balance is exhausted, ingests and queries will pause.{" "}
                    <Link href="/billing" className="font-medium text-accent underline">
                      Open billing
                    </Link>{" "}
                    to buy packages or review your plan. Renewal: {renewalLabel}.
                  </div>
                </div>
              ) : null}

              <section className="mb-8">
                <h2 className="mb-3.5 text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Summary</h2>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
                  <div className="rounded-lg border border-border bg-bg p-4">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-subtle">Tokens available</div>
                    <div className="mt-1 text-2xl font-medium tracking-tight text-ink">
                      {billing != null ? formatTokens(billing.tokens_remaining) : "—"}
                    </div>
                    <div className="mt-2 h-0.5 overflow-hidden rounded-sm bg-bg2">
                      {monthly > 0 ? (
                        <div
                          className={clsx("h-full rounded-sm", planUsageBarClass(pctPlanUsed))}
                          style={{ width: `${pctPlanUsed}%` }}
                        />
                      ) : null}
                    </div>
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      <span className="text-[11px] text-subtle">
                        {monthly > 0 ? `${Math.round(pctPlanUsed)}% of monthly allocation used` : "0% of monthly allocation used"}
                      </span>
                      <span className="rounded-md bg-success-bg px-2 py-0.5 text-[10px] font-medium text-success-text">
                        {plan?.name ?? "Free"} plan
                      </span>
                    </div>
                  </div>

                  <div className="rounded-lg border border-border bg-bg p-4">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-subtle">Current plan</div>
                    <div className="mt-1 text-2xl font-medium tracking-tight text-ink">{plan?.name ?? "—"}</div>
                    <div className="mt-1 text-[12px] text-subtle">
                      {plan ? (
                        <>
                          {formatRub(plan.price_monthly_usd)}/mo · renews {renewalLabel}
                        </>
                      ) : (
                        "Choose a plan in Billing"
                      )}
                    </div>
                    <Link
                      href="/billing"
                      className="mt-3 inline-flex text-[12px] font-medium text-accent hover:underline"
                    >
                      Upgrade plan →
                    </Link>
                  </div>

                  <div className="rounded-lg border border-border bg-bg p-4">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-subtle">Instances</div>
                    <div className="mt-1 text-2xl font-medium tracking-tight text-ink">
                      {instanceCount} / {instancesDisplayCap}
                    </div>
                    <p className="mt-1 text-[12px] text-subtle">
                      {instanceCount === 0 ? "No instances created yet" : `${instanceCount} active`}
                    </p>
                    <p className="mt-1 text-[11px] text-subtle">
                      Agents: {agentCount} / {agentsDisplayCap}
                    </p>
                    <Link href="/instances/new" className="mt-3 inline-block text-[12px] font-medium text-accent hover:underline">
                      Create first →
                    </Link>
                  </div>

                  <div className="rounded-lg border border-border bg-bg p-4">
                    <div className="text-[10px] font-medium uppercase tracking-wide text-subtle">Storage</div>
                    <div className="mt-1 text-2xl font-medium tracking-tight text-ink">{storageCapLabel}</div>
                    <p className="mt-1 text-[12px] text-subtle">
                      {storageLimitBytes > 0
                        ? `${formatFileSize(storageUsedBytes)} used (${Math.round(storageUsedPct)}%)`
                        : "Plan limit"}
                    </p>
                  </div>
                </div>
              </section>

              <section className="mb-8">
                <h2 className="mb-3.5 text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Quick actions</h2>
                <div className="flex flex-wrap gap-2">
                  <Link
                    href="/billing"
                    className="rounded-full bg-ink px-4 py-2 text-[12px] font-medium text-bg hover:opacity-90"
                  >
                    Billing &amp; usage
                  </Link>
                  <Link
                    href="/api-keys"
                    className="rounded-full border border-border2 px-4 py-2 text-[12px] font-medium text-ink hover:bg-bg2"
                  >
                    API keys
                  </Link>
                  <Link
                    href="/instances/new"
                    className="rounded-full border border-border2 px-4 py-2 text-[12px] font-medium text-ink hover:bg-bg2"
                  >
                    New instance
                  </Link>
                  <Link
                    href="/instances"
                    className="rounded-full border border-border2 bg-bg2 px-4 py-2 text-[12px] text-ink hover:bg-bg"
                  >
                    Playground
                  </Link>
                </div>
              </section>

              <section className="mb-8">
                <h2 className="mb-3.5 text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Get started</h2>
                <div className="rounded-lg border border-border bg-bg p-5 sm:p-6">
                  <ol className="space-y-5">
                    <li className="flex gap-3">
                      <div
                        className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-success text-bg"
                        aria-hidden
                      >
                        <Check className="h-4 w-4" strokeWidth={2.5} />
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-ink">Create your account</div>
                        <p className="mt-0.5 text-[12px] text-muted">You&apos;re in. Your workspace is ready to go.</p>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border2 bg-bg2 text-[11px] font-medium text-ink">
                        2
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-ink">Confirm billing &amp; tokens</div>
                        <p className="mt-0.5 text-[12px] text-muted">
                          Review your plan and token balance. Free plan includes 100K tokens to start.
                        </p>
                        <Link href="/billing" className="mt-1.5 inline-block text-[12px] font-medium text-accent hover:underline">
                          Go to Billing →
                        </Link>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <div
                        className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-[11px] font-medium text-ink ${
                          instanceCount > 0 ? "bg-success text-bg" : "border border-border2 bg-bg2"
                        }`}
                        aria-hidden
                      >
                        {instanceCount > 0 ? <Check className="h-4 w-4" strokeWidth={2.5} /> : "3"}
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-ink">Create a memory instance</div>
                        <p className="mt-0.5 text-[12px] text-muted">
                          Spin up RAG or other memory types for your product.
                        </p>
                        <Link href="/instances/new" className="mt-1.5 inline-block text-[12px] font-medium text-accent hover:underline">
                          Create instance →
                        </Link>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border2 bg-bg2 text-[11px] font-medium text-ink">
                        4
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-ink">Issue an API key</div>
                        <p className="mt-0.5 text-[12px] text-muted">Connect your backend or agents securely using a scoped API key.</p>
                        <Link href="/api-keys" className="mt-1.5 inline-block text-[12px] font-medium text-accent hover:underline">
                          Go to API keys →
                        </Link>
                      </div>
                    </li>
                    <li className="flex gap-3">
                      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full border border-border2 bg-bg2 text-[11px] font-medium text-ink">
                        5
                      </div>
                      <div>
                        <div className="text-[13px] font-medium text-ink">Ingest &amp; query</div>
                        <p className="mt-0.5 text-[12px] text-muted">
                          Use an instance playground to add data and run queries with citations.
                        </p>
                      </div>
                    </li>
                  </ol>
                </div>
              </section>

              <div
                className={clsx(
                  "grid gap-6",
                  isSuperadmin ? "lg:grid-cols-12" : "lg:grid-cols-1",
                )}
              >
                <section className={clsx(isSuperadmin ? "lg:col-span-7" : "")}>
                  <div className="mb-3 flex items-center justify-between">
                    <h2 className="text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Recent activity</h2>
                    <Link href="/billing" className="text-[11px] text-subtle hover:underline">
                      View all
                    </Link>
                  </div>
                  {recentActivity.length === 0 ? (
                    <div className="rounded-lg border border-border bg-bg px-5 py-12 text-center">
                      <p className="text-[12px] text-muted">No ingest or query activity in the last 30 days.</p>
                    </div>
                  ) : (
                    <div className="rounded-lg border border-border bg-bg">
                      <ul className="divide-y divide-border">
                        {recentActivity.slice(0, 8).map((item) => (
                          <li key={`${item.id}-${item.created_at}`} className="px-4 py-3">
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0">
                                <p className="truncate text-[13px] font-medium text-ink">
                                  {humanizeOperation(item.operation)}
                                  {item.memory_type ? ` · ${item.memory_type}` : ""}
                                </p>
                                <p className="truncate text-[12px] text-muted">
                                  {item.instance_name ? `${item.instance_name} · ` : ""}
                                  {item.tokens} tokens
                                </p>
                              </div>
                              <span className="shrink-0 text-[11px] text-subtle">{formatRelativeTime(item.created_at)}</span>
                            </div>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}
                </section>

                {isSuperadmin ? (
                  <div className="flex flex-col gap-4 lg:col-span-5">
                    <section>
                      <h2 className="mb-3 text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">Administration</h2>
                      <div className="space-y-4 rounded-lg border border-border bg-bg p-4">
                        <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <div className="text-[13px] font-medium text-ink">Superadmin panel</div>
                            <p className="mt-0.5 text-[12px] text-muted">Manage catalog plans and pricing.</p>
                          </div>
                          <Link
                            href="/superadmin"
                            className="shrink-0 rounded-lg bg-ink px-4 py-2 text-center text-[12px] font-medium text-bg hover:opacity-90"
                          >
                            Superadmin
                          </Link>
                        </div>
                        <div className="flex flex-col gap-2 border-b border-border pb-4 sm:flex-row sm:items-center sm:justify-between">
                          <div>
                            <div className="text-[13px] font-medium text-ink">Impersonate user</div>
                            <p className="mt-0.5 text-[12px] text-muted">View workspace as any user.</p>
                          </div>
                          <button
                            type="button"
                            onClick={() => void openImpersonationPicker()}
                            className="shrink-0 rounded-lg border border-border2 px-4 py-2 text-[12px] text-ink hover:bg-bg2"
                          >
                            Impersonate
                          </button>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[12px] text-muted">Worker health · ingest &amp; gardener</span>
                          <span className={clsx("flex items-center gap-1.5 text-[12px] font-medium", workerTextClass)}>
                            <span className={clsx("h-2 w-2 rounded-full", workerDotClass)} aria-hidden />
                            {workerHealthLabel}
                          </span>
                        </div>
                      </div>
                    </section>

                    <section>
                      <h2 className="mb-3 text-[10px] font-medium uppercase tracking-[0.12em] text-subtle">System status</h2>
                      <div className="space-y-3 rounded-lg border border-border bg-bg p-4 text-[12px]">
                        <div className="flex justify-between gap-4 border-b border-border pb-3">
                          <span className="text-muted">LLM usage (30d)</span>
                          <span className="font-medium text-ink">
                            {adminData ? formatTokens(Number(adminData.usage_tokens_30d)) : "—"}
                          </span>
                        </div>
                        <div className="flex justify-between gap-4 border-b border-border pb-3">
                          <span className="text-muted">Queue depth</span>
                          <span className="font-medium text-ink">{queueDepth}</span>
                        </div>
                        <div className="flex justify-between gap-4">
                          <span className="text-muted">Total registered users</span>
                          <span className="font-medium text-ink">{adminData?.users_total ?? "—"}</span>
                        </div>
                        <div className="flex justify-between gap-4">
                          <span className="text-muted">API / PostgreSQL</span>
                          <span className="font-medium text-ink">
                            {publicHealth?.status === "ok" && publicHealth?.postgres === "ok" ? "Healthy" : "Check health"}
                          </span>
                        </div>
                      </div>
                    </section>
                  </div>
                ) : null}
              </div>
            </>
          )}
        </div>
      </div>
      {impersonateOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal>
          <div className="w-full max-w-2xl rounded-[12px] border border-border bg-bg p-5 shadow-lg">
            <div className="flex items-center justify-between">
              <h2 className="text-[15px] font-medium text-ink">Impersonate user</h2>
              <button
                type="button"
                className="rounded-lg border border-border2 px-3 py-1 text-[12px] text-muted hover:bg-bg2"
                onClick={() => {
                  setImpersonateOpen(false);
                  setImpersonateQuery("");
                  setImpersonateErr(null);
                }}
              >
                Close
              </button>
            </div>
            <p className="mt-1 text-[12px] text-muted">Choose an active user. The action is written to the admin audit log.</p>
            <input
              value={impersonateQuery}
              onChange={(e) => setImpersonateQuery(e.target.value)}
              placeholder="Search by email or UUID"
              className="mt-3 w-full rounded-lg border border-border2 px-3 py-2 text-[13px]"
            />
            {impersonateErr ? (
              <div className="mt-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-[12px] text-error">
                {impersonateErr}
              </div>
            ) : null}
            <div className="mt-3 max-h-[320px] overflow-auto rounded-lg border border-border">
              {impersonateBusy ? (
                <p className="px-3 py-8 text-center text-[12px] text-muted">Loading users…</p>
              ) : visibleImpersonateUsers.length === 0 ? (
                <p className="px-3 py-8 text-center text-[12px] text-muted">No users found.</p>
              ) : (
                <ul className="divide-y divide-border">
                  {visibleImpersonateUsers.map((u) => (
                    <li key={u.id} className="flex items-center justify-between gap-3 px-3 py-2.5">
                      <div className="min-w-0">
                        <p className="truncate text-[13px] font-medium text-ink">{u.email}</p>
                        <p className="truncate text-[11px] text-subtle">{u.id}</p>
                      </div>
                      <button
                        type="button"
                        className="shrink-0 rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bg hover:opacity-90"
                        onClick={() => {
                          setImpersonateBusy(true);
                          setImpersonateErr(null);
                          adminImpersonate(token, u.id)
                            .then((d) => {
                              startImpersonationSession(token, d.access_token, d.user_email);
                              window.location.href = "/";
                            })
                            .catch((e) => setImpersonateErr(e instanceof Error ? e.message : "Impersonation failed"))
                            .finally(() => setImpersonateBusy(false));
                        }}
                      >
                        Open as user
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
