"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { confirmEmailVerification } from "@/lib/api";
import { getToken } from "@/lib/token";

export default function VerifyEmailPage() {
  const router = useRouter();
  const [status, setStatus] = useState("Verifying your email address…");
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const verificationToken = new URLSearchParams(window.location.hash.slice(1)).get("token") ?? "";
    if (!verificationToken) { setStatus("Verification link missing."); return; }
    void confirmEmailVerification(verificationToken)
      .then(() => {
        setStatus("Email verified successfully.");
        const invite = sessionStorage.getItem("mnemoniqa_pending_organization_invitation");
        const accessToken = getToken();
        router.replace(invite && accessToken ? "/organizations/accept" : "/organizations/invitations");
      })
      .catch((e) => { setError(e instanceof Error ? e.message : "Could not verify email address"); setStatus("Verification failed."); });
  }, [router]);

  return <main className="flex min-h-screen items-center justify-center bg-bg3 px-5 py-10"><section className="w-full max-w-md rounded-xl border border-border bg-bg p-6"><h1 className="text-lg font-medium text-ink">Email verification</h1><p className="mt-3 text-sm text-muted">{status}</p>{error ? <p role="alert" className="mt-3 text-sm text-error">{error}</p> : null}<Link href="/organizations/invitations" className="mt-5 inline-block text-sm text-accent underline">Continue to invitations</Link></section></main>;
}
