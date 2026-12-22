"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { organizationAcceptInvitation } from "@/lib/api";
import { getToken } from "@/lib/token";

function AcceptInvitationContent() {
  const router = useRouter();
  const [inviteToken, setInviteToken] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [accepting, setAccepting] = useState(false);

  useEffect(() => {
		const token = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
		setInviteToken(token);
		if (token.length !== 64) setError("This invitation link is invalid.");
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
      router.replace(`/organizations/${organizationID}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not accept invitation");
      setAccepting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg3 px-5 py-10">
      <section className="w-full max-w-md rounded-xl border border-border bg-bg p-6">
        <h1 className="text-lg font-medium text-ink">Join an organization</h1>
        <p className="mt-2 text-sm text-muted">Sign in to the account whose email address received the invitation, then explicitly accept it to join.</p>
        {error ? <div role="alert" className="mt-4 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-xs text-error">{error}</div> : null}
        <div className="mt-5 flex items-center gap-3">
          <button disabled={accepting || !inviteToken || Boolean(error)} onClick={() => void accept()} className="rounded-lg bg-ink px-4 py-2 text-sm font-medium text-bg disabled:opacity-50">
            {accepting ? "Accepting…" : "Accept invitation"}
          </button>
          <Link href="/organizations" className="text-sm text-muted hover:underline">Cancel</Link>
        </div>
      </section>
    </main>
  );
}

export default function AcceptOrganizationInvitationPage() {
	return <AcceptInvitationContent />;
}