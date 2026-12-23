"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { NewAgentWizard } from "@/components/agents/NewAgentWizard";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { getLastAgentWorkspace, listAgents, listInstances, meRequest, organizationGet, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function OrganizationNewAgentPage() {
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
    void Promise.all([
      meRequest(token), organizationGet(token, id), listInstances(token).catch(() => []),
      listAgents(token).catch(() => []),
    ]).then(([me, organization, instances, agents]) => {
      setUser(me);
      setInstanceCount(Array.isArray(instances) ? instances.length : 0);
      setAgentCount(Array.isArray(agents) ? agents.length : 0);
      const workspace = getLastAgentWorkspace();
      setPlanLabel(workspace?.plan_name ? `${workspace.plan_name} plan` : organization.plan_name || "Organization");
    }).catch(() => router.replace("/organizations")).finally(() => setLoading(false));
  }, [id, router, token]);

  if (loading || !user) return <main className="flex min-h-screen items-center justify-center bg-bg3"><p className="text-sm text-muted">Loading…</p></main>;
  return (
    <div className="min-h-screen bg-bg3 pl-[220px] max-[700px]:pl-0">
      <DashboardSidebar userEmail={user.email} planLabel={planLabel} instanceCount={instanceCount} agentCount={agentCount} isSuperadmin={user.role === "superadmin"} onLogout={() => { clearToken(); setUser(null); router.refresh(); }} />
      <div className="flex min-h-screen flex-col">
        <header className="sticky top-0 z-10 flex h-[52px] items-center justify-between border-b border-border bg-bg px-7">
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
            <Link href={`/organizations/${id}/agents`} className="hover:text-ink">Agents</Link><span className="text-border2">›</span><span className="font-medium text-ink">New agent</span>
          </div>
          <button type="button" className="text-[12px] font-medium text-muted hover:text-ink" onClick={() => { if (window.confirm("Discard this draft and return to the agent list?")) router.push(`/organizations/${id}/agents`); }}>✕ Discard</button>
        </header>
        <NewAgentWizard token={token} />
      </div>
    </div>
  );
}