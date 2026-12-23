"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { BillingDashboard } from "@/components/billing/BillingDashboard";
import { meRequest, organizationGet, type MeUser, type OrganizationDTO } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function OrganizationBillingPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const [user, setUser] = useState<MeUser | null>(null);
  const [organization, setOrganization] = useState<OrganizationDTO | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getToken();
    if (!token) {
      setLoading(false);
      router.replace("/login");
      return;
    }
    void Promise.all([meRequest(token), organizationGet(token, id)])
      .then(([me, org]) => {
        setUser(me);
        setOrganization(org);
      })
      .catch(() => router.replace("/organizations"))
      .finally(() => setLoading(false));
  }, [id, router]);

  function logout() {
    clearToken();
    setUser(null);
    router.refresh();
  }

  if (loading || !user || !organization) {
    return <main className="flex min-h-screen items-center justify-center bg-bg3 p-6 text-sm text-muted">{loading ? "Loading organization billing…" : <div className="text-center">Unable to open this organization.<p className="mt-2"><Link href="/organizations" className="text-accent underline">All organizations</Link></p></div>}</main>;
  }

  return <BillingDashboard user={user} onLogout={logout} />;
}