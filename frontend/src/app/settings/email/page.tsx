"use client";

import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, Mail, ShieldCheck } from "lucide-react";
import { useRouter } from "next/navigation";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { meRequest, REGISTRATION_VERIFICATION_NOTICE_KEY, requestEmailVerification, type MeUser } from "@/lib/api";
import { getToken } from "@/lib/token";

const VERIFICATION_SUCCESS_KEY = "mnemoniqa_email_verification_success";

export default function EmailSettingsPage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) { router.replace("/login"); return; }
    try { setUser(await meRequest(token)); }
    catch { router.replace("/login"); }
  }, [router, token]);

  useEffect(() => { void load(); }, [load]);

  useEffect(() => {
    try {
      const verificationSuccess = sessionStorage.getItem(VERIFICATION_SUCCESS_KEY);
      if (verificationSuccess) {
        setNotice(verificationSuccess);
        sessionStorage.removeItem(VERIFICATION_SUCCESS_KEY);
      }
      const registrationNotice = sessionStorage.getItem(REGISTRATION_VERIFICATION_NOTICE_KEY);
      if (registrationNotice) {
        setNotice(registrationNotice);
        sessionStorage.removeItem(REGISTRATION_VERIFICATION_NOTICE_KEY);
      }
    } catch { /* best effort */ }
  }, []);

  async function sendVerification() {
    if (!token) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      await requestEmailVerification(token);
      setNotice("Verification email sent. Open the link in that email to confirm your address.");
    } catch (e) { setError(e instanceof Error ? e.message : "Could not send verification email"); }
    finally { setBusy(false); }
  }

  if (!user) return <main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Loading account settings…</main>;
  return <div className="flex min-h-screen pl-[220px]"><DashboardSidebar userEmail={user.email} planLabel="Free plan" isSuperadmin={user.role === "superadmin"}/><main className="min-w-0 flex-1 bg-bg3 p-5 sm:p-7"><div className="mx-auto max-w-3xl text-[13px]">
    <header className="mb-6"><p className="text-xs text-subtle">Account <span className="px-1">›</span> Email verification</p><h1 className="mt-2 text-2xl font-medium tracking-tight text-ink">Email verification</h1><p className="mt-1 text-sm text-muted">Manage the verification status of your account email address.</p></header>
    {error ? <div role="alert" className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-sm text-error">{error}</div> : null}
    {notice ? <div role="status" className="mb-4 rounded-lg border border-border bg-bg px-4 py-3 text-sm text-[#3b6d11]">{notice}</div> : null}
    <section className="rounded-xl border border-border bg-bg p-5 sm:p-6">
      <div className="flex items-start gap-3"><div className="grid size-10 shrink-0 place-items-center rounded-lg bg-bg2"><Mail className="size-5 text-muted"/></div><div className="min-w-0 flex-1"><h2 className="text-sm font-medium text-ink">Email address</h2><p className="mt-1 break-all text-sm text-muted">{user.email}</p>
        {user.email_verified ? <div className="mt-4 flex items-center gap-2 text-sm font-medium text-[#3b6d11]"><CheckCircle2 className="size-4"/>Email verified</div> : <><div className="mt-4 flex items-center gap-2 text-sm font-medium text-[#8b742f]"><ShieldCheck className="size-4"/>Email not verified</div><p className="mt-2 max-w-xl text-xs leading-relaxed text-muted">Confirm your address to secure your account and accept organization invitations. The verification link is one-time and expires after 24 hours.</p><button type="button" disabled={busy} onClick={() => void sendVerification()} className="mt-4 rounded-lg bg-ink px-4 py-2 text-xs font-medium text-bg disabled:opacity-50">{busy ? "Sending…" : "Send verification email"}</button></>}
      </div></div>
    </section>
  </div></main></div>;
}