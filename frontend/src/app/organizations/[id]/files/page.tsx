"use client";

import { useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { FilesPageView } from "@/components/files/FilesPageView";
import { InstancesShell } from "@/components/instances/InstancesShell";
import { meRequest, organizationGet, setLastMemoryWorkspace, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function OrganizationFilesPage() {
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
	    void Promise.all([meRequest(token), organizationGet(token, id)])
	      .then(([me, organization]) => {
	        setLastMemoryWorkspace({
	          type: "organization",
	          id,
	          role: organization.role,
	          can_manage: organization.role === "owner" || organization.role === "admin",
	          can_create: organization.role === "owner" || organization.role === "admin",
	          billing_available: true,
	        });
	        setUser(me);
	      })
      .catch(() => router.replace("/organizations"))
      .finally(() => setLoading(false));
  }, [id, router]);

  if (loading || !user) {
    return <main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Loading organization files…</main>;
  }

  return (
    <InstancesShell
      user={user}
      onLogout={() => { clearToken(); setUser(null); router.refresh(); }}
      title="Files"
      omitHeader
    >
      <FilesPageView />
    </InstancesShell>
  );
}