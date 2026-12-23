"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { meRequest, organizationCreateInvitation, organizationGet, organizationInvitations, organizationLeave, organizationMembers, organizationRemoveMember, organizationResendInvitation, organizationRevokeInvitation, organizationUpdateMemberRole, type MeUser, type OrganizationDTO, type OrganizationInvitationDTO, type OrganizationMemberDTO } from "@/lib/api";
import { getToken } from "@/lib/token";

function shortDate(value: string) {
  return new Date(value).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export default function OrganizationMembersPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [org, setOrg] = useState<OrganizationDTO | null>(null);
  const [members, setMembers] = useState<OrganizationMemberDTO[]>([]);
  const [invitations, setInvitations] = useState<OrganizationInvitationDTO[]>([]);
  const [query, setQuery] = useState("");
  const [tab, setTab] = useState<"members" | "sent">("members");
  const [status, setStatus] = useState("all");
  const [error, setError] = useState<string | null>(null);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [inviteEmail, setInviteEmail] = useState("");
  const [inviteRole, setInviteRole] = useState<"member" | "admin">("member");
  const [inviteBusy, setInviteBusy] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    const [me, organization, list] = await Promise.all([meRequest(token), organizationGet(token, id), organizationMembers(token, id)]);
    setUser(me);
    setOrg(organization);
    setMembers(list);
    if (organization.role === "owner" || organization.role === "admin") setInvitations(await organizationInvitations(token, id));
    else setInvitations([]);
  }, [id, token]);

  useEffect(() => {
    if (!token) { router.replace("/login"); return; }
    void load().catch((e) => setError(e instanceof Error ? e.message : "Could not load organization members"));
  }, [load, router, token]);

  async function leave() {
    if (!window.confirm("Leave this organization? Your personal resources will remain unchanged.")) return;
    try { await organizationLeave(token, id); router.replace("/organizations"); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not leave organization"); }
  }
  async function remove(member: OrganizationMemberDTO) {
    if (!window.confirm(`Remove ${member.email} from this organization?`)) return;
    try { await organizationRemoveMember(token, id, member.user_id); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not remove member"); }
  }
  async function changeRole(member: OrganizationMemberDTO, role: "admin" | "member") {
    try { await organizationUpdateMemberRole(token, id, member.user_id, role); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not change member role"); }
  }
  async function revoke(invitation: OrganizationInvitationDTO) {
    if (!window.confirm(`Revoke the invitation to ${invitation.email}?`)) return;
    try { await organizationRevokeInvitation(token, id, invitation.id); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not revoke invitation"); }
  }
  async function resend(invitation: OrganizationInvitationDTO) {
    try { await organizationResendInvitation(token, id, invitation.id); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not resend invitation"); }
  }
  async function invite(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !hasAvailableSeats || inviteBusy) return;
    setInviteBusy(true); setError(null);
    try {
      await organizationCreateInvitation(token, id, inviteEmail.trim(), inviteRole);
      setInviteEmail(""); setInviteRole("member"); setInviteOpen(false); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not send invitation"); }
    finally { setInviteBusy(false); }
  }

  const canManage = org?.role === "owner" || org?.role === "admin";
  const pendingInvitations = invitations.filter((invitation) => invitation.status === "pending" && Date.parse(invitation.expires_at) > Date.now()).length;
  const memberLimit = org?.max_members_per_organization ?? 0;
  const hasAvailableSeats = memberLimit === 0 || (org?.member_count ?? 0) + pendingInvitations < memberLimit;
  const availableSeats = memberLimit === 0 ? "Unlimited" : Math.max(0, memberLimit - (org?.member_count ?? 0) - pendingInvitations);
  const filteredMembers = useMemo(() => members.filter((member) => `${member.email} ${member.role}`.toLowerCase().includes(query.toLowerCase())), [members, query]);
  const filteredInvitations = useMemo(() => invitations.filter((invitation) => (status === "all" || invitation.status === status) && `${invitation.email} ${invitation.role} ${invitation.invited_by ?? ""} ${invitation.status}`.toLowerCase().includes(query.toLowerCase())), [invitations, query, status]);

  if (!user || !org) return <main className="flex min-h-screen items-center justify-center bg-bg3 p-6 text-sm text-muted">{error ? <div role="alert" className="rounded-lg border border-error-border bg-bg p-5 text-error">{error}<p className="mt-3"><Link href="/organizations" className="text-accent">All organizations</Link></p></div> : "Loading members…"}</main>;
  const stat = (label: string, value: string | number, hint: string) => <div className="min-w-0 rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">{label}</p><strong className="mt-2 block break-words text-2xl font-medium text-ink">{value}</strong><p className="mt-1 text-[11px] text-subtle">{hint}</p></div>;

  return <div className="flex min-h-screen bg-bg3 pl-[220px] max-[700px]:pl-0"><DashboardSidebar userEmail={user.email} planLabel={org.plan_name || "Organization"} isSuperadmin={user.role === "superadmin"}/><main className="min-w-0 flex-1 p-6 sm:p-7"><div className="w-full">
    <p className="text-xs text-subtle"><Link href={`/organizations/${id}/overview`} className="text-accent no-underline">{org.name}</Link> <span className="px-1">›</span> Members</p>
    <header className="mb-5 mt-3 flex flex-wrap items-center justify-between gap-3"><div><h1 className="text-2xl font-medium text-ink">Members</h1><p className="mt-1 text-sm text-muted">{org.name} · Manage membership and invitations.</p></div>{canManage ? <button type="button" disabled={!hasAvailableSeats} onClick={() => { setInviteOpen(true); setError(null); }} className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-bg disabled:cursor-not-allowed disabled:opacity-50">＋ Invite member</button> : null}</header>
    {error ? <div role="alert" className="mb-4 rounded-lg border border-error-border bg-error-bg p-3 text-sm text-error">{error}</div> : null}
    <div className="mb-5 grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">{stat("Active members", members.length, "Includes the owner")}{stat("Pending invitations", canManage ? pendingInvitations : "—", canManage ? "Reserved seats" : "Visible to managers")}{stat("Member allowance", `${org.member_count} / ${memberLimit > 0 ? memberLimit : "Unlimited"}`, "Current organization plan")}{stat("Available seats", canManage ? availableSeats : "—", canManage ? "After pending invitations" : "Visible to managers")}</div>
    {canManage && !hasAvailableSeats ? <div role="status" className="mb-4 rounded-lg border border-warn-border bg-warn-bg p-4 text-sm text-warn-text">The member limit has been reached. Revoke an unused invitation or change the organization plan to invite more people.</div> : null}
    <div className="mb-4 flex flex-wrap items-end justify-between gap-3 border-b border-border"><div className="flex gap-1"><button type="button" onClick={() => { setTab("members"); setQuery(""); }} className={`rounded-t-md px-4 py-2.5 text-xs ${tab === "members" ? "border-b-2 border-ink font-medium text-ink" : "text-muted"}`}>Members <span className="ml-1 rounded bg-bg2 px-1.5 py-0.5">{members.length}</span></button>{canManage ? <button type="button" onClick={() => { setTab("sent"); setQuery(""); }} className={`rounded-t-md px-4 py-2.5 text-xs ${tab === "sent" ? "border-b-2 border-ink font-medium text-ink" : "text-muted"}`}>Sent invitations <span className="ml-1 rounded bg-bg2 px-1.5 py-0.5">{invitations.length}</span></button> : null}</div></div>
    <div className="mb-3 flex flex-wrap gap-3"><input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={tab === "members" ? "Search members…" : "Search invitations…"} aria-label={tab === "members" ? "Search members" : "Search invitations"} className="h-10 min-w-0 flex-1 rounded-lg border border-border2 bg-bg px-3 text-sm text-ink"/>{tab === "sent" ? <label className="flex items-center gap-2 text-xs text-muted">Status<select value={status} onChange={(event) => setStatus(event.target.value)} className="h-10 rounded-lg border border-border2 bg-bg px-2"><option value="all">All statuses</option>{["pending", "accepted", "declined", "revoked", "expired"].map((item) => <option key={item} value={item}>{item[0].toUpperCase() + item.slice(1)}</option>)}</select></label> : null}</div>
    {tab === "members" ? <div className="overflow-x-auto rounded-xl border border-border bg-bg"><table className="w-full min-w-[680px] text-left text-xs"><thead className="bg-bg2 text-[10px] uppercase tracking-wide text-subtle"><tr><th className="px-4 py-3">Member</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Joined</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th></tr></thead><tbody>{filteredMembers.map((member) => <tr key={member.user_id} className="border-t border-border"><td className="px-4 py-3"><strong className="break-all text-ink">{member.email}</strong></td><td className="px-4 py-3"><span className="rounded-full bg-bg2 px-2 py-1 capitalize text-muted">{member.role}</span></td><td className="px-4 py-3 text-muted">{shortDate(member.created_at)}</td><td className="px-4 py-3 text-success-text">Active</td><td className="px-4 py-3"><div className="flex flex-wrap justify-end gap-2">{org.role === "owner" && member.role !== "owner" ? <select aria-label={`Change role for ${member.email}`} value={member.role} onChange={(event) => void changeRole(member, event.target.value as "admin" | "member")} className="rounded border border-border2 bg-bg px-2 py-1"><option value="member">Member</option><option value="admin">Admin</option></select> : null}{member.role !== "owner" && (org.role === "owner" || (org.role === "admin" && member.role === "member")) ? <button type="button" onClick={() => void remove(member)} className="text-error hover:underline">Remove</button> : <span className="text-subtle">—</span>}</div></td></tr>)}</tbody></table>{filteredMembers.length === 0 ? <p className="p-8 text-center text-sm text-muted">No matching members.</p> : null}</div> : <div className="overflow-x-auto rounded-xl border border-border bg-bg"><table className="w-full min-w-[850px] text-left text-xs"><thead className="bg-bg2 text-[10px] uppercase tracking-wide text-subtle"><tr><th className="px-4 py-3">Email</th><th className="px-4 py-3">Role</th><th className="px-4 py-3">Invited by</th><th className="px-4 py-3">Sent</th><th className="px-4 py-3">Expires</th><th className="px-4 py-3">Status</th><th className="px-4 py-3 text-right">Actions</th></tr></thead><tbody>{filteredInvitations.map((invitation) => <tr key={invitation.id} className="border-t border-border"><td className="px-4 py-3 font-medium text-ink">{invitation.email}</td><td className="px-4 py-3 capitalize text-muted">{invitation.role}</td><td className="px-4 py-3 text-muted">{invitation.invited_by || "—"}</td><td className="px-4 py-3 text-muted">{shortDate(invitation.created_at)}</td><td className="px-4 py-3 text-muted">{shortDate(invitation.expires_at)}</td><td className="px-4 py-3"><span className={`rounded-full px-2 py-1 capitalize ${invitation.status === "pending" ? "bg-[#f5f0df] text-[#8b742f]" : "bg-bg2 text-muted"}`}>{invitation.status}</span></td><td className="px-4 py-3"><div className="flex justify-end gap-3">{invitation.status === "pending" ? <><button type="button" onClick={() => void resend(invitation)} className="text-accent hover:underline">Resend</button><button type="button" onClick={() => void revoke(invitation)} className="text-error hover:underline">Revoke</button></> : <span className="text-subtle">—</span>}</div></td></tr>)}</tbody></table>{filteredInvitations.length === 0 ? <p className="p-8 text-center text-sm text-muted">No matching invitations.</p> : null}</div>}
    {org.role !== "owner" ? <section className="mt-6 rounded-xl border border-border bg-bg p-4"><h2 className="text-sm font-medium text-ink">Membership</h2><p className="mt-1 text-xs text-muted">Leaving removes your access. Organization resources remain with the organization, and your personal workspace is unchanged.</p><button type="button" onClick={() => void leave()} className="mt-3 rounded-lg border border-error-border px-3 py-2 text-xs text-error">Leave organization</button></section> : null}
  </div></main>
    {inviteOpen && canManage ? <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4" onMouseDown={(event) => { if (event.target === event.currentTarget && !inviteBusy) setInviteOpen(false); }}><section role="dialog" aria-modal="true" aria-labelledby="invite-title" className="w-full max-w-lg rounded-xl border border-border bg-bg shadow-2xl"><header className="flex items-start justify-between gap-4 border-b border-border px-5 py-4"><div><h2 id="invite-title" className="text-lg font-medium text-ink">Invite member</h2><p className="mt-1 text-xs text-muted">{org.name}</p></div><button type="button" aria-label="Close" onClick={() => setInviteOpen(false)} className="rounded-md px-2 text-xl text-muted hover:bg-bg2">×</button></header><form onSubmit={(event) => void invite(event)}><div className="space-y-4 p-5"><label className="block text-xs font-medium text-ink">Email address *<input required type="email" maxLength={254} autoComplete="email" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="name@example.com" className="mt-1.5 h-10 w-full rounded-lg border border-border2 bg-bg px-3 text-sm text-ink"/></label><label className="block text-xs font-medium text-ink">Role<select value={inviteRole} onChange={(event) => setInviteRole(event.target.value as "admin" | "member")} className="mt-1.5 h-10 w-full rounded-lg border border-border2 bg-bg px-3 text-sm text-ink"><option value="member">Member</option>{org.role === "owner" ? <option value="admin">Admin</option> : null}</select></label><div className="rounded-lg border border-[#cbdde6] bg-[#eaf2f7] p-3 text-xs leading-relaxed text-[#346b86]">The invitation will be sent to this email address. The recipient can accept or decline after signing in or registering.</div><div className="flex items-center justify-between rounded-lg border border-border bg-bg2 px-3 py-2 text-xs"><span className="text-muted">Available seats</span><strong className="text-ink">{availableSeats}</strong></div>{error ? <p role="alert" className="text-xs text-error">{error}</p> : null}</div><footer className="flex justify-end gap-2 border-t border-border px-5 py-4"><button type="button" disabled={inviteBusy} onClick={() => setInviteOpen(false)} className="rounded-lg border border-border2 px-4 py-2 text-sm text-ink">Cancel</button><button type="submit" disabled={inviteBusy || !hasAvailableSeats} className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-bg disabled:opacity-50">{inviteBusy ? "Sending…" : "Send invitation"}</button></footer></form></section></div> : null}
  </div>;
}