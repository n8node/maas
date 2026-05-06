"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { NewAgentWizard } from "@/components/agents/NewAgentWizard";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { billingMeRequest, listAgents, listInstances, meRequest, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function NewAgentPage() {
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
    Promise.all([
      meRequest(token),
      listInstances(token).catch(() => []),
      listAgents(token).catch(() => []),
      billingMeRequest(token).catch(() => null),
    ])
      .then(([me, list, agents, billing]) => {
        setUser(me);
        setInstanceCount(Array.isArray(list) ? list.length : 0);
        setAgentCount(Array.isArray(agents) ? agents.length : 0);
        if (billing?.plan) setPlanLabel(`${billing.plan.name} plan`);
      })
      .catch(() => {
        clearToken();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    if (!loading && !getToken()) {
      router.replace("/login");
    }
  }, [loading, router]);

  if (!user || loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3">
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
      <div className="flex min-h-screen flex-col">
        <header className="sticky top-0 z-10 flex h-[52px] items-center justify-between border-b border-border bg-bg px-7">
          <div className="flex flex-wrap items-center gap-1.5 text-[12px] text-muted">
            <Link href="/agents" className="hover:text-ink">
              Agents
            </Link>
            <span className="text-border2">›</span>
            <span className="font-medium text-ink">New agent</span>
          </div>
          <button
            type="button"
            className="text-[12px] font-medium text-muted hover:text-ink"
            onClick={() => {
              if (window.confirm("Discard this draft and return to the agent list?")) router.push("/agents");
            }}
          >
            ✕ Discard
          </button>
        </header>

        <div className="flex min-h-0 flex-1 flex-col">
          <NewAgentWizard token={token} />
        </div>
      </div>
    </div>
  );
}
