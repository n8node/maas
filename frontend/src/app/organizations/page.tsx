"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { billingMeRequest, meRequest, organizationCreate, organizationsList, type BillingMeData, type MeUser, type OrganizationAccessDTO, type OrganizationDTO } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

function date(value: string) {
  return new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

function initials(name: string) {
  return name.trim().split(/\s+/).slice(0, 2).map((part) => part[0]).join("").toUpperCase() || "O";
}

export default function OrganizationsPage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [access, setAccess] = useState<OrganizationAccessDTO | null>(null);
  const [billing, setBilling] = useState<BillingMeData | null>(null);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "owner" | "member">("all");
  const [sortOrder, setSortOrder] = useState<"name" | "newest">("name");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    const [organizationAccess, currentUser, currentBilling] = await Promise.all([
      organizationsList(token),
      meRequest(token),
      billingMeRequest(token).catch(() => null),
    ]);
    setAccess(organizationAccess);
    setUser(currentUser);
    setBilling(currentBilling);
  }, [token]);

  useEffect(() => {
    if (!token) { router.replace("/login"); return; }
    void load()
      .catch((e) => {
        const message = e instanceof Error ? e.message : "Could not load organizations";
        setError(message);
        if (/session|unauthorized|token/i.test(message)) { clearToken(); router.replace("/login"); }
      })
      .finally(() => setLoading(false));
  }, [load, router, token]);

  async function createOrganization(event: React.FormEvent) {
    event.preventDefault();
    if (!token || saving) return;
    setSaving(true);
    setError(null);
    try {
      const created = await organizationCreate(token, name.trim(), description.trim());
      router.push(`/organizations/${created.id}/overview`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create organization");
    } finally {
      setSaving(false);
    }
  }

  const allOrganizations = useMemo(() => access?.organizations ?? [], [access]);
  const organizations = useMemo(() => allOrganizations
    .filter((organization) => roleFilter === "all" || (roleFilter === "member" ? organization.role !== "owner" : organization.role === roleFilter))
    .filter((organization) => `${organization.name} ${organization.description} ${organization.website} ${organization.plan_name ?? ""}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => sortOrder === "newest" ? b.created_at.localeCompare(a.created_at) : a.name.localeCompare(b.name)),
  [allOrganizations, roleFilter, search, sortOrder]);
  const owned = allOrganizations.filter((organization) => organization.role === "owner").length;
  const memberships = allOrganizations.length - owned;
  const allowance = access?.max_organizations ? `${access.created_organizations} / ${access.max_organizations}` : access?.can_create ? "No limit" : "Unavailable";
  const canCreate = access?.can_create === true;
  const planLabel = billing?.plan?.name ? `${billing.plan.name} plan` : "Free plan";

  if (!user) return <main className="flex min-h-screen items-center justify-center bg-bg3 p-6 text-sm text-muted">{loading ? "Loading organizations…" : <div className="max-w-lg text-center"><p role="alert" className="text-error">{error ?? "Could not load account."}</p><Link href="/" className="mt-3 inline-block text-accent underline">Back to dashboard</Link></div>}</main>;

  const stat = (label: string, value: string | number, hint: string) => <div className="min-w-0 rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">{label}</p><p className="mt-2 break-words text-2xl font-medium text-ink">{value}</p><p className="mt-1 text-[11px] text-subtle">{hint}</p></div>;
  const openCreate = () => { setError(null); setCreateOpen(true); };

  return <div className="flex min-h-screen bg-bg3 pl-[220px] max-[700px]:pl-0">
    <DashboardSidebar userEmail={user.email} planLabel={planLabel} isSuperadmin={user.role === "superadmin"} />
    <main className="min-w-0 flex-1 p-6 sm:p-7">
      <header className="mb-6 flex flex-wrap items-center justify-between gap-4">
        <div><p className="text-xs text-subtle">Account <span className="px-1">›</span> Organizations</p><h1 className="mt-2 text-2xl font-medium tracking-tight text-ink">Organizations</h1><p className="mt-1 text-sm text-muted">Create separate workspaces and switch between them. Personal resources stay separate.</p></div>
        <button type="button" onClick={openCreate} disabled={!canCreate} title={!canCreate ? "Organization creation is not available on your plan." : undefined} className="rounded-lg bg-ink px-4 py-2.5 text-sm font-medium text-bg disabled:cursor-not-allowed disabled:opacity-50">＋ New organization</button>
      </header>
      {error ? <div role="alert" className="mb-5 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-sm text-error">{error}</div> : null}
      {!canCreate ? <div className="mb-5 rounded-lg border border-warn-border bg-warn-bg px-4 py-3 text-sm text-warn-text">Organization creation is not available on your active plan, or your organization limit has been reached.</div> : null}
      <div className="mb-6 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stat("Organizations", allOrganizations.length, "Accessible workspaces")}
        {stat("Owned organizations", owned, "You are the owner")}
        {stat("Memberships", memberships, "In other organizations")}
        {stat("Creation allowance", allowance, planLabel)}
      </div>
      <div className="mb-5 rounded-lg border border-[#cbdde6] bg-[#eaf2f7] px-4 py-3 text-sm text-[#346b86]"><strong>Your personal workspace stays separate.</strong> Memory, agents, and files are never moved into an organization automatically.</div>
      <section>
        <div className="mb-3 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-sm font-medium text-ink">Your organizations</h2><p className="mt-1 text-xs text-muted">Open an organization to see its workspace overview.</p></div><label className="text-xs text-muted">Sort<select value={sortOrder} onChange={(event) => setSortOrder(event.target.value as "name" | "newest")} className="ml-2 rounded-md border border-border2 bg-bg px-2 py-2 text-xs text-ink"><option value="name">Name</option><option value="newest">Newest first</option></select></label></div>
        <div className="mb-4 flex flex-wrap items-center gap-3"><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search organizations…" aria-label="Search organizations" className="h-10 min-w-0 flex-1 rounded-lg border border-border2 bg-bg px-3 text-sm text-ink"/><div className="flex gap-1 rounded-lg bg-bg2 p-1">{(["all", "owner", "member"] as const).map((filter) => <button key={filter} type="button" aria-pressed={roleFilter === filter} onClick={() => setRoleFilter(filter)} className={`rounded-md px-3 py-1.5 text-xs ${roleFilter === filter ? "bg-bg font-medium text-ink shadow-sm" : "text-muted"}`}>{filter === "owner" ? "Owned" : filter === "member" ? "Member" : "All"}</button>)}</div></div>
        {loading ? <p className="py-8 text-center text-sm text-muted">Loading organizations…</p> : <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
          {organizations.map((organization: OrganizationDTO) => <article key={organization.id} className="flex min-w-0 flex-col rounded-xl border border-border bg-bg">
            <Link href={`/organizations/${organization.id}/overview`} className="flex min-w-0 flex-1 gap-3 p-5 no-underline hover:bg-bg2"><span className="grid size-11 shrink-0 place-items-center rounded-lg bg-accent-bg text-sm font-semibold text-accent">{initials(organization.name)}</span><span className="min-w-0 flex-1"><strong className="block break-words text-base font-medium text-ink">{organization.name}</strong><span className="mt-1 block break-words text-xs text-muted">{organization.description || "No description provided."}</span><span className="mt-3 flex flex-wrap gap-2"><span className="rounded-full bg-accent-bg px-2 py-1 text-[10px] capitalize text-accent">{organization.role}</span><span className="rounded-full bg-bg2 px-2 py-1 text-[10px] text-muted">{organization.plan_name || "Plan unavailable"}</span><span className="rounded-full bg-bg2 px-2 py-1 text-[10px] text-muted">{organization.member_count} {organization.member_count === 1 ? "member" : "members"}</span></span></span></Link>
            <footer className="flex flex-wrap items-center justify-between gap-3 border-t border-border px-5 py-3 text-xs"><span className="text-subtle">Created {date(organization.created_at)}</span><div className="flex items-center gap-3"><Link href={`/organizations/${organization.id}/settings`} className="text-muted no-underline hover:text-ink">Settings</Link><Link href={`/organizations/${organization.id}/overview`} className="font-medium text-accent no-underline">Open →</Link></div></footer>
          </article>)}
          {canCreate ? <button type="button" onClick={openCreate} className="flex min-h-[190px] flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-border2 bg-bg/60 p-6 text-center hover:border-accent hover:bg-bg"><span className="grid size-10 place-items-center rounded-full border border-border2 text-xl text-muted">＋</span><strong className="text-sm font-medium text-ink">New organization</strong><span className="text-xs text-muted">Create a separate workspace</span></button> : null}
          {organizations.length === 0 && !canCreate ? <div className="col-span-full rounded-lg border border-dashed border-border2 bg-bg px-4 py-10 text-center text-sm text-muted">{allOrganizations.length ? "No organizations match your search and filters." : "No organizations are available on this account."}</div> : null}
        </div>}
      </section>
    </main>
    {createOpen ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget) setCreateOpen(false); }}><section role="dialog" aria-modal="true" aria-labelledby="create-organization-title" className="w-full max-w-lg rounded-xl border border-border bg-bg shadow-2xl">
      <header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4"><div><h2 id="create-organization-title" className="text-lg font-medium text-ink">Create organization</h2><p className="mt-1 text-xs text-muted">A separate workspace will be created.</p></div><button type="button" aria-label="Close" onClick={() => setCreateOpen(false)} className="rounded-md px-2 text-xl text-muted hover:bg-bg2">×</button></header>
      <form onSubmit={(event) => void createOrganization(event)}><div className="space-y-4 p-5"><label className="block text-xs font-medium text-ink">Organization name *<input autoFocus required maxLength={120} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Northstar Studio" className="mt-1.5 h-10 w-full rounded-lg border border-border2 bg-bg px-3 text-sm text-ink"/></label><label className="block text-xs font-medium text-ink">Description<textarea maxLength={2000} rows={3} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="A short description of this workspace" className="mt-1.5 w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-sm text-ink"/><span className="mt-1 block text-[11px] font-normal text-subtle">Optional. You can change this later.</span></label><div className="rounded-lg border border-[#cbdde6] bg-[#eaf2f7] p-3 text-xs text-[#346b86]">Personal memory, agents, and files remain in your personal workspace.</div><p className="text-xs text-muted">You will be the owner · {access?.created_organizations ?? 0} organizations created {access?.max_organizations ? `of ${access.max_organizations}` : "(no creation limit)"} · {planLabel}</p></div><footer className="flex justify-end gap-2 border-t border-border px-5 py-4"><button type="button" onClick={() => setCreateOpen(false)} className="rounded-lg border border-border2 px-4 py-2 text-sm text-ink">Cancel</button><button type="submit" disabled={saving || !name.trim()} className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-bg disabled:opacity-50">{saving ? "Creating…" : "Create organization"}</button></footer></form>
    </section></div> : null}
  </div>;
}