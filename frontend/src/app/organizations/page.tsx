"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { organizationCreate, organizationsList, meRequest, billingMeRequest, type MeUser, type OrganizationAccessDTO, type OrganizationDTO } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function OrganizationsPage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [access, setAccess] = useState<OrganizationAccessDTO | null>(null);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [name, setName] = useState("");
  const [search, setSearch] = useState("");
  const [roleFilter, setRoleFilter] = useState<"all" | "owner" | "member">("all");
  const [sortOrder, setSortOrder] = useState<"name" | "newest">("name");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    const [organizationAccess, billing] = await Promise.all([organizationsList(token), billingMeRequest(token).catch(() => null)]);
    setAccess(organizationAccess);
    if (billing?.plan) setPlanLabel(`${billing.plan.name} plan`);
  }, [token]);

  useEffect(() => {
    if (!token) {
      router.replace("/login");
      return;
    }
    void meRequest(token)
      .then(setUser)
      .catch((e) => {
        const message = e instanceof Error ? e.message : "Could not load account";
        setError(message);
        clearToken();
        router.replace("/login");
      });
    void load()
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load organizations"))
      .finally(() => setLoading(false));
  }, [load, router, token]);

  async function createOrganization(event: React.FormEvent) {
    event.preventDefault();
    if (!token || saving) return;
    setSaving(true);
    setError(null);
    try {
      const created: OrganizationDTO = await organizationCreate(token, name);
      router.push(`/organizations/${created.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create organization");
    } finally {
      setSaving(false);
    }
  }

  const organizations = (access?.organizations ?? [])
    .filter((organization) => roleFilter === "all" || (roleFilter === "member" ? organization.role !== "owner" : organization.role === roleFilter))
    .filter((organization) => `${organization.name} ${organization.description}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => sortOrder === "newest"
      ? b.created_at.localeCompare(a.created_at)
      : a.name.localeCompare(b.name));
  const ownedOrganizations = (access?.organizations ?? []).filter((organization) => organization.role === "owner").length;
  const joinedOrganizations = (access?.organizations ?? []).length - ownedOrganizations;

  if (!user) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg3 text-sm text-muted">
        {loading ? <p>Loading…</p> : <>
          <p role="alert" className="text-error">{error ?? "Could not load account."}</p>
          <Link href="/" className="text-accent underline">Back to dashboard</Link>
        </>}
      </main>
    );
  }

  return (
    <div className="flex min-h-screen pl-[220px]">
      <DashboardSidebar userEmail={user.email} planLabel={planLabel} isSuperadmin={user.role === "superadmin"} />
      <main className="min-w-0 flex-1 p-7">
        <div className="mx-auto max-w-4xl">
          <header className="mb-7">
            <h1 className="text-xl font-medium text-ink">Organizations</h1>
            <p className="mt-1 text-sm text-muted">Create separate workspaces and switch between them. Your personal space and its resources stay separate.</p>
          </header>

          {error ? <div role="alert" className="mb-5 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-sm text-error">{error}</div> : null}
          {loading ? <p className="text-sm text-muted">Loading organizations…</p> : null}

          <div className="mb-5 rounded-lg border border-[#cbdde6] bg-[#eaf2f7] px-4 py-3 text-sm text-[#346b86]"><strong>Your personal workspace stays separate.</strong> Memory, agents, and files are not moved into organizations automatically.</div>
          <div className="mb-6 grid grid-cols-2 gap-3 xl:grid-cols-4">
            <div className="rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">Organizations</p><p className="mt-2 text-2xl font-medium text-ink">{access?.organizations.length ?? 0}</p><p className="mt-1 text-[11px] text-subtle">Accessible workspaces</p></div>
            <div className="rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">Owned organizations</p><p className="mt-2 text-2xl font-medium text-ink">{ownedOrganizations}</p><p className="mt-1 text-[11px] text-subtle">You are the owner</p></div>
            <div className="rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">Memberships</p><p className="mt-2 text-2xl font-medium text-ink">{joinedOrganizations}</p><p className="mt-1 text-[11px] text-subtle">In other organizations</p></div>
            <div className="rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">Creation allowance</p><p className="mt-2 text-lg font-medium text-ink">{access?.max_organizations ? `${ownedOrganizations} / ${access.max_organizations}` : access?.can_create ? "No limit" : "Unavailable"}</p><p className="mt-1 text-[11px] text-subtle">{planLabel}</p></div>
          </div>

          {access?.can_create ? (
            <form onSubmit={(event) => void createOrganization(event)} className="mb-7 rounded-xl border border-border bg-bg p-5">
              <h2 className="text-sm font-medium text-ink">Create an organization</h2>
              <p className="mt-1 text-xs text-muted">
                {access.max_organizations > 0
                  ? `${Math.max(0, access.max_organizations - access.created_organizations)} organization(s) available on this plan.`
                  : "Organization creation is enabled on your plan without a creation limit."}
              </p>
              <div className="mt-4 flex flex-wrap gap-2">
                <input
                  required
                  maxLength={120}
                  value={name}
                  onChange={(event) => setName(event.target.value)}
                  placeholder="Organization name"
                  aria-label="Organization name"
                  className="h-10 min-w-[220px] flex-1 rounded-lg border border-border2 bg-bg px-3 text-sm text-ink focus:border-accent focus:outline-none"
                />
                <button disabled={saving} className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-bg disabled:opacity-60">
                  {saving ? "Creating…" : "Create"}
                </button>
              </div>
            </form>
          ) : null}

          <section>
            <div className="mb-3 flex flex-wrap items-center justify-between gap-3"><h2 className="text-xs font-medium uppercase tracking-wide text-subtle">Your organizations</h2><label className="text-xs text-muted">Sort <select value={sortOrder} onChange={(event) => setSortOrder(event.target.value as "name" | "newest")} className="ml-2 rounded-md border border-border2 bg-bg px-2 py-1.5 text-xs text-ink"><option value="name">Name</option><option value="newest">Newest first</option></select></label></div>
            <div className="mb-4 flex flex-wrap items-center gap-3"><input type="search" value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Search organizations…" aria-label="Search organizations" className="h-10 min-w-[220px] flex-1 rounded-lg border border-border2 bg-bg px-3 text-sm text-ink"/><div className="flex gap-1 rounded-lg bg-bg2 p-1">{(["all", "owner", "member"] as const).map((filter) => <button key={filter} type="button" aria-pressed={roleFilter === filter} onClick={() => setRoleFilter(filter)} className={`rounded-md px-3 py-1.5 text-xs capitalize ${roleFilter === filter ? "bg-bg font-medium text-ink shadow-sm" : "text-muted"}`}>{filter === "owner" ? "Owned" : filter === "member" ? "Member" : "All"}</button>)}</div></div>
            {organizations.length ? (
              <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">
                {organizations.map((organization) => (
                  <Link key={organization.id} href={`/organizations/${organization.id}`} className="rounded-xl border border-border bg-bg p-4 no-underline hover:bg-bg2">
                    <span>
                      <span className="block text-sm font-medium text-ink">{organization.name}</span>
                      <span className="mt-1 block text-xs text-muted">{organization.member_count} member(s) · {organization.role}</span>
                    </span>
                    <span className="mt-4 flex items-center justify-between border-t border-border pt-3 text-xs"><span className="text-subtle">Created {new Date(organization.created_at).toLocaleDateString("en-US")}</span><span className="text-accent">Open →</span></span>
                  </Link>
                ))}
              </div>
            ) : (
              <div className="rounded-lg border border-dashed border-border2 bg-bg px-4 py-8 text-center text-sm text-muted">
                {access?.organizations.length ? "No organizations match your search and filters." : <>No organizations yet. {access?.can_create ? "Create one above." : "Organization creation is not available on your active plan."}</>}
              </div>
            )}
          </section>
        </div>
      </main>
    </div>
  );
}