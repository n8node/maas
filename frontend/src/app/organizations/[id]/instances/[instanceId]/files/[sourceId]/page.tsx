"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { SourceEmbeddingsPage } from "@/components/instances/SourceEmbeddingsPage";
import { meRequest, organizationsList, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function OrganizationInstanceSourceChunksPage() {
  const { id, instanceId, sourceId } = useParams<{ id: string; instanceId: string; sourceId: string }>();
  const router = useRouter();
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      router.replace("/login");
      return;
    }
    void Promise.all([meRequest(token), organizationsList(token)])
      .then(([me, access]) => {
        if (!access.organizations.some((organization) => organization.id === id)) {
          router.replace("/organizations");
          return;
        }
        setUser(me);
      })
      .catch(() => {
        clearToken();
        router.replace("/login");
      })
      .finally(() => setLoading(false));
  }, [id, router]);

  function logout() {
    clearToken();
    setUser(null);
    router.refresh();
  }

  if (loading) {
    return <main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Loading embeddings…</main>;
  }
  if (!user) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg3 px-6">
        <p className="text-sm text-muted">Sign in to continue.</p>
        <Link href="/login" className="text-sm text-accent underline">Sign in</Link>
      </main>
    );
  }
  if (!instanceId || !sourceId) {
    return <main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Invalid URL.</main>;
  }
  return <SourceEmbeddingsPage user={user} onLogout={logout} instanceId={instanceId} sourceId={sourceId} />;
}