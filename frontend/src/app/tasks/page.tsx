"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { CheckCircle2, FileStack, ListTodo, Upload } from "lucide-react";

import { InstancesShell } from "@/components/instances/InstancesShell";
import {
  listActiveFileIngestTasksRequest,
  meRequest,
  type FileIngestTaskDTO,
  type MeUser,
} from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

const POLL_MS = 3000;

function formatProgress(p: number): string {
  if (Number.isNaN(p)) return "—";
  const x = p <= 1 && p >= 0 ? p * 100 : p;
  return `${Math.round(Math.min(100, Math.max(0, x)))}%`;
}

function stageLabel(stage: string): string {
  const s = stage.trim();
  if (!s) return "—";
  return s.replace(/_/g, " ");
}

export default function TasksPage() {
  const router = useRouter();
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [tasks, setTasks] = useState<FileIngestTaskDTO[]>([]);
  const [listErr, setListErr] = useState<string | null>(null);
  const [fetching, setFetching] = useState(false);

  const token = getToken() ?? "";

  const refresh = useCallback(async () => {
    if (!token) return;
    setFetching(true);
    setListErr(null);
    try {
      const list = await listActiveFileIngestTasksRequest(token);
      setTasks(list);
    } catch (e) {
      setListErr(e instanceof Error ? e.message : "Could not load tasks");
    } finally {
      setFetching(false);
    }
  }, [token]);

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

  useEffect(() => {
    if (!user || !token) return;
    void refresh();
    const id = setInterval(() => void refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [user, token, refresh]);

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

  if (loading) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3">
        <p className="text-sm text-muted">Loading…</p>
      </main>
    );
  }

  if (!user) {
    return (
      <main className="flex min-h-screen flex-col items-center justify-center gap-3 bg-bg3 px-6">
        <p className="text-sm text-muted">Sign in to view tasks.</p>
        <Link href="/login" className="text-sm text-accent underline">
          Sign in
        </Link>
      </main>
    );
  }

  return (
    <InstancesShell
      user={user}
      onLogout={logout}
      title="Task queue"
      headerRight={
        <span className="text-[11px] text-subtle">
          {fetching ? "Updating…" : `Live · every ${POLL_MS / 1000}s`}
        </span>
      }
    >
      <div className="mx-auto max-w-4xl px-7 py-8">
        <p className="text-[13px] leading-relaxed text-muted">
          Background jobs for <strong className="font-medium text-ink">file ingest</strong>: text extraction, chunking, embeddings, and
          writing into your memory instance. Only <strong className="font-medium text-ink">active</strong> jobs are listed (completed tasks
          drop off shortly after they finish).
        </p>

        {listErr ? (
          <div className="mt-5 rounded-xl border border-error-border bg-error-bg px-4 py-3 text-[12px] text-error">{listErr}</div>
        ) : null}

        {tasks.length === 0 && !listErr ? (
          <div className="mt-8 rounded-xl border border-border bg-bg p-6 shadow-sm">
            <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
              <div className="flex items-start gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-bg2 text-ink">
                  <ListTodo className="h-5 w-5" aria-hidden />
                </div>
                <div>
                  <h2 className="text-[14px] font-medium text-ink">No active tasks right now</h2>
                  <p className="mt-1 max-w-xl text-[12px] leading-relaxed text-muted">
                    Nothing is running in the queue. Upload a document from{" "}
                    <Link href="/files" className="font-medium text-accent hover:underline">
                      Files
                    </Link>{" "}
                    for a RAG, Wiki, or Graph instance — a row will appear here while the server processes it.
                  </p>
                </div>
              </div>
              <Link
                href="/files"
                className="inline-flex shrink-0 items-center justify-center rounded-lg bg-ink px-3 py-2 text-[12px] font-medium text-white hover:opacity-90"
              >
                Open Files
              </Link>
            </div>

            <div className="mt-6 grid gap-3 sm:grid-cols-3">
              <div className="rounded-lg border border-border bg-bg2/60 px-4 py-3">
                <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-subtle">
                  <Upload className="h-3.5 w-3.5 text-accent" aria-hidden />
                  Step 1
                </div>
                <p className="mt-2 text-[12px] font-medium text-ink">Upload</p>
                <p className="mt-0.5 text-[11px] leading-snug text-muted">Pick an instance and upload a file (or use the API).</p>
              </div>
              <div className="rounded-lg border border-border bg-bg2/60 px-4 py-3">
                <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-subtle">
                  <FileStack className="h-3.5 w-3.5 text-accent" aria-hidden />
                  Step 2
                </div>
                <p className="mt-2 text-[12px] font-medium text-ink">Track</p>
                <p className="mt-0.5 text-[11px] leading-snug text-muted">Watch stage and progress refresh here automatically.</p>
              </div>
              <div className="rounded-lg border border-border bg-bg2/60 px-4 py-3">
                <div className="flex items-center gap-2 text-[11px] font-medium uppercase tracking-wide text-subtle">
                  <CheckCircle2 className="h-3.5 w-3.5 text-success-text" aria-hidden />
                  Step 3
                </div>
                <p className="mt-2 text-[12px] font-medium text-ink">Use memory</p>
                <p className="mt-0.5 text-[11px] leading-snug text-muted">When the job completes, query or browse the instance as usual.</p>
              </div>
            </div>
          </div>
        ) : null}

        {tasks.length > 0 ? (
          <div className="mt-8 overflow-hidden rounded-xl border border-border bg-bg shadow-sm">
            <div className="border-b border-border bg-bg2 px-4 py-2">
              <span className="text-[10px] font-medium uppercase tracking-[0.08em] text-subtle">Active ingest jobs</span>
              <span className="ml-2 text-[10px] text-subtle">({tasks.length})</span>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[640px] text-left text-[13px]">
                <thead>
                  <tr className="border-b border-border bg-bg2 text-[10px] font-medium uppercase tracking-wide text-subtle">
                    <th className="px-4 py-2.5 font-medium">Instance</th>
                    <th className="px-4 py-2.5 font-medium">File</th>
                    <th className="px-4 py-2.5 font-medium">Type</th>
                    <th className="px-4 py-2.5 font-medium">Status</th>
                    <th className="px-4 py-2.5 font-medium">Stage</th>
                    <th className="px-4 py-2.5 font-medium">Progress</th>
                  </tr>
                </thead>
                <tbody>
                  {tasks.map((t) => (
                    <tr key={t.id} className="border-b border-border last:border-b-0">
                      <td className="px-4 py-2.5 align-top">
                        <div className="font-medium text-ink">{t.instance_name || "—"}</div>
                        <div className="font-mono text-[10px] text-subtle">{t.instance_id.slice(0, 8)}…</div>
                      </td>
                      <td className="max-w-[200px] px-4 py-2.5 align-top">
                        <div className="truncate font-medium text-ink" title={t.filename}>
                          {t.filename || "—"}
                        </div>
                      </td>
                      <td className="px-4 py-2.5 align-top text-muted">{t.memory_type}</td>
                      <td className="px-4 py-2.5 align-top capitalize text-ink">{t.status}</td>
                      <td className="px-4 py-2.5 align-top text-muted">{stageLabel(t.stage)}</td>
                      <td className="px-4 py-2.5 align-top">
                        <div className="flex items-center gap-2">
                          <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-bg2">
                            <div
                              className="h-full rounded-full bg-accent"
                              style={{ width: formatProgress(t.progress) }}
                            />
                          </div>
                          <span className="w-9 shrink-0 tabular-nums text-[11px] text-subtle">{formatProgress(t.progress)}</span>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        ) : null}
      </div>
    </InstancesShell>
  );
}
