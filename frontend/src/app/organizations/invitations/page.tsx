"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { meRequest, organizationAcceptInvitation, organizationDeclineInvitation, organizationIncomingInvitations, requestEmailVerification, type MeUser, type OrganizationInvitationDTO } from "@/lib/api";
import { getToken } from "@/lib/token";

function date(value: string) { return new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" }); }

export default function InvitationsPage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [invitations, setInvitations] = useState<OrganizationInvitationDTO[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    const currentUser = await meRequest(token);
    setUser(currentUser);
    const list = await organizationIncomingInvitations(token);
    setInvitations(list);
    setError(null);
  }, [token]);

  useEffect(() => {
    if (!token) { router.replace("/login"); return; }
    void load().catch((e) => setError(e instanceof Error ? e.message : "Could not load invitations"));
  }, [load, router, token]);

  async function act(invitation: OrganizationInvitationDTO, action: "accept" | "decline") {
    if (!token) return;
    setBusy(invitation.id); setError(null); setNotice(null);
    try {
      const linkToken = sessionStorage.getItem("mnemoniqa_pending_organization_invitation") ?? "";
      if (action === "accept" && linkToken.length === 64) {
        const id = await organizationAcceptInvitation(token, linkToken);
        sessionStorage.removeItem("mnemoniqa_pending_organization_invitation");
        router.push(`/organizations/${id}/overview`);
        return;
      }
      if (user?.email_verified !== true) { setError("Verify your email address before accepting or declining an invitation."); return; }
      setNotice("Open the secure invitation email link to review this invitation.");
      if (action === "decline" && linkToken.length === 64) {
        await organizationDeclineInvitation(token, linkToken);
        sessionStorage.removeItem("mnemoniqa_pending_organization_invitation");
        await load();
        setNotice("Invitation declined.");
      }
    } catch (e) { setError(e instanceof Error ? e.message : `Could not ${action} invitation`); }
    finally { setBusy(null); }
  }

  async function sendVerification() {
    if (!token) return;
    try { await requestEmailVerification(token); setNotice("Verification email sent. Follow the link, then return to your invitations."); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not send verification email"); }
  }

  const visible = invitations.filter((item) => [item.organization_name, item.invited_by, item.role, item.status, item.email].join(" ").toLowerCase().includes(query.toLowerCase()));
  const pending = visible.filter((item) => item.status === "pending");
  const history = visible.filter((item) => item.status !== "pending");

  if (!user) return <main className="flex min-h-screen items-center justify-center bg-bg3 p-6 text-sm text-muted">{error ? <div className="max-w-lg rounded-lg border border-error-border bg-bg p-5"><p role="alert" className="text-error">{error}</p><button onClick={() => void load().catch((e) => setError(e instanceof Error ? e.message : "Could not load invitations"))} className="mt-3 rounded-md border border-border2 px-3 py-2 text-ink">Retry</button></div> : "Loading invitations…"}</main>;
  return <div className="flex min-h-screen bg-bg3 pl-[220px] max-[700px]:pl-0"><DashboardSidebar userEmail={user.email} planLabel="Free plan" isSuperadmin={user.role === "superadmin"} /><main className="min-w-0 flex-1 p-6 sm:p-7"><div className="w-full text-[13px]"><header className="mb-6"><p className="text-xs text-subtle">Account <span className="px-1">›</span> Invitations</p><h1 className="mt-2 text-2xl font-medium tracking-tight text-ink">Invitations</h1><p className="mt-1 text-sm text-muted">Review invitations to join organization workspaces. Personal resources stay separate.</p></header>
    {!user.email_verified ? <div className="mb-5 rounded-lg border border-warn-border bg-warn-bg p-4 text-sm text-warn-text"><p>Verify your email address before accepting or declining invitations.</p><button onClick={() => void sendVerification()} className="mt-2 rounded-md border border-warn-border px-3 py-1.5">Send verification email</button></div> : null}
    {error ? <div role="alert" className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-sm text-error">{error}<button onClick={() => void load().catch((e) => setError(e instanceof Error ? e.message : "Could not load invitations"))} className="ml-3 underline">Retry</button></div> : null}{notice ? <div role="status" className="mb-4 rounded-lg border border-border bg-bg px-4 py-3 text-sm text-muted">{notice}</div> : null}
    <div className="mb-6 flex flex-wrap items-center gap-3"><input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search invitations…" aria-label="Search invitations" className="h-10 min-w-0 flex-1 rounded-lg border border-border2 bg-bg px-3 text-sm text-ink"/><span className="text-xs text-muted">{pending.length} pending</span></div>
    <section><div className="mb-3 flex items-center justify-between"><h2 className="text-sm font-medium text-ink">Pending invitations <span className="ml-1 rounded-full bg-[#f5f0df] px-2 py-1 text-[10px] text-[#8b742f]">{pending.length}</span></h2></div>{pending.length ? <div className="grid grid-cols-1 gap-3 xl:grid-cols-2">{pending.map((invitation) => <article key={invitation.id} className="rounded-xl border border-border bg-bg p-5"><div className="flex min-w-0 items-start gap-3"><div className="grid size-11 shrink-0 place-items-center rounded-lg bg-accent-bg text-sm font-semibold text-accent">{(invitation.organization_name ?? "O").slice(0,2).toUpperCase()}</div><div className="min-w-0 flex-1"><h3 className="break-words text-base font-medium text-ink">{invitation.organization_name ?? "Organization"}</h3><p className="mt-1 break-words text-xs text-muted">Invited by {invitation.invited_by || "organization administrator"}</p><p className="mt-1 break-all text-xs text-muted">{invitation.email}</p><p className="mt-2 text-xs text-muted">Role: <span className="capitalize">{invitation.role}</span> · Expires {date(invitation.expires_at)}</p></div><span className="shrink-0 rounded-full bg-[#f5f0df] px-2 py-1 text-[10px] font-medium text-[#8b742f]">Pending</span></div><div className="mt-4 flex flex-wrap justify-end gap-2"><button disabled={busy === invitation.id} onClick={() => void act(invitation,"decline")} className="rounded-lg border border-border2 px-3 py-2 text-xs text-muted disabled:opacity-50">Decline</button><button disabled={busy === invitation.id || !user.email_verified} onClick={() => void act(invitation,"accept")} className="rounded-lg bg-ink px-3 py-2 text-xs font-medium text-bg disabled:opacity-50">{busy === invitation.id ? "Working…" : "Accept invitation"}</button></div></article>)}</div> : <div className="rounded-xl border border-dashed border-border2 bg-bg p-8 text-center text-sm text-muted">No pending invitations for <strong>{user.email}</strong>. Sign in with the email address that received the invitation; invitations sent to another address are not shown here.</div>}</section>
    <section className="mt-8"><h2 className="mb-3 text-sm font-medium text-ink">Invitation history</h2><div className="overflow-x-auto rounded-xl border border-border bg-bg"><table className="w-full min-w-[640px] border-collapse text-left text-[13px]"><thead className="bg-bg2 text-[10px] font-medium uppercase tracking-wide text-subtle"><tr><th className="px-4 py-3">Organization</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Invited by</th><th className="px-4 py-3">Date</th><th className="px-4 py-3">Status</th></tr></thead><tbody>{history.map((invitation)=><tr key={invitation.id} className="border-t border-border"><td className="px-4 py-3 font-medium text-ink">{invitation.organization_name ?? "Organization"}</td><td className="px-4 py-3 capitalize text-muted">{invitation.role}</td><td className="px-4 py-3 text-muted">{invitation.invited_by || "—"}</td><td className="px-4 py-3 text-muted">{date(invitation.created_at)}</td><td className="px-4 py-3"><span className="rounded-full bg-bg2 px-2 py-1 text-[10px] capitalize text-muted">{invitation.status}</span></td></tr>)}</tbody></table>{history.length===0?<p className="px-4 py-8 text-center text-sm text-muted">No invitation history yet.</p>:null}</div></section>
  </div></main></div>;
}
