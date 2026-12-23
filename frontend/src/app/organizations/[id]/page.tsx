"use client";

import { useEffect } from "react";
import { useParams, useRouter } from "next/navigation";

export default function OrganizationWorkspacePage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();

  useEffect(() => {
    if (id) router.replace(`/organizations/${id}/overview`);
  }, [id, router]);

  return <main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Opening organization overview…</main>;
}