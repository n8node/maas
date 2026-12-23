"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { InstanceDetail } from "@/components/instances/InstanceDetail";
import { meRequest, organizationsList, type MeUser } from "@/lib/api";
import { getToken } from "@/lib/token";

export default function OrganizationInstanceDetailPage() {
  const { id, instanceId } = useParams<{ id: string; instanceId: string }>();
  const router = useRouter();
  const [user, setUser] = useState<MeUser | null>(null);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.replace("/login");
      return;
    }
    void Promise.all([meRequest(token), organizationsList(token)]).then(([me, access]) => {
      if (!access.organizations.some((organization) => organization.id === id)) {
        router.replace("/organizations");
        return;
      }
      setUser(me);
    }).catch(() => router.replace("/organizations")).finally(() => undefined);
  }, [id, router]);

  if (!user) return <main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Loading instance…</main>;
  return <InstanceDetail user={user} instanceId={instanceId} />;
}