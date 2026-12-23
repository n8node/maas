"use client";

import { Suspense, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { InstancesNew } from "@/components/instances/InstancesNew";
import { meRequest, organizationsList, type MeUser } from "@/lib/api";
import { getToken } from "@/lib/token";

export default function OrganizationInstancesNewPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [user, setUser] = useState<MeUser | null>(null);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      router.replace("/login");
      return;
    }
    void Promise.all([meRequest(token), organizationsList(token)]).then(([me, access]) => {
      const organization = access.organizations.find((item) => item.id === id);
      if (!organization || (organization.role !== "owner" && organization.role !== "admin")) {
        router.replace(`/organizations/${id}/instances`);
        return;
      }
      setUser(me);
    }).catch(() => router.replace("/organizations")).finally(() => undefined);
  }, [id, router]);

  if (!user) return <main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Loading instance setup…</main>;
  return <Suspense fallback={<main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Loading…</main>}><InstancesNew user={user} /></Suspense>;
}