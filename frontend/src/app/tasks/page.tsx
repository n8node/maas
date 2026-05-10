"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { InstancesShell } from "@/components/instances/InstancesShell";
import { meRequest, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function TasksPage() {
  const router = useRouter();
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getToken();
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
  }, []);

  useEffect(() => {
    if (!loading && !user && !getToken()) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  function logout() {
    clearToken();
    setUser(null);
    router.refresh();
  }

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3">
        <p className="text-sm text-muted">Loading…</p>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg3 px-6">
        <p className="text-sm text-muted">Sign in to view tasks.</p>
        <Link href="/login" className="text-sm text-accent underline">
          Sign in
        </Link>
      </main>
    );
  }

  return (
    <InstancesShell user={user} onLogout={logout} title="Tasks" headerRight={null}>
      <div className="mx-auto max-w-lg px-7 py-16">
        <h1 className="text-[15px] font-medium text-ink">Tasks</h1>
        <p className="mt-2 text-sm text-muted">
          The task queue UI from the design will appear here. Use{" "}
          <Link href="/files" className="text-accent underline">
            Files
          </Link>{" "}
          for uploads and ingest status for now.
        </p>
      </div>
    </InstancesShell>
  );
}
