"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { meRequest, organizationGet, type MeUser, type OrganizationDTO } from "@/lib/api";
import { getToken } from "@/lib/token";

function date(value: string) {
  return new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export default function OrganizationOverviewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [org, setOrg] = useState<OrganizationDTO | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    const [me, organization] = await Promise.all([meRequest(token), organizationGet(token, id)]);
    setUser(me);
    setOrg(organization);
  }, [id, token]);

  useEffect(() => {
    if (!token) { router.replace("/login"); return; }
    void load().catch((e) => setError(e instanceof Error ? e.message : "Could not load organization"));
  }, [load, router, token]);

  if (!user || !org) return <main className="flex min-h-screen items-center justify-center bg-bg3 p-6 text-sm text-muted">{error ? <div role="alert" className="rounded-lg border border-error-border bg-bg p-5 text-error">{error}<p className="mt-3"><Link href="/organizations" className="text-accent">All organizations</Link></p></div> : "Loading organization…"}</main>;

  const stat = (label: string, value: string | number, hint: string) => <div className="min-w-0 rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">{label}</p><strong className="mt-2 block break-words text-2xl font-medium text-ink">{value}</strong><p className="mt-1 text-[11px] text-subtle">{hint}</p></div>;

  return <div className="flex min-h-screen bg-bg3 pl-[220px] max-[700px]:pl-0"><DashboardSidebar userEmail={user.email} planLabel={org.plan_name || "Organization"} isSuperadmin={user.role === "superadmin"}/><main className="min-w-0 flex-1 p-6 sm:p-7">
    <div className="w-full">
      <p className="text-xs text-subtle"><Link href="/organizations" className="text-accent no-underline">Organizations</Link> <span className="px-1">›</span> Overview</p>
      <header className="mt-3 flex flex-wrap items-center justify-between gap-3"><div><div className="text-xs capitalize text-muted">{org.role} · Organization workspace</div><h1 className="mt-1 break-words text-2xl font-medium text-ink">{org.name}</h1><p className="mt-1 text-sm text-muted">{org.description || "No description provided."}</p></div>{org.role === "owner" ? <Link href={`/organizations/${id}/settings`} className="rounded-lg border border-border2 bg-bg px-3 py-2 text-xs text-ink no-underline hover:bg-bg2">Organization settings</Link> : null}</header>
      {error ? <div role="alert" className="mt-4 rounded-lg border border-error-border bg-error-bg p-3 text-sm text-error">{error}</div> : null}
      <div className="mt-5 rounded-lg border border-[#cbdde6] bg-[#eaf2f7] p-4 text-sm text-[#346b86]"><strong>You are working in an organization.</strong> Personal resources and resources from other workspaces are not shown here.</div>
      <div className="mt-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {stat("Memory instances", org.resource_counts?.instances ?? 0, "Organization-owned resources")}
        {stat("Agents", org.resource_counts?.agents ?? 0, "Organization-owned agents")}
        {stat("Files", org.resource_counts?.files ?? 0, "Organization-owned files")}
        {stat("Members", org.member_count, "Current organization membership")}
      </div>
      <div className="mt-6 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section className="rounded-xl border border-border bg-bg p-5"><h2 className="text-sm font-medium text-ink">About this organization</h2><dl className="mt-4 divide-y divide-border text-sm"><div className="flex flex-wrap justify-between gap-2 py-3"><dt className="text-muted">Organization name</dt><dd className="break-all text-right font-medium text-ink">{org.name}</dd></div><div className="flex flex-wrap justify-between gap-2 py-3"><dt className="text-muted">Your role</dt><dd className="capitalize text-right font-medium text-ink">{org.role}</dd></div><div className="flex flex-wrap justify-between gap-2 py-3"><dt className="text-muted">Plan</dt><dd className="text-right font-medium text-ink">{org.plan_name || "Unavailable"}</dd></div><div className="flex flex-wrap justify-between gap-2 py-3"><dt className="text-muted">Description</dt><dd className="max-w-[65%] break-words text-right text-ink">{org.description || "—"}</dd></div><div className="flex flex-wrap justify-between gap-2 py-3"><dt className="text-muted">Website</dt><dd className="max-w-[65%] break-all text-right text-ink">{org.website || "—"}</dd></div><div className="flex flex-wrap justify-between gap-2 py-3"><dt className="text-muted">Created</dt><dd className="text-right text-ink">{date(org.created_at)}</dd></div></dl></section>
        <section className="rounded-xl border border-border bg-bg p-5"><h2 className="text-sm font-medium text-ink">Workspace resources</h2><p className="mt-1 text-xs text-muted">Resources in this workspace use organization ownership, member access checks, and shared plan entitlements. Personal resources remain private.</p><div className="mt-4 flex flex-wrap gap-2"><Link href={`/organizations/${id}/instances`} className="rounded-lg border border-border2 bg-bg px-3 py-2 text-xs text-ink no-underline hover:bg-bg2">Browse instances</Link><Link href={`/organizations/${id}/agents`} className="rounded-lg border border-border2 bg-bg px-3 py-2 text-xs text-ink no-underline hover:bg-bg2">Browse agents</Link><Link href={`/organizations/${id}/files`} className="rounded-lg border border-border2 bg-bg px-3 py-2 text-xs text-ink no-underline hover:bg-bg2">Browse files</Link></div></section>
      </div>
      <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2"><Link href={`/organizations/${id}/members`} className="rounded-xl border border-border bg-bg p-5 text-sm font-medium text-ink no-underline hover:bg-bg2">Manage members <span className="float-right text-accent">→</span><span className="mt-1 block text-xs font-normal text-muted">View roles, invitations, and available seats.</span></Link>{org.role === "owner" || org.role === "admin" ? <Link href={`/organizations/${id}/settings`} className="rounded-xl border border-border bg-bg p-5 text-sm font-medium text-ink no-underline hover:bg-bg2">Organization settings <span className="float-right text-accent">→</span><span className="mt-1 block text-xs font-normal text-muted">Edit organization details and access settings.</span></Link> : null}</div>
    </div>
  </main></div>;
}