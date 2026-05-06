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
import { deleteInstance, getInstance, type MeUser, type MemoryInstanceDTO } from "@/lib/api";
import { getToken } from "@/lib/token";

type Props = { user: MeUser; onLogout?: () => void; instanceId: string };

export function InstanceDetail({ user, onLogout, instanceId }: Props) {
  const router = useRouter();
  const token = getToken() ?? "";
  const [inst, setInst] = useState<MemoryInstanceDTO | null>(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token || !instanceId) return;
    setErr(null);
    setLoading(true);
    try {
      const m = await getInstance(token, instanceId);
      setInst(m);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load instance");
      setInst(null);
    } finally {
      setLoading(false);
    }
  }, [token, instanceId]);

  useEffect(() => {
    load();
  }, [load]);

  async function onDelete() {
    if (!token || !inst) return;
    if (!window.confirm(`Delete instance “${inst.name}”? This removes all data for this instance.`)) return;
    try {
      await deleteInstance(token, instanceId);
      router.push("/instances");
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
          <Link href="/instances" className="mt-4 inline-block text-[12px] font-medium text-accent hover:underline">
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
            <button type="button" onClick={onDelete} className="text-[12px] font-medium text-error hover:underline">
              Delete
            </button>
            <Link href="/instances" className="text-[12px] font-medium text-accent hover:underline">
              List
            </Link>
          </div>
        )
      }
    >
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
          <Link href="/instances" className="mt-4 inline-block text-[12px] font-medium text-accent hover:underline">
            ← All instances
          </Link>
        </div>
      )}
    </InstancesShell>
  );
}
