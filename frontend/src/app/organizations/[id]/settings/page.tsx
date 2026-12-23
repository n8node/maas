"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { meRequest, organizationArchive, organizationGet, organizationInvitationExpiry, organizationSetInvitationExpiry, organizationUpdate, type MeUser, type OrganizationDTO } from "@/lib/api";
import { getToken } from "@/lib/token";

export default function OrganizationSettingsPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [org, setOrg] = useState<OrganizationDTO | null>(null);
  const [expiryDays, setExpiryDays] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    const [me, organization] = await Promise.all([meRequest(token), organizationGet(token, id)]);
    setUser(me);
    setOrg(organization);
    if (organization.role === "owner") setExpiryDays(await organizationInvitationExpiry(token, id));
  }, [id, token]);

  useEffect(() => {
    if (!token) { router.replace("/login"); return; }
    void load().catch((e) => setError(e instanceof Error ? e.message : "Could not load organization settings"));
  }, [load, router, token]);

  async function save(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!org) return;
    const form = new FormData(event.currentTarget);
    setBusy(true); setError(null); setNotice(null);
    try {
      setOrg(await organizationUpdate(token, id, { name: String(form.get("name") ?? ""), description: String(form.get("description") ?? ""), website: String(form.get("website") ?? "") }));
      setNotice("Organization details saved.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save organization settings"); }
    finally { setBusy(false); }
  }

  async function saveExpiry(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (expiryDays == null || expiryDays < 1 || expiryDays > 365) { setError("Enter an invitation expiry between 1 and 365 days."); return; }
    setBusy(true); setError(null); setNotice(null);
    try { await organizationSetInvitationExpiry(token, id, expiryDays); setNotice("Invitation expiry saved."); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not save invitation expiry"); }
    finally { setBusy(false); }
  }

  async function archive() {
    if (!org || !window.confirm(`Archive “${org.name}”? Members will lose access; organization metadata and member records will be retained.`)) return;
    setBusy(true); setError(null);
    try { await organizationArchive(token, id); router.replace("/organizations"); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not archive organization"); setBusy(false); }
  }

  if (!user || !org) return <main className="flex min-h-screen items-center justify-center bg-bg3 p-6 text-sm text-muted">{error ? <div role="alert" className="rounded-lg border border-error-border bg-bg p-5 text-error">{error}<p className="mt-3"><Link href="/organizations" className="text-accent">All organizations</Link></p></div> : "Loading settings…"}</main>;
  const canEdit = org.role === "owner";

  return <div className="flex min-h-screen bg-bg3 pl-[220px] max-[700px]:pl-0"><DashboardSidebar userEmail={user.email} planLabel={org.plan_name || "Organization"} isSuperadmin={user.role === "superadmin"}/><main className="min-w-0 flex-1 p-6 sm:p-7"><div className="w-full">
    <p className="text-xs text-subtle"><Link href={`/organizations/${id}/overview`} className="text-accent no-underline">{org.name}</Link> <span className="px-1">›</span> Organization settings</p><header className="mb-6 mt-3"><h1 className="text-2xl font-medium text-ink">Organization settings</h1><p className="mt-1 text-sm text-muted">Manage organization details and access policies.</p></header>
    {error ? <div role="alert" className="mb-4 rounded-lg border border-error-border bg-error-bg p-3 text-sm text-error">{error}</div> : null}{notice ? <div role="status" className="mb-4 rounded-lg border border-border bg-bg p-3 text-sm text-muted">{notice}</div> : null}
    {!canEdit ? <div className="mb-4 rounded-lg border border-warn-border bg-warn-bg p-4 text-sm text-warn-text">Only the organization owner can edit organization settings. Your role is <strong className="capitalize">{org.role}</strong>.</div> : null}
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      <form onSubmit={(event) => void save(event)} className="rounded-xl border border-border bg-bg p-5"><h2 className="text-sm font-medium text-ink">General information</h2><p className="mt-1 text-xs text-muted">Organization details shown to your members.</p><label className="mt-4 block text-xs font-medium text-ink">Organization name<input name="name" required maxLength={120} disabled={!canEdit || busy} defaultValue={org.name} className="mt-1.5 h-10 w-full rounded-lg border border-border2 bg-bg px-3 text-sm text-ink disabled:bg-bg2"/></label><label className="mt-3 block text-xs font-medium text-ink">Description<textarea name="description" maxLength={2000} rows={4} disabled={!canEdit || busy} defaultValue={org.description} className="mt-1.5 w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-sm text-ink disabled:bg-bg2"/></label><label className="mt-3 block text-xs font-medium text-ink">Website<input name="website" type="url" maxLength={500} disabled={!canEdit || busy} defaultValue={org.website} placeholder="https://example.com" className="mt-1.5 h-10 w-full rounded-lg border border-border2 bg-bg px-3 text-sm text-ink disabled:bg-bg2"/></label><div className="mt-5 flex justify-end"><button disabled={!canEdit || busy} className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-bg disabled:opacity-50">{busy ? "Saving…" : "Save changes"}</button></div></form>
      <div className="space-y-4"><section className="rounded-xl border border-border bg-bg p-5"><h2 className="text-sm font-medium text-ink">Access and ownership</h2><dl className="mt-4 divide-y divide-border text-sm"><div className="flex justify-between gap-3 py-3"><dt className="text-muted">Your role</dt><dd className="capitalize font-medium text-ink">{org.role}</dd></div><div className="flex justify-between gap-3 py-3"><dt className="text-muted">Workspace</dt><dd className="font-medium text-ink">Organization</dd></div><div className="flex justify-between gap-3 py-3"><dt className="text-muted">Plan</dt><dd className="font-medium text-ink">{org.plan_name || "Unavailable"}</dd></div><div className="flex justify-between gap-3 py-3"><dt className="text-muted">Members</dt><dd className="font-medium text-ink">{org.member_count}{org.max_members_per_organization ? ` / ${org.max_members_per_organization}` : ""}</dd></div></dl><Link href={`/organizations/${id}/members`} className="mt-2 inline-block text-sm text-accent no-underline hover:underline">View members →</Link></section>
      {canEdit ? <form onSubmit={(event) => void saveExpiry(event)} className="rounded-xl border border-border bg-bg p-5"><h2 className="text-sm font-medium text-ink">Invitation expiry</h2><p className="mt-1 text-xs text-muted">New and resent invitations expire after this many days.</p><label className="mt-4 block text-xs text-muted">Expiry period (days)<input type="number" min={1} max={365} required value={expiryDays ?? ""} onChange={(event) => setExpiryDays(Number(event.target.value))} className="mt-1.5 h-10 w-full rounded-lg border border-border2 bg-bg px-3 text-sm text-ink"/></label><button disabled={busy || expiryDays == null} className="mt-4 rounded-lg border border-border2 px-4 py-2 text-sm text-ink hover:bg-bg2 disabled:opacity-50">Save expiry</button></form> : null}</div>
      {canEdit ? <section className="rounded-xl border border-error-border bg-bg p-5 xl:col-span-2"><h2 className="text-sm font-medium text-error">Archive organization</h2><p className="mt-1 text-xs text-muted">Archiving revokes workspace access while preserving organization metadata and member records.</p><button type="button" disabled={busy} onClick={() => void archive()} className="mt-4 rounded-lg border border-error-border px-4 py-2 text-sm text-error hover:bg-error-bg disabled:opacity-50">Archive organization</button></section> : null}
    </div>
  </div></main></div>;
}