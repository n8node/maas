"use client";

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";

import { WelcomeOnboarding } from "@/components/dashboard/welcome/WelcomeOnboarding";
import { OverviewDashboard } from "@/components/dashboard/OverviewDashboard";
import { listInstances, meRequest, REGISTRATION_VERIFICATION_NOTICE_KEY, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

function DashboardHomeContent() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const welcomePreviewRequested = searchParams.get("welcome_preview") === "1";
  const skipWelcomeRequested = searchParams.get("skip_welcome") === "1";

  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  /** null while not resolved */
  const [showWelcome, setShowWelcome] = useState<boolean | null>(null);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      setShowWelcome(null);
      return;
    }
    let cancelled = false;
    meRequest(token)
      .then(async (u) => {
        if (cancelled) return;
        setUser(u);
        if (!u.email_verified) {
          let registrationNotice: string | null = null;
          try {
            registrationNotice = sessionStorage.getItem(REGISTRATION_VERIFICATION_NOTICE_KEY);
          } catch { /* best effort */ }
          if (registrationNotice) {
            router.replace("/settings/email");
            return;
          }
        }
        try {
          const inst = await listInstances(token);
          if (!cancelled) {
            setShowWelcome(inst.length === 0);
          }
        } catch {
          if (!cancelled) {
            setShowWelcome(false);
          }
        }
      })
      .catch(() => {
        if (!cancelled) {
          clearToken();
          setUser(null);
          setShowWelcome(null);
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [router]);

  function logout() {
    clearToken();
    setUser(null);
    setShowWelcome(null);
    router.refresh();
  }

  const superadminWelcomePreview = Boolean(
    user?.role === "superadmin" && welcomePreviewRequested,
  );

  if (loading) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg3 px-6">
        <p className="text-sm text-muted">Loading…</p>
      </main>
    );
  }

  if (user && (showWelcome === true || superadminWelcomePreview) && !skipWelcomeRequested) {
    return (
      <WelcomeOnboarding
        user={user}
        onLogout={logout}
        superadminPreview={superadminWelcomePreview}
      />
    );
  }

  if (user) {
    return <OverviewDashboard user={user} onLogout={logout} />;
  }

  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-bg3 px-6 py-12">
      <p className="text-sm text-muted">Mnemoniqa</p>
      <h1 className="text-center text-xl font-medium tracking-tight text-ink">
        Dashboard
      </h1>
      <p className="max-w-md text-center text-sm text-subtle">
        Memory infrastructure for AI agents. Sign in to open your workspace overview.
      </p>

      <div className="flex gap-4">
        <Link href="/login" className="rounded-md bg-ink px-4 py-2 text-sm font-medium text-bg hover:opacity-90">
          Sign in
        </Link>
        <Link href="/register" className="rounded-md border border-border px-4 py-2 text-sm text-ink hover:bg-bg2">
          Register
        </Link>
      </div>
    </main>
  );
}

export default function DashboardHome() {
  return (
    <Suspense
      fallback={
        <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg3 px-6">
          <p className="text-sm text-muted">Loading…</p>
        </main>
      }
    >
      <DashboardHomeContent />
    </Suspense>
  );
}
