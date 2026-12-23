"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { AgentsDashboard } from "@/components/agents/AgentsDashboard";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { getLastAgentWorkspace, listAgents, listInstances, meRequest, organizationGet, type MeUser, type OrganizationDTO } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function OrganizationAgentsPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [organization, setOrganization] = useState<OrganizationDTO | null>(null);
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);
  const [planLabel, setPlanLabel] = useState("Organization");
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!token) { router.replace("/login"); return; }
    void Promise.all([meRequest(token), organizationGet(token, id)])
      .then(([me, org]) => { setUser(me); setOrganization(org); setPlanLabel(org.plan_name || "Organization"); })
      .catch((e) => setError(e instanceof Error ? e.message : "Could not load organization"))
      .finally(() => setLoading(false));
  }, [id, router, token]);

  const refreshCounts = useCallback(async () => {
    if (!token) return;
    const [agents, instances] = await Promise.all([
      listAgents(token).catch(() => []),
      listInstances(token).catch(() => []),
    ]);
    setAgentCount(Array.isArray(agents) ? agents.length : 0);
    setInstanceCount(Array.isArray(instances) ? instances.length : 0);
    const workspace = getLastAgentWorkspace();
    if (workspace?.plan_name) setPlanLabel(`${workspace.plan_name} plan`);
  }, [token]);

  useEffect(() => { if (user && organization) void refreshCounts(); }, [organization, refreshCounts, user]);

  if (loading || !user || !organization) {
    return <main className="flex min-h-screen items-center justify-center bg-bg3 p-6 text-sm text-muted">{error || "Loading organization agents…"}</main>;
  }

  return (
    <div className="flex min-h-screen pl-[220px] max-[700px]:pl-0">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instanceCount}
        agentCount={agentCount}
        isSuperadmin={user.role === "superadmin"}
        onLogout={() => { clearToken(); setUser(null); router.refresh(); }}
      />
      <div className="flex min-w-0 flex-1 flex-col">
        {error ? <div className="border-b border-error-border bg-error-bg px-7 py-2 text-[12px] text-error">{error}</div> : null}
        <AgentsDashboard token={token} planLabel={planLabel} onError={setError} onAgentsChanged={refreshCounts} />
      </div>
    </div>
  );
}