"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { registerRequest, REGISTRATION_VERIFICATION_NOTICE_KEY } from "@/lib/api";
import { setToken } from "@/lib/token";

function safeInternalNext(raw: string | null): string {
  if (!raw || !raw.startsWith("/") || raw.startsWith("//") || raw.startsWith("/\\")) return "/";
  try {
    const target = new URL(raw, window.location.origin);
    return target.origin === window.location.origin
      ? `${target.pathname}${target.search}${target.hash}`
      : "/";
  } catch {
    return "/";
  }
}

export default function RegisterPage() {
  const router = useRouter();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setPending(true);
    try {
      const result = await registerRequest(email.trim(), password);
      setToken(result.accessToken);
      if (result.verificationNotice) {
        try { sessionStorage.setItem(REGISTRATION_VERIFICATION_NOTICE_KEY, result.verificationNotice); } catch { /* best effort */ }
      }
      let requestedNext = new URLSearchParams(window.location.search).get("next");
      const invitation = sessionStorage.getItem("mnemoniqa_pending_organization_invitation");
      if (invitation && !requestedNext) requestedNext = "/organizations/accept";
      router.push(safeInternalNext(requestedNext));
      router.refresh();
    } catch (err) {
      setError(err instanceof Error ? err.message : "Registration failed");
    } finally {
      setPending(false);
    }
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-bg3 px-6 py-12">
      <div className="w-full max-w-sm rounded-lg border border-border bg-bg p-6 shadow-sm">
        <p className="text-xs uppercase tracking-wide text-muted">Mnemoniqa</p>
        <h1 className="mt-1 text-lg font-medium text-ink">Create account</h1>
        <p className="mt-2 text-sm text-subtle">Public sign-up creates a user account. Superadmin is provisioned via CLI only.</p>
        <form className="mt-6 flex flex-col gap-4" onSubmit={onSubmit}>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted">Email</span>
            <input
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              className="rounded-md border border-border bg-bg2 px-3 py-2 text-ink outline-none ring-border focus:ring-2"
            />
          </label>
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted">Password</span>
            <input
              type="password"
              autoComplete="new-password"
              required
              minLength={8}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              className="rounded-md border border-border bg-bg2 px-3 py-2 text-ink outline-none ring-border focus:ring-2"
            />
          </label>
          {error ? <p className="text-sm text-red-700">{error}</p> : null}
          <button
            type="submit"
            disabled={pending}
            className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-bg transition hover:opacity-90 disabled:opacity-50"
          >
            {pending ? "Creating…" : "Register"}
          </button>
        </form>
        <p className="mt-6 text-center text-sm text-muted">
          Already have an account?{" "}
          <Link href="/login" className="text-ink underline underline-offset-4">
            Sign in
          </Link>
        </p>
      </div>
    </main>
  );
}
