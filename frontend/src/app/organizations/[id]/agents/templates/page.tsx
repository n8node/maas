"use client";

import { useCallback, useEffect, useState } from "react";
import { useParams, useRouter } from "next/navigation";

import { AgentTemplatesCatalog } from "@/components/agents/AgentTemplatesCatalog";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { getLastAgentWorkspace, listAgents, listInstances, meRequest, organizationGet, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function OrganizationAgentTemplatesPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const token = getToken() ?? "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);
  const [planLabel, setPlanLabel] = useState("Organization");

  useEffect(() => {
    if (!token) { router.replace("/login"); return; }
    void Promise.all([meRequest(token), organizationGet(token, id), listInstances(token).catch(() => []), listAgents(token).catch(() => [])])
      .then(([me, organization, instances, agents]) => {
        setUser(me); setInstanceCount(Array.isArray(instances) ? instances.length : 0);
        setAgentCount(Array.isArray(agents) ? agents.length : 0);
        const workspace = getLastAgentWorkspace();
        setPlanLabel(workspace?.plan_name ? `${workspace.plan_name} plan` : organization.plan_name || "Organization");
      }).catch(() => router.replace("/organizations")).finally(() => setLoading(false));
  }, [id, router, token]);

  const refreshCounts = useCallback(async () => {
    const [agents, instances] = await Promise.all([listAgents(token).catch(() => []), listInstances(token).catch(() => [])]);
    setAgentCount(Array.isArray(agents) ? agents.length : 0); setInstanceCount(Array.isArray(instances) ? instances.length : 0);
    const workspace = getLastAgentWorkspace();
    if (workspace?.plan_name) setPlanLabel(`${workspace.plan_name} plan`);
  }, [token]);

  if (loading || !user) return <main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Loading templates…</main>;
  return <div className="min-h-screen pl-[220px] max-[700px]:pl-0"><DashboardSidebar userEmail={user.email} planLabel={planLabel} instanceCount={instanceCount} agentCount={agentCount} isSuperadmin={user.role === "superadmin"} onLogout={() => { clearToken(); setUser(null); router.refresh(); }} /><AgentTemplatesCatalog token={token} onAgentsChanged={refreshCounts} /></div>;
}