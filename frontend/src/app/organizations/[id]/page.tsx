"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { organizationArchive, organizationCreateInvitation, organizationGet, organizationInvitations, organizationMembers, organizationRevokeInvitation, organizationUpdate, meRequest, type MeUser, type OrganizationDTO, type OrganizationInvitationDTO, type OrganizationMemberDTO } from "@/lib/api";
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
  const [planLabel] = useState("Organization");
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!token || !id) return;
    const current = await organizationGet(token, id);
    setOrganization(current);
    if (current.role === "owner" || current.role === "admin") {
      try {
        const [organizationMembersResult, invitationResult] = await Promise.all([
          organizationMembers(token, id),
          organizationInvitations(token, id),
        ]);
        setMembers(organizationMembersResult);
        setInvitations(invitationResult);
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
      const result = await organizationCreateInvitation(token, id, invitationEmail);
	      const invitationURL = new URL("/organizations/accept", window.location.origin);
	      invitationURL.hash = new URLSearchParams({ token: result.token }).toString();
      setCreatedInvitationToken(invitationURL.toString());
      setInvitationEmail("");
      setInvitations(await organizationInvitations(token, id));
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not create invitation");
    }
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
        <div className="mx-auto max-w-3xl">
          <Link href="/organizations" className="text-xs text-accent no-underline hover:underline">← All organizations</Link>
          <header className="mb-6 mt-4">
            <div className="text-[10px] font-medium uppercase tracking-wide text-subtle">Organization workspace · {organization.role} · {organization.member_count} member(s)</div>
            <h1 className="mt-1 text-xl font-medium text-ink">{organization.name}</h1>
            <p className="mt-2 text-sm text-muted">This workspace is separate from your personal space. Personal instances, files, agents, and billing remain personal.</p>
          </header>
          {error ? <div role="alert" className="mb-5 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-sm text-error">{error}</div> : null}

          {canManage ? (
            <form key={organization.updated_at} onSubmit={(event) => void saveSettings(event)} className="space-y-4 rounded-xl border border-border bg-bg p-5">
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
          ) : (
            <section className="rounded-xl border border-border bg-bg p-5">
              <h2 className="text-sm font-medium text-ink">Organization information</h2>
              <p className="mt-2 whitespace-pre-wrap text-sm text-muted">{organization.description || "No description provided."}</p>
              {organization.website ? <a className="mt-3 inline-block text-sm text-accent" href={organization.website} target="_blank" rel="noreferrer">Organization website</a> : null}
            </section>
          )}

          {canManage ? (
            <section className="mt-6 rounded-xl border border-border bg-bg p-5">
              <h2 className="mb-3 text-sm font-medium text-ink">Organization members</h2>
              <div className="space-y-2">
                {members.map((member) => (
                  <div key={member.user_id} className="flex items-center justify-between rounded-lg bg-bg2 px-3 py-2 text-sm">
                    <span className="text-ink">{member.email}</span>
                    <span className="text-xs capitalize text-muted">{member.role}</span>
                  </div>
                ))}
              </div>
              <form onSubmit={(event) => void inviteMember(event)} className="mt-5 border-t border-border pt-4">
                <h3 className="text-xs font-medium text-ink">Invite an existing account</h3>
                <p className="mt-1 text-xs text-muted">The invited person must sign in or register with this exact email and explicitly accept before joining.</p>
                <div className="mt-3 flex flex-wrap gap-2">
                  <input required type="email" value={invitationEmail} onChange={(event) => setInvitationEmail(event.target.value)} placeholder="person@example.com" aria-label="Invitee email" className="h-9 min-w-[220px] flex-1 rounded-lg border border-border2 px-3 text-xs text-ink" />
                  <button className="rounded-lg border border-border2 px-3 py-2 text-xs text-ink hover:bg-bg2">Create invitation</button>
                </div>
                {createdInvitationToken ? (
                  <div className="mt-3 rounded-md border border-warn-border bg-warn-bg p-3 text-xs text-warn-text">
                    Copy this invitation link now and send it to the invitee through your approved channel. It is only shown once.
                    <code className="mt-2 block break-all select-all">{createdInvitationToken}</code>
                    <button type="button" onClick={() => void navigator.clipboard.writeText(createdInvitationToken)} className="mt-2 underline">Copy invitation link</button>
                    <button type="button" onClick={() => setCreatedInvitationToken(null)} className="mt-2 underline">Hide token</button>
                  </div>
                ) : null}
              </form>
              {invitations.length ? (
                <div className="mt-4 space-y-2">
                  <h3 className="text-xs font-medium text-ink">Pending invitations</h3>
                  {invitations.map((invitation) => (
                    <div key={invitation.id} className="flex items-center justify-between gap-3 rounded-lg bg-bg2 px-3 py-2 text-xs">
                      <span className="truncate text-muted">{invitation.email}</span>
                      <button type="button" onClick={() => void revokeInvitation(invitation.id)} className="shrink-0 text-error hover:underline">Revoke</button>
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