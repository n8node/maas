"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { InstancesIndex } from "@/components/instances/InstancesIndex";
import { meRequest, organizationsList, type MeUser } from "@/lib/api";
import { getToken } from "@/lib/token";

export default function OrganizationInstancesPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);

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
    }).catch(() => router.replace("/organizations")).finally(() => setLoading(false));
  }, [id, router]);

  if (loading || !user) return <main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Loading instances…</main>;
  return <InstancesIndex user={user} />;
}