"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { AgentTemplatesCatalog } from "@/components/agents/AgentTemplatesCatalog";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { billingMeRequest, listAgents, listInstances, meRequest, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function AgentTemplatesPage() {
  const router = useRouter();
  const token = getToken() ?? "";

  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);
  const [planLabel, setPlanLabel] = useState("Free plan");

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

  const refreshCounts = useCallback(async () => {
    if (!token) return;
    const [instances, agents, billing] = await Promise.all([
      listInstances(token).catch(() => []),
      listAgents(token).catch(() => []),
      billingMeRequest(token).catch(() => null),
    ]);
    setInstanceCount(Array.isArray(instances) ? instances.length : 0);
    setAgentCount(Array.isArray(agents) ? agents.length : 0);
    if (billing?.plan) {
      setPlanLabel(`${billing.plan.name} plan`);
    }
  }, [token]);

  useEffect(() => {
    if (user && token) {
      void refreshCounts();
    }
  }, [refreshCounts, token, user]);

  useEffect(() => {
    if (!loading && !user && !getToken()) {
      router.replace("/login");
    }
  }, [loading, router, user]);

  if (loading || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3">
        {!loading ? (
          <Link href="/login" className="text-sm text-accent underline">
            Sign in
          </Link>
        ) : (
          <p className="text-sm text-muted">Loading…</p>
        )}
      </main>
    );
  }

  return (
    <div className="min-h-screen bg-bg3 pl-[220px]">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instanceCount}
        agentCount={agentCount}
        isSuperadmin={user.role === "superadmin"}
        onLogout={() => {
          clearToken();
          setUser(null);
          router.refresh();
        }}
      />
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        <AgentTemplatesCatalog token={token} onAgentsChanged={refreshCounts} />
      </div>
    </div>
  );
}

