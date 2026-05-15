"use client";

import { useParams, useRouter } from "next/navigation";
import { useEffect } from "react";

export default function AgentCoreMemoryPage() {
  const router = useRouter();
  const params = useParams();
  const agentId = typeof params.id === "string" ? params.id : "";

  useEffect(() => {
    if (!agentId) {
      router.replace("/agents");
      return;
    }
    router.replace(`/agents/${agentId}?tab=core-memory`);
  }, [agentId, router]);

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg3 pl-[220px]">
      <p className="text-sm text-muted">Opening core memory tab…</p>
    </main>
  );
}
