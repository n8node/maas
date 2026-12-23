"use client";

import { useCallback, useEffect, useState } from "react";

import { adminOrganizationDetails, adminOrganizationRename, adminOrganizationSetStatus, adminOrganizations, type AdminOrganizationDTO, type OrganizationAdminDetailsDTO } from "@/lib/api";
import { adminListPlans, adminOrganizationBilling, adminOrganizationGrantTokens, adminOrganizationSetPlan, type OrganizationBillingAdminDTO, type PlanDTO } from "@/lib/api";
import { formatTokens } from "@/lib/format";
import { getToken } from "@/lib/token";

export default function SuperadminOrganizationsPage() {
  const token = getToken() ?? "";
  const [organizations, setOrganizations] = useState<AdminOrganizationDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busyID, setBusyID] = useState<string | null>(null);
  const [renameID, setRenameID] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const [selected, setSelected] = useState<OrganizationAdminDetailsDTO | null>(null);
  const [detailsErr, setDetailsErr] = useState<string | null>(null);

  async function openDetails(organization: AdminOrganizationDTO) {
    setDetailsErr(null);
    try {
      const details = await adminOrganizationDetails(token, organization.id);
      setSelected(details);
    }
    catch (e) { setDetailsErr(e instanceof Error ? e.message : "Could not load organization details"); }
  }

  const load = useCallback(async () => {
    if (!token) return;
    setError(null);
    try {
      const result = await adminOrganizations(token, { q: query.trim(), limit: 100 });
      setOrganizations(result.organizations);
      setTotal(result.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load organizations");
    }
  }, [query, token]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  async function toggleStatus(organization: AdminOrganizationDTO) {
    const status = organization.status === "suspended" || organization.status === "archived" ? "active" : "suspended";
    setBusyID(organization.id);
    setError(null);
    try {
      if (status === "suspended" && !window.confirm(`Suspend “${organization.name}”? Organization members will lose workspace access.`)) return;
      await adminOrganizationSetStatus(token, organization.id, status);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update organization");
    } finally {
      setBusyID(null);
    }
  }

  async function rename(organization: AdminOrganizationDTO) {
    const nextName = renameValue.trim();
    if (!nextName) return;
    setBusyID(organization.id);
    setError(null);
    try {
      await adminOrganizationRename(token, organization.id, nextName);
      setRenameID(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not rename organization");
    } finally {
      setBusyID(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl text-[13px]">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[15px] font-medium text-ink">Organizations</h1>
          <p className="mt-1 text-[12px] text-muted">Platform management of organization metadata and status. This panel does not expose organization content.</p>
        </div>
        <label className="text-[10px] font-medium uppercase tracking-wide text-subtle">
          Search
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or ID" className="ml-2 h-9 w-56 rounded-lg border border-border2 bg-bg px-3 text-[13px] normal-case text-ink focus:outline-none" />
        </label>
      </header>
      {error ? <div role="alert" className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-xs text-error">{error}</div> : null}
      <div className="mb-2 text-xs text-muted">{total} organization(s)</div>
      <div className="overflow-x-auto rounded-lg border border-border bg-bg">
        <table className="w-full min-w-[740px] border-collapse text-left">
          <thead className="bg-bg2 text-[10px] font-medium uppercase tracking-wide text-subtle">
            <tr>
              <th className="px-4 py-3">Organization</th>
              <th className="px-4 py-3">ID</th>
              <th className="px-4 py-3">Members</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Created</th>
              <th className="px-4 py-3">Owner</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {organizations.map((organization) => (
              <tr key={organization.id} className="border-t border-border">
                <td className="px-4 py-3 font-medium text-ink">
                  {renameID === organization.id ? (
                    <input autoFocus maxLength={120} value={renameValue} onChange={(e) => setRenameValue(e.target.value)} className="h-8 w-full rounded border border-border2 bg-bg px-2 text-xs text-ink" />
                  ) : organization.name}
                </td>
                <td className="px-4 py-3 font-mono text-[10px] text-muted">{organization.id}</td>
                <td className="px-4 py-3 text-muted">{organization.member_count}</td>
                <td className="px-4 py-3 capitalize text-muted">{organization.status}</td>
                <td className="px-4 py-3 text-muted">{new Date(organization.created_at).toLocaleDateString()}</td>
                <td className="px-4 py-3 text-muted">{organization.role || "—"}</td>
                <td className="px-4 py-3">
                  <div className="flex gap-1.5">
                    <button onClick={() => void openDetails(organization)} className="rounded-md border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2">Details</button>
                    {renameID === organization.id ? (
                      <>
                        <button disabled={busyID === organization.id} onClick={() => void rename(organization)} className="rounded-md border border-border2 px-2.5 py-1 text-[11px] text-muted disabled:opacity-50">Save</button>
                        <button onClick={() => setRenameID(null)} className="rounded-md px-2 py-1 text-[11px] text-muted">Cancel</button>
                      </>
                    ) : (
                      <button onClick={() => { setRenameID(organization.id); setRenameValue(organization.name); }} className="rounded-md border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2">Rename</button>
                    )}
                    <button disabled={busyID === organization.id} onClick={() => void toggleStatus(organization)} className="rounded-md border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2 disabled:opacity-50">
                      {organization.status === "suspended" ? "Reactivate" : organization.status === "archived" ? "Restore" : "Suspend"}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {organizations.length === 0 && !error ? <p className="px-4 py-8 text-center text-xs text-muted">No organizations found.</p> : null}
      </div>
      {detailsErr ? <div role="alert" className="mt-4 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-xs text-error">{detailsErr}</div> : null}
      {selected ? <section className="mt-6 rounded-xl border border-border bg-bg p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><h2 className="text-base font-medium text-ink">{selected.organization.name}</h2><p className="mt-1 font-mono text-[10px] text-muted">{selected.organization.id}</p></div><button onClick={() => setSelected(null)} className="rounded-md border border-border2 px-3 py-1.5 text-xs text-muted">Close</button></div><p className="mt-3 text-xs text-muted">Owner: {selected.owner_email || "Unavailable"} · Status: {selected.organization.status} · Created {new Date(selected.organization.created_at).toLocaleDateString("en-US")}</p><div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4"><div className="rounded-lg bg-bg2 p-3"><p className="text-[10px] text-subtle">Members</p><strong>{selected.member_count}</strong></div><div className="rounded-lg bg-bg2 p-3"><p className="text-[10px] text-subtle">Pending invitations</p><strong>{selected.pending_invitation_count}</strong></div><div className="rounded-lg bg-bg2 p-3"><p className="text-[10px] text-subtle">Resources</p><strong>{selected.resource_counts?.instances ?? 0} instances · {selected.resource_counts?.agents ?? 0} agents · {selected.resource_counts?.files ?? 0} files</strong></div><div className="rounded-lg bg-bg2 p-3"><p className="text-[10px] text-subtle">Creator plan</p><strong>{selected.plan_name ?? "—"}</strong><p className="mt-1 text-[10px] text-muted">Used for creation entitlements only; not organization billing.</p></div></div><OrganizationBillingPanel key={selected.organization.id} organizationID={selected.organization.id}/><h3 className="mt-5 text-xs font-medium uppercase tracking-wide text-subtle">Members and roles</h3><div className="mt-2 divide-y divide-border rounded-lg border border-border">{(selected.members ?? []).map((member)=><div key={member.user_id} className="flex justify-between gap-3 px-3 py-2 text-xs"><span>{member.email}</span><span className="capitalize text-muted">{member.role}</span></div>)}</div><h3 className="mt-5 text-xs font-medium uppercase tracking-wide text-subtle">Invitation history</h3><div className="mt-2 divide-y divide-border rounded-lg border border-border">{(selected.invitations ?? []).map((invitation)=><div key={invitation.id} className="flex flex-wrap justify-between gap-3 px-3 py-2 text-xs"><span>{invitation.email} · {invitation.role}</span><span className="capitalize text-muted">{invitation.status} · expires {new Date(invitation.expires_at).toLocaleDateString("en-US")}</span></div>)}{(selected.invitations ?? []).length===0?<p className="px-3 py-4 text-xs text-muted">No invitations.</p>:null}</div><p className="mt-4 text-[11px] text-subtle">Administrative metadata only. Organization resource content is not exposed.</p></section> : null}
    </div>
  );
}

function OrganizationBillingPanel({ organizationID }: { organizationID: string }) {
  const token = getToken() ?? "";
  const [billing, setBilling] = useState<OrganizationBillingAdminDTO | null>(null);
  const [plans, setPlans] = useState<PlanDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [tokens, setTokens] = useState("");
  const [reason, setReason] = useState("");
  const refresh = useCallback(async () => {
    const [finance, planList] = await Promise.all([adminOrganizationBilling(token, organizationID), adminListPlans(token)]);
    setBilling(finance);
    setPlans(planList.filter((plan) => !plan.is_archived));
  }, [organizationID, token]);
  useEffect(() => { void refresh().catch((e) => setError(e instanceof Error ? e.message : "Could not load billing")); }, [refresh]);

  async function assignPlan(planSlug: string) {
    if (!planSlug) return;
    setBusy(true); setError(null);
    try { await adminOrganizationSetPlan(token, organizationID, planSlug); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not assign plan"); }
    finally { setBusy(false); }
  }

  async function grant() {
    const amount = Number(tokens);
    if (!Number.isSafeInteger(amount) || amount <= 0 || !reason.trim()) return;
    setBusy(true); setError(null);
    try { await adminOrganizationGrantTokens(token, organizationID, amount, reason.trim()); setTokens(""); setReason(""); await refresh(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not grant tokens"); }
    finally { setBusy(false); }
  }

  const usage = Array.isArray(billing?.usage) ? billing.usage : [];
  const payments = Array.isArray(billing?.payments) ? billing.payments : [];

  return <section className="mt-5 rounded-xl border border-border bg-bg2 p-4"><div className="flex flex-wrap items-center justify-between gap-3"><div><h3 className="text-sm font-medium text-ink">Organization billing</h3><p className="mt-1 text-xs text-muted">Separate plan, balance and resource usage.</p></div><select aria-label="Assign organization plan" disabled={busy || !billing} value={billing?.summary.plan?.slug ?? ""} onChange={(e) => void assignPlan(e.target.value)} className="h-9 max-w-full rounded-lg border border-border2 bg-bg px-3 text-xs"><option value="">No plan</option>{plans.map((plan) => <option key={plan.id} value={plan.slug}>{plan.name}</option>)}</select></div>{error ? <p role="alert" className="mt-3 text-xs text-error">{error}</p> : null}{billing ? <><div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-4"><div className="rounded-lg border border-border bg-bg p-3"><p className="text-[10px] text-subtle">Subscription</p><strong className="text-sm text-ink">{billing.summary.plan?.name ?? "No plan"}</strong><p className="text-[10px] text-muted">{billing.summary.subscription?.status ?? "Inactive"}</p></div><div className="rounded-lg border border-border bg-bg p-3"><p className="text-[10px] text-subtle">Available tokens</p><strong className="text-sm text-ink">{formatTokens(billing.summary.tokens_remaining)}</strong></div><div className="rounded-lg border border-border bg-bg p-3"><p className="text-[10px] text-subtle">Active memory stores</p><strong className="text-sm text-ink">{billing.active_instances}</strong><p className="text-[10px] text-muted">{formatTokens(billing.summary.storage_used_bytes)} bytes</p></div><div className="rounded-lg border border-border bg-bg p-3"><p className="text-[10px] text-subtle">Grant tokens</p><input value={tokens} inputMode="numeric" onChange={(e) => setTokens(e.target.value)} placeholder="Amount" className="mt-1 h-8 w-full rounded border border-border2 bg-bg px-2 text-xs"/><input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Reason (required)" className="mt-1 h-8 w-full rounded border border-border2 bg-bg px-2 text-xs"/><button type="button" disabled={busy || !tokens || !reason.trim()} onClick={() => void grant()} className="mt-1 rounded bg-ink px-3 py-1 text-[10px] text-bg disabled:opacity-50">Grant</button></div></div><h4 className="mt-4 text-xs font-medium text-ink">Recent usage</h4><div className="mt-2 max-h-40 overflow-auto rounded-lg border border-border bg-bg">{usage.length ? usage.map((row) => <div key={row.id} className="flex flex-wrap justify-between gap-2 border-b border-border px-3 py-2 text-[11px] last:border-0"><span className="break-all text-muted">{row.operation} · {row.memory_type || "memory"}{row.actor_email ? ` · ${row.actor_email}` : ""}</span><strong className="text-ink">{formatTokens(row.tokens)}</strong></div>) : <p className="p-3 text-[11px] text-muted">No resource usage recorded.</p>}</div><h4 className="mt-4 text-xs font-medium text-ink">Financial operations</h4><div className="mt-2 max-h-36 overflow-auto rounded-lg border border-border bg-bg">{payments.length ? payments.map((payment) => <div key={payment.id} className="flex flex-wrap justify-between gap-2 border-b border-border px-3 py-2 text-[11px] last:border-0"><span className="text-muted">{payment.notes || payment.type} · {payment.status}</span><span className="text-ink">{payment.amount_kopecks} {payment.currency}</span></div>) : <p className="p-3 text-[11px] text-muted">No financial operations recorded.</p>}</div></> : <p className="mt-4 text-xs text-muted">Loading organization billing…</p>}</section>;
}