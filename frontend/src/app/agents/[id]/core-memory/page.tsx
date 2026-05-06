"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { billingMeRequest, listAgents, listInstances, meRequest, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function AgentCoreMemoryPage() {
  const router = useRouter();
  const params = useParams();
  const agentId = typeof params.id === "string" ? params.id : "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);

  useEffect(() => {
    const token = getToken();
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
  }, []);

  useEffect(() => {
    const token = getToken();
    if (!token) return;
    billingMeRequest(token)
      .then((b) => setPlanLabel(b.plan ? `${b.plan.name} plan` : "Free plan"))
      .catch(() => setPlanLabel("Free plan"));
    Promise.all([listInstances(token).catch(() => []), listAgents(token).catch(() => [])]).then(([ic, ag]) => {
      setInstanceCount(Array.isArray(ic) ? ic.length : 0);
      setAgentCount(Array.isArray(ag) ? ag.length : 0);
    });
  }, []);

  useEffect(() => {
    if (!loading && !user && !getToken()) router.replace("/login");
  }, [loading, user, router]);

  if (loading || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3 pl-[220px]">
        <p className="text-sm text-muted">Loading…</p>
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
      <div className="min-h-screen px-7 py-7">
        <div className="mb-6 text-[12px] text-muted">
          <Link href="/agents" className="hover:text-ink">
            Agents
          </Link>
          <span className="mx-1 text-border2">›</span>
          <Link href={`/agents/${agentId}`} className="hover:text-ink">
            Agent
          </Link>
          <span className="mx-1 text-border2">›</span>
          <span className="font-medium text-ink">Core memory</span>
        </div>
        <h1 className="text-[15px] font-medium text-ink">Core memory</h1>
        <p className="mt-2 max-w-xl text-[13px] text-subtle">
          Viewer for self-editing <code className="font-mono text-[12px]">__core__</code> entries, audit timeline, and rollback
          will appear here.
        </p>
      </div>
    </div>
  );
}
