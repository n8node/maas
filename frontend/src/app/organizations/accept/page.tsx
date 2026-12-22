"use client";

import Link from "next/link";
import { Suspense } from "react";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { organizationAcceptInvitation, organizationDeclineInvitation, meRequest, requestEmailVerification } from "@/lib/api";
import { getToken } from "@/lib/token";

function AcceptInvitationContent() {
  const router = useRouter();
  const [inviteToken, setInviteToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);
  const [emailVerified, setEmailVerified] = useState<boolean | null>(null);
  const [verificationSent, setVerificationSent] = useState(false);

  useEffect(() => {
		const token = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    if (token.length === 64) {
      setInviteToken(token);
      try { sessionStorage.setItem("mnemoniqa_pending_organization_invitation", token); } catch { /* best effort */ }
    } else if (token.length === 0) {
      try { setInviteToken(sessionStorage.getItem("mnemoniqa_pending_organization_invitation") ?? ""); } catch { setInviteToken(""); }
    } else setError("This invitation link is invalid.");
    const accessToken = getToken();
    if (accessToken) void meRequest(accessToken).then((user) => setEmailVerified(user.email_verified)).catch(() => setEmailVerified(false));
	}, []);

  async function accept() {
    const accessToken = getToken();
    if (!accessToken) {
			const next = `/organizations/accept#${new URLSearchParams({ token: inviteToken }).toString()}`;
			router.replace(`/login?next=${encodeURIComponent(next)}`);
      return;
    }
    setAccepting(true);
    setError(null);
    try {
      const organizationID = await organizationAcceptInvitation(accessToken, inviteToken);
      try { sessionStorage.removeItem("mnemoniqa_pending_organization_invitation"); } catch { /* best effort */ }
      router.replace(`/organizations/${organizationID}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not accept invitation");
      setAccepting(false);
    }
  }

  async function decline() {
    const accessToken = getToken();
    if (!accessToken) { router.replace(`/login?next=${encodeURIComponent(`/organizations/accept#${new URLSearchParams({ token: inviteToken })}`)}`); return; }
    setAccepting(true); setError(null);
    try {
      await organizationDeclineInvitation(accessToken, inviteToken);
      try { sessionStorage.removeItem("mnemoniqa_pending_organization_invitation"); } catch { /* best effort */ }
      router.replace("/organizations/invitations");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not decline invitation"); setAccepting(false); }
  }

  async function sendVerification() {
    const accessToken = getToken(); if (!accessToken) return;
    setError(null);
    try { await requestEmailVerification(accessToken); setVerificationSent(true); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not send verification email"); }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg3 px-5 py-10">
      <section className="w-full max-w-md rounded-xl border border-border bg-bg p-6">
        <h1 className="text-lg font-medium text-ink">Join an organization</h1>
        <p className="mt-2 text-sm text-muted">Sign in to the account whose email address received the invitation, then explicitly accept it to join.</p>
        {emailVerified === false ? <div className="mt-4 rounded-lg border border-warn-border bg-warn-bg p-3 text-sm text-warn-text"><p>Verify this account’s email address before accepting or declining.</p><button type="button" onClick={() => void sendVerification()} className="mt-2 rounded border border-warn-border px-3 py-1.5" disabled={verificationSent}>{verificationSent ? "Verification email sent" : "Send verification email"}</button></div> : null}
        {error ? <div role="alert" className="mt-4 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-xs text-error">{error}</div> : null}
        <div className="mt-5 flex items-center gap-3">
          <button disabled={accepting || !inviteToken || Boolean(error) || emailVerified === false} onClick={() => void accept()} className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-bg disabled:opacity-50">
            {accepting ? "Accepting…" : "Accept invitation"}
          </button>
          <button type="button" disabled={accepting || !inviteToken || emailVerified === false} onClick={() => void decline()} className="rounded-lg border border-border2 px-4 py-2 text-sm text-muted hover:bg-bg2 disabled:opacity-50">Decline</button>
          <Link href="/organizations/invitations" className="text-sm text-muted hover:underline">Cancel</Link>
        </div>
      </section>
    </main>
  );
}

export default function AcceptOrganizationInvitationPage() {
	return <Suspense fallback={<main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Loading invitation…</main>}><AcceptInvitationContent /></Suspense>;
}