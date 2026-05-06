"use client";

import { useCallback, useEffect, useState } from "react";
import { useRouter } from "next/navigation";

import { AgentsDashboard } from "@/components/agents/AgentsDashboard";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { billingMeRequest, listAgents, listInstances, meRequest, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function AgentsPage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [instancesCount, setInstancesCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [planSlug, setPlanSlug] = useState<string | undefined>(undefined);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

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
    try {
      const [agents, inst, bill] = await Promise.all([
        listAgents(token).catch(() => []),
        listInstances(token).catch(() => []),
        billingMeRequest(token).catch(() => null),
      ]);
      setAgentCount(Array.isArray(agents) ? agents.length : 0);
      setInstancesCount(Array.isArray(inst) ? inst.length : 0);
      if (bill?.plan) {
        setPlanLabel(`${bill.plan.name} plan`);
        setPlanSlug(bill.plan.slug);
      }
    } catch {
      /* sidebar counts best-effort */
    }
  }, [token]);

  useEffect(() => {
    if (user && token) void refreshCounts();
  }, [user, token, refreshCounts]);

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

  if (!user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3">
        <p className="text-sm text-muted">Loading…</p>
      </main>
    );
  }

  return (
    <div className="flex min-h-screen pl-[220px]">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instancesCount}
        agentCount={agentCount}
        isSuperadmin={user.role === "superadmin"}
        onLogout={logout}
      />
      <div className="flex min-h-screen min-w-0 flex-1 flex-col">
        {err ? (
          <div className="border-b border-error-border bg-error-bg px-7 py-2 text-[12px] text-error">{err}</div>
        ) : null}
        <AgentsDashboard
          token={token}
          planLabel={planLabel}
          planSlug={planSlug}
          onError={setErr}
          onAgentsChanged={refreshCounts}
        />
      </div>
    </div>
  );
}
