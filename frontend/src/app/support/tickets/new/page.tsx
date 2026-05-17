"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { InstancesShell } from "@/components/instances/InstancesShell";
import { meRequest, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function NewSupportTicketPage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    meRequest(token)
      .then(setUser)
      .catch(() => {
        clearToken();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    if (!loading && !user && !getToken()) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  function logout() {
    clearToken();
    router.replace("/login");
  }

  if (loading || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3">
        <p className="text-sm text-muted">Loading…</p>
      </main>
    );
  }

  return (
    <InstancesShell user={user} onLogout={logout} title="Support">
      <div className="mx-auto w-full max-w-[760px] px-7 py-8">
        <div className="rounded-xl border border-border bg-bg p-6">
          <p className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Support</p>
          <h1 className="mt-2 text-[18px] font-medium text-ink">Create ticket</h1>
          <p className="mt-2 text-[13px] text-muted">
            Ticket flow will be implemented in the next step. This page is already wired so the sidebar button can open a
            dedicated support route.
          </p>
          <div className="mt-4 rounded-lg border border-border2 bg-bg2 px-4 py-3 text-[12px] text-subtle">
            Current status: <span className="font-medium text-ink">draft page only</span>.
          </div>
          <div className="mt-5 flex items-center gap-3">
            <button
              type="button"
              disabled
              className="rounded-lg bg-ink px-3 py-1.5 text-[12px] font-medium text-bg opacity-50"
              title="Will be enabled when ticket backend is added"
            >
              Create ticket
            </button>
            <Link href="/" className="text-[12px] font-medium text-accent hover:underline">
              Back to overview
            </Link>
          </div>
        </div>
      </div>
    </InstancesShell>
  );
}
