"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { InstancesShell } from "@/components/instances/InstancesShell";
import { EpisodicInstancePanels } from "@/components/instances/EpisodicInstancePanels";
import { GraphInstancePanels } from "@/components/instances/GraphInstancePanels";
import { RagInstancePanels } from "@/components/instances/RagInstancePanels";
import { WikiInstancePanels } from "@/components/instances/WikiInstancePanels";
import { WorkingInstancePanels } from "@/components/instances/WorkingInstancePanels";
import { ReflectiveInstancePanels } from "@/components/instances/ReflectiveInstancePanels";
import { deleteInstance, getInstance, getLastMemoryWorkspace, isOrganizationMemoryWorkspace, instanceWorkspacePath, listInstances, type MeUser, type MemoryInstanceDTO } from "@/lib/api";
import { getToken } from "@/lib/token";

type Props = { user: MeUser; onLogout?: () => void; instanceId: string };

export function InstanceDetail({ user, onLogout, instanceId }: Props) {
  const router = useRouter();
  const token = getToken() ?? "";
  const organizationRoute = isOrganizationMemoryWorkspace();
  const [inst, setInst] = useState<MemoryInstanceDTO | null>(null);
  const [canManage, setCanManage] = useState(!organizationRoute);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token || !instanceId) return;
    setErr(null);
    setLoading(true);
    try {
      const m = await getInstance(token, instanceId);
      setInst(m);
      if (organizationRoute) {
        await listInstances(token);
        setCanManage(getLastMemoryWorkspace()?.can_manage === true);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load instance");
      setInst(null);
    } finally {
      setLoading(false);
    }
  }, [token, instanceId, organizationRoute]);

  useEffect(() => {
    load();
  }, [load]);

  async function onDelete() {
    if (!token || !inst) return;
    if (!window.confirm(`Delete instance “${inst.name}”? This removes all data for this instance.`)) return;
    try {
      await deleteInstance(token, instanceId);
      router.push(instanceWorkspacePath());
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Delete failed");
    }
  }

  if (loading) {
    return (
      <InstancesShell user={user} onLogout={onLogout} title="Instance" headerRight={null}>
        <div className="flex flex-1 items-center justify-center p-7">
          <p className="text-sm text-muted">Loading…</p>
        </div>
      </InstancesShell>
    );
  }

  if (err || !inst) {
    return (
      <InstancesShell user={user} onLogout={onLogout} title="Instance" headerRight={null}>
        <div className="max-w-lg p-7">
          <div className="rounded-lg border border-error-border bg-error-bg px-4 py-3 text-xs text-error">{err ?? "Not found"}</div>
          <Link href={instanceWorkspacePath()} className="mt-4 inline-block text-[12px] font-medium text-accent hover:underline">
            ← All instances
          </Link>
        </div>
      </InstancesShell>
    );
  }

  const mt = inst.memory_type;
  const isRag = mt === "rag";
  const isWiki = mt === "wiki";
  const isEpisodic = mt === "episodic";
  const isWorking = mt === "working";
  const isGraph = mt === "graph";
  const isReflective = mt === "reflective";
  const typeBadge =
    mt === "rag"
      ? "RAG"
      : mt === "wiki"
        ? "Wiki"
        : mt === "episodic"
          ? "Episodic"
          : mt === "working"
            ? "Working"
            : mt === "graph"
              ? "Graph"
              : mt === "reflective"
                ? "Reflective"
                : mt
                ? mt.toUpperCase()
                : "Unknown";
  const fullBleed = isWiki || isRag || isEpisodic || isWorking || isGraph || isReflective;
  return (
    <InstancesShell
      user={user}
      onLogout={onLogout}
      title={fullBleed ? "" : inst.name}
      omitHeader={fullBleed}
      headerRight={
        fullBleed ? null : (
          <div className="flex items-center gap-3">
            <span className="hidden text-[12px] text-muted sm:inline">
              {typeBadge} · {inst.status}
            </span>
            {canManage ? <button type="button" onClick={onDelete} className="text-[12px] font-medium text-error hover:underline">Delete</button> : null}
            <Link href={instanceWorkspacePath()} className="text-[12px] font-medium text-accent hover:underline">
              List
            </Link>
          </div>
        )
      }
    >
      {organizationRoute ? (
        <div className="border-b border-[#e8c48a] bg-[#faeeda] px-4 py-2.5 text-[12px] text-[#633806] sm:px-6 lg:px-7">
          Organization billing is not available yet. Metered ingestion, queries, and Gardener transformations are disabled so no member&apos;s personal token balance is charged. Shared data remains visible to organization members.
        </div>
      ) : null}
      {isWiki ? (
        <WikiInstancePanels
          instanceId={instanceId}
          inst={inst}
          onRefreshInstance={load}
          onDeleteInstance={onDelete}
        />
      ) : isRag ? (
        <RagInstancePanels
          instanceId={instanceId}
          inst={inst}
          onRefreshInstance={load}
          onDeleteInstance={onDelete}
        />
      ) : isEpisodic ? (
        <EpisodicInstancePanels
          instanceId={instanceId}
          inst={inst}
          onRefreshInstance={load}
          onDeleteInstance={onDelete}
        />
      ) : isWorking ? (
        <WorkingInstancePanels
          instanceId={instanceId}
          inst={inst}
          onRefreshInstance={load}
          onDeleteInstance={onDelete}
        />
      ) : isGraph ? (
        <GraphInstancePanels
          instanceId={instanceId}
          inst={inst}
          onRefreshInstance={load}
          onDeleteInstance={onDelete}
        />
      ) : isReflective ? (
        <ReflectiveInstancePanels
          instanceId={instanceId}
          inst={inst}
          onRefreshInstance={load}
          onDeleteInstance={onDelete}
        />
      ) : (
        <div className="p-7">
          <p className="text-[13px] text-muted">
            Dashboard for memory type <span className="font-medium text-ink">{typeBadge}</span> is not available in this build.
          </p>
          <Link href={instanceWorkspacePath()} className="mt-4 inline-block text-[12px] font-medium text-accent hover:underline">
            ← All instances
          </Link>
        </div>
      )}
    </InstancesShell>
  );
}
