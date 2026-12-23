"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect, useState } from "react";

import { AgentInstanceView } from "@/components/agents/AgentInstanceView";
import { meRequest, organizationGet, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function OrganizationAgentDetailPage() {
  const router = useRouter();
  const params = useParams();
  const id = typeof params.agentId === "string" ? params.agentId : "";
  const organizationID = typeof params.id === "string" ? params.id : "";
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    const token = getToken();
    if (!token) { router.replace("/login"); return; }
    void Promise.all([meRequest(token), organizationGet(token, organizationID)])
      .then(([me]) => setUser(me)).catch(() => router.replace("/organizations"))
      .finally(() => setLoading(false));
  }, [organizationID, router]);

  if (loading || !user || !id) return <main className="flex min-h-screen items-center justify-center bg-bg3 text-sm text-muted">Loading agent…</main>;
  return <AgentInstanceView user={user} agentId={id} onLogout={() => { clearToken(); setUser(null); router.refresh(); }} />;
}