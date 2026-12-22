"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { organizationArchive, organizationCreateInvitation, organizationGet, organizationInvitationExpiry, organizationInvitations, organizationMembers, organizationRevokeInvitation, organizationResendInvitation, organizationSetInvitationExpiry, organizationUpdate, meRequest, type MeUser, type OrganizationDTO, type OrganizationInvitationDTO, type OrganizationMemberDTO } from "@/lib/api";
import { getToken } from "@/lib/token";

export default function OrganizationWorkspacePage() {
  const params = useParams<{ id: string }>();
  const router = useRouter();
  const id = params.id;
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [organization, setOrganization] = useState<OrganizationDTO | null>(null);
  const [members, setMembers] = useState<OrganizationMemberDTO[]>([]);
  const [invitations, setInvitations] = useState<OrganizationInvitationDTO[]>([]);
  const [invitationEmail, setInvitationEmail] = useState("");
  const [createdInvitationToken, setCreatedInvitationToken] = useState<string | null>(null);
  const [invitationRole, setInvitationRole] = useState<"member" | "admin">("member");
  const [expiryDays, setExpiryDays] = useState(7);
  const [search, setSearch] = useState("");
  const [planLabel] = useState("Organization");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!token || !id) return;
    const current = await organizationGet(token, id);
    setOrganization(current);
    if (current.role === "owner" || current.role === "admin" || current.role === "member") {
      try {
        const [organizationMembersResult, invitationResult, expiry] = await Promise.all([
          organizationMembers(token, id),
          current.role === "owner" || current.role === "admin" ? organizationInvitations(token, id) : Promise.resolve([]),
          current.role === "owner" ? organizationInvitationExpiry(token,id) : Promise.resolve(7),
        ]);
        setMembers(organizationMembersResult);
        setInvitations(invitationResult);
        setExpiryDays(expiry);
      } catch {
        setMembers([]);
        setInvitations([]);
      }
    }
  }, [id, token]);

  useEffect(() => {
    if (!token) {
      router.replace("/login");
      return;
    }
    void meRequest(token)
      .then(setUser)
      .catch((e) => {
        setError(e instanceof Error ? e.message : "Could not load account");
        router.replace("/login");
      });
    void load()
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load organization"))
      .finally(() => setLoading(false));
  }, [load, router, token]);

  async function saveSettings(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || !organization) return;
    const form = new FormData(event.currentTarget);
    setSaving(true);
    setError(null);
    try {
      setOrganization(await organizationUpdate(token, id, {
        name: String(form.get("name") ?? ""),
        description: String(form.get("description") ?? ""),
        website: String(form.get("website") ?? ""),
      }));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not save organization settings");
    } finally {
      setSaving(false);
    }
  }

  async function inviteMember(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token) return;
    setError(null);
    try {
      await organizationCreateInvitation(token, id, invitationEmail, invitationRole);
      setCreatedInvitationToken(null);
      setInvitationEmail("");
      setInvitationRole("member");
      setInvitations(await organizationInvitations(token, id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create invitation");
    }
  }

  async function saveInvitationExpiry(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!token || organization?.role !== "owner") return;
    setError(null);
    try { await organizationSetInvitationExpiry(token,id,expiryDays); }
    catch(e) { setError(e instanceof Error ? e.message : "Could not save invitation expiry"); }
  }

  async function resendInvitation(invitationId: string) {
    if (!token) return;
    try { await organizationResendInvitation(token,id,invitationId); setInvitations(await organizationInvitations(token,id)); }
    catch(e) { setError(e instanceof Error ? e.message : "Could not resend invitation"); }
  }

  async function revokeInvitation(invitationId: string) {
    if (!token) return;
    try {
      await organizationRevokeInvitation(token, id, invitationId);
      setInvitations(await organizationInvitations(token, id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not revoke invitation");
    }
  }

  async function archiveOrganization() {
    if (!token || !organization || organization.role !== "owner") return;
    if (!window.confirm(`Archive “${organization.name}”? Members will lose access; data is retained.`)) return;
    try {
      await organizationArchive(token, id);
      router.replace("/organizations");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not archive organization");
    }
  }

  if (!user || !organization) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg3 text-sm text-muted">
        {loading ? <p>Loading organization…</p> : <>
          <p role="alert" className="text-error">{error ?? "Organization not found or you do not have access."}</p>
          <Link href="/organizations" className="text-accent underline">All organizations</Link>
        </>}
      </main>
    );
  }
  const canManage = organization.role === "owner" || organization.role === "admin";

  return (
    <div className="flex min-h-screen pl-[220px]">
      <DashboardSidebar userEmail={user.email} planLabel={planLabel} isSuperadmin={user.role === "superadmin"} />
      <main className="min-w-0 flex-1 p-7">
        <div className="mx-auto w-full max-w-none">
          <Link href="/organizations" className="text-xs text-accent no-underline hover:underline">← All organizations</Link>
          <header className="mb-6 mt-4">
            <div className="text-[10px] font-medium uppercase tracking-wide text-subtle"><Link href={`/organizations/${id}`} className="text-accent">Overview</Link> · {organization.role} · {organization.member_count} member(s)</div>
            <h1 className="mt-1 text-xl font-medium text-ink">{organization.name}</h1>
            <p className="mt-2 text-sm text-muted">This workspace is separate from your personal space. Personal instances, files, agents, and billing remain personal.</p>
          </header>
          {error ? <div role="alert" className="mb-5 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-sm text-error">{error}</div> : null}

          <div className="mb-5 flex flex-wrap gap-2 border-b border-border pb-3 text-xs">
            <Link href={`/organizations/${id}`} className="rounded-md bg-bg px-3 py-2 text-muted no-underline hover:bg-bg2">Overview</Link>
            <Link href={`/organizations/${id}/members`} className="rounded-md bg-ink px-3 py-2 text-bg no-underline">Members</Link>
            {organization.role === "owner" ? <Link href={`/organizations/${id}/settings`} className="rounded-md bg-bg px-3 py-2 text-muted no-underline hover:bg-bg2">Organization settings</Link> : null}
          </div>

          <div className="grid grid-cols-2 gap-3 xl:grid-cols-4">
            <div className="rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">Members</p><p className="mt-2 text-2xl font-medium text-ink">{organization.member_count}</p><p className="mt-1 text-[11px] text-subtle">Includes the owner</p></div>
            <div className="rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">Role</p><p className="mt-2 text-2xl font-medium capitalize text-ink">{organization.role}</p><p className="mt-1 text-[11px] text-subtle">Organization access</p></div>
            <div className="rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">Active invitations</p><p className="mt-2 text-2xl font-medium text-ink">{invitations.filter((i)=>i.status==="pending").length}</p><p className="mt-1 text-[11px] text-subtle">Seats reserved</p></div>
            <div className="rounded-xl border border-border bg-bg p-4"><p className="text-xs text-muted">Workspace</p><p className="mt-2 text-lg font-medium text-ink">Organization</p><p className="mt-1 text-[11px] text-subtle">Personal data stays private</p></div>
          </div>

          {canManage && organization.role === "owner" ? (
            <form onSubmit={(event)=>void saveInvitationExpiry(event)} className="mt-5 flex flex-wrap items-end gap-3 rounded-xl border border-border bg-bg p-4">
              <label className="text-xs text-muted">Invitation expiry (days)
                <input type="number" min={1} max={365} value={expiryDays} onChange={(e)=>setExpiryDays(Number(e.target.value))} className="mt-1 block h-9 w-36 rounded-lg border border-border2 px-3 text-sm text-ink" />
              </label>
              <button className="rounded-lg border border-border2 px-4 py-2 text-xs text-ink hover:bg-bg2">Save expiry</button>
              <p className="text-[11px] text-subtle">New and resent invitation links expire after this many days.</p>
            </form>
          ) : null}

          {canManage && organization.role === "owner" ? (
            <form key={organization.updated_at} onSubmit={(event) => void saveSettings(event)} className="mt-5 space-y-4 rounded-xl border border-border bg-bg p-5">
              <h2 className="text-sm font-medium text-ink">Organization settings</h2>
              <label className="block text-xs text-muted">Name
                <input name="name" required maxLength={120} defaultValue={organization.name} className="mt-1 h-10 w-full rounded-lg border border-border2 bg-bg px-3 text-sm text-ink focus:border-accent focus:outline-none" />
              </label>
              <label className="block text-xs text-muted">Description
                <textarea name="description" maxLength={2000} defaultValue={organization.description} rows={3} className="mt-1 w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-sm text-ink focus:border-accent focus:outline-none" />
              </label>
              <label className="block text-xs text-muted">Website
                <input name="website" type="url" maxLength={500} defaultValue={organization.website} placeholder="https://example.com" className="mt-1 h-10 w-full rounded-lg border border-border2 bg-bg px-3 text-sm text-ink focus:border-accent focus:outline-none" />
              </label>
              <button disabled={saving} className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-bg disabled:opacity-60">{saving ? "Saving…" : "Save settings"}</button>
              {organization.role === "owner" ? (
                <div className="border-t border-border pt-4">
                  <h3 className="text-xs font-medium text-ink">Archive organization</h3>
                  <p className="mt-1 text-xs text-muted">Archiving revokes workspace access while preserving organization metadata and member records.</p>
                  <button type="button" onClick={() => void archiveOrganization()} className="mt-3 rounded-lg border border-error-border px-3 py-2 text-xs text-error hover:bg-error-bg">Archive organization</button>
                </div>
              ) : null}
            </form>
          ) : null}

          {canManage ? (
            <section className="mt-6 rounded-xl border border-border bg-bg p-5">
              <div className="mb-3 flex flex-wrap items-end justify-between gap-3"><div><h2 className="text-sm font-medium text-ink">Organization members</h2><p className="mt-1 text-xs text-muted">Members and sent invitations for this workspace.</p></div><input type="search" value={search} onChange={(e)=>setSearch(e.target.value)} placeholder="Search members and invitations…" className="h-9 min-w-[220px] rounded-lg border border-border2 px-3 text-xs" /></div>
              <div className="overflow-x-auto rounded-lg border border-border"><table className="w-full min-w-[720px] text-left text-xs"><thead className="bg-bg2 text-[10px] uppercase text-subtle"><tr><th className="px-3 py-2">Member</th><th className="px-3 py-2">Role</th><th className="px-3 py-2">Joined</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Actions</th></tr></thead><tbody>{members.filter((m)=>`${m.email} ${m.role}`.toLowerCase().includes(search.toLowerCase())).map((member)=><tr key={member.user_id} className="border-t border-border"><td className="px-3 py-3 font-medium text-ink">{member.email}</td><td className="px-3 py-3 capitalize text-muted">{member.role}</td><td className="px-3 py-3 text-muted">{new Date(member.created_at).toLocaleDateString("en-US")}</td><td className="px-3 py-3 text-muted">Active</td><td className="px-3 py-3">{member.role !== "owner" && (organization.role === "owner" || (organization.role === "admin" && member.role === "member")) ? <div className="flex gap-2"><select aria-label={`Change role for ${member.email}`} disabled={member.user_id===user.id||organization.role!=="owner"} value={member.role} onChange={async(e)=>{try{const {organizationUpdateMemberRole}=await import("@/lib/api");await organizationUpdateMemberRole(token,id,member.user_id,e.target.value as "admin"|"member");await load();}catch(err){setError(err instanceof Error?err.message:"Could not change role");}}} className="rounded border border-border2 px-2 py-1"><option value="member">Member</option>{organization.role==="owner"?<option value="admin">Admin</option>:null}</select><button type="button" onClick={async()=>{if(!window.confirm(`Remove ${member.email} from this organization?`))return;try{const {organizationRemoveMember}=await import("@/lib/api");await organizationRemoveMember(token,id,member.user_id);await load();}catch(err){setError(err instanceof Error?err.message:"Could not remove member");}}} className="text-error hover:underline">Remove</button></div>:<span className="text-subtle">—</span>}</td></tr>)}</tbody></table></div>
              <form onSubmit={(event) => void inviteMember(event)} className="mt-5 border-t border-border pt-4">
                <h3 className="text-xs font-medium text-ink">Invite a member</h3>
                <p className="mt-1 text-xs text-muted">A secure invitation link will be sent to this email address.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <input required type="email" value={invitationEmail} onChange={(event) => setInvitationEmail(event.target.value)} placeholder="person@example.com" aria-label="Invitee email" className="h-9 min-w-[220px] flex-1 rounded-lg border border-border2 px-3 text-xs text-ink" />
                  {organization.role === "owner" ? <select aria-label="Invitee role" value={invitationRole} onChange={(e)=>setInvitationRole(e.target.value as "admin"|"member")} className="rounded-lg border border-border2 px-3 py-2 text-xs"><option value="member">Member</option><option value="admin">Admin</option></select> : null}
                  <button className="rounded-lg border border-border2 px-3 py-2 text-xs text-ink hover:bg-bg2">Send invitation</button>
                </div>
                {createdInvitationToken ? (
                  <div className="mt-3 rounded-md border border-warn-border bg-warn-bg p-3 text-xs text-warn-text">
                    Invitation email sent successfully. The one-time token is never displayed in the dashboard.
                  </div>
                ) : null}
              </form>
              {invitations.length ? (
                <div className="mt-4 space-y-2">
                  <h3 className="text-xs font-medium text-ink">Pending invitations</h3>
                  {invitations.map((invitation) => (
                    <div key={invitation.id} className="flex items-center justify-between gap-3 rounded-lg bg-bg2 px-3 py-2 text-xs">
                      <span className="truncate text-muted">{invitation.email}</span>
                      <span className="text-[10px] text-subtle">{invitation.role} · expires {new Date(invitation.expires_at).toLocaleDateString("en-US")}</span><button type="button" onClick={() => void resendInvitation(invitation.id)} className="shrink-0 text-accent hover:underline">Resend</button><button type="button" onClick={() => void revokeInvitation(invitation.id)} className="shrink-0 text-error hover:underline">Revoke</button>
                    </div>
                  ))}
                </div>
              ) : null}
            </section>
          ) : null}
        </div>
      </main>
    </div>
  );
}