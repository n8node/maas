"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import {
  billingMeRequest,
  cancelFileIngestTaskRequest,
  listAgents,
  listFileIngestTasksRequest,
  listInstances,
  meRequest,
  retryFileIngestTaskRequest,
  storedFilesOverviewRequest,
  type FileIngestTaskDTO,
  type MeUser,
} from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

type TaskStatus = "running" | "completed" | "failed" | "pending" | "cancelled";

type TaskLogLine = {
  ts: string;
  type: "ok" | "err" | "info";
  msg: string;
};

type UiTask = {
  id: string;
  name: string;
  instance: string;
  instanceId: string;
  uploadedBy: string | null;
  createdAt: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  objectKey: string;
  type: string;
  status: TaskStatus;
  progress: number;
  stage: string;
  started: string | null;
  finished: string | null;
  duration: string | null;
  completedAtIso: string | null;
  chunks: number | null;
  size: string;
  errorMessage: string;
  log: TaskLogLine[];
};

function statusLabel(status: TaskStatus): string {
  const labels: Record<TaskStatus, string> = {
    running: "Running",
    completed: "Done",
    failed: "Failed",
    pending: "Pending",
    cancelled: "Cancelled",
  };
  return labels[status];
}

function statusIcon(status: TaskStatus) {
  switch (status) {
    case "running":
      return (
        <svg className="spin" width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#3b82f6" strokeWidth="2">
          <circle cx="8" cy="8" r="5.5" strokeDasharray="8 28" strokeLinecap="round" />
        </svg>
      );
    case "completed":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#16a34a" strokeWidth="2">
          <path d="M4 8l3 3 5-5" />
        </svg>
      );
    case "failed":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#ef4444" strokeWidth="2">
          <path d="M5 5l6 6M11 5l-6 6" />
        </svg>
      );
    case "pending":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#f59e0b" strokeWidth="2">
          <circle cx="8" cy="8" r="5.5" />
          <path d="M8 5v3.5l2 1.5" />
        </svg>
      );
    case "cancelled":
      return (
        <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="#9b9b93" strokeWidth="2">
          <circle cx="8" cy="8" r="5.5" />
          <path d="M6 8h4" />
        </svg>
      );
    default:
      return null;
  }
}

function mapBackendStatus(status: string): TaskStatus {
  const s = status.trim().toLowerCase();
  if (s === "queued") return "pending";
  if (s === "processing") return "running";
  if (s === "completed") return "completed";
  if (s === "failed") return "failed";
  if (s === "cancelled") return "cancelled";
  return "pending";
}

function parseDurationToSeconds(duration: string): number {
  const match = /(?:(\d+)m)?\s*(?:(\d+)s)?/i.exec(duration);
  if (!match) return 0;
  const m = Number(match[1] ?? 0);
  const s = Number(match[2] ?? 0);
  return m * 60 + s;
}

function formatAvgDuration(seconds: number): string {
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return `${m}m ${String(s).padStart(2, "0")}s`;
}

function formatBytes(byteSize: number): string {
  if (!Number.isFinite(byteSize) || byteSize <= 0) return "—";
  if (byteSize >= 1024 * 1024) {
    return `${(byteSize / (1024 * 1024)).toFixed(1)} MB`;
  }
  if (byteSize >= 1024) {
    return `${Math.round(byteSize / 1024)} KB`;
  }
  return `${byteSize} B`;
}

function formatTime(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return d.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit", hour12: false });
}

function formatRelative(iso: string | null): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  const diffSec = Math.max(0, Math.round((Date.now() - d.getTime()) / 1000));
  if (diffSec < 10) return "just now";
  if (diffSec < 60) return `${diffSec}s ago`;
  if (diffSec < 3600) return `${Math.floor(diffSec / 60)} min ago`;
  if (diffSec < 86400) return `${Math.floor(diffSec / 3600)}h ago`;
  return `${Math.floor(diffSec / 86400)}d ago`;
}

function formatDurationBetween(startIso: string | null, endIso: string | null): string | null {
  if (!startIso || !endIso) return null;
  const start = new Date(startIso).getTime();
  const end = new Date(endIso).getTime();
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  const sec = Math.max(0, Math.round((end - start) / 1000));
  return formatAvgDuration(sec);
}

function inferChunks(result: unknown): number | null {
  if (!result || typeof result !== "object") return null;
  const raw = (result as Record<string, unknown>).chunks_added;
  if (typeof raw === "number" && Number.isFinite(raw)) return Math.max(0, Math.round(raw));
  if (typeof raw === "string") {
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return Math.max(0, Math.round(parsed));
  }
  return null;
}

function toUiTask(task: FileIngestTaskDTO): UiTask {
  const status = mapBackendStatus(task.status);
  const progressRaw = Number(task.progress);
  const pct = progressRaw <= 1 ? progressRaw * 100 : progressRaw;
  const progress = Math.max(0, Math.min(100, Number.isFinite(pct) ? pct : 0));
  const stage = task.stage?.trim() ? task.stage.replace(/_/g, " ") : status === "pending" ? "queued" : "processing";
  const startedIso = task.started_at ?? null;
  const finishedIso = task.completed_at ?? null;
  const started = status === "pending" ? formatRelative(task.created_at ?? null) : formatRelative(startedIso);
  const finished = formatTime(finishedIso);
  const duration = formatDurationBetween(startedIso, finishedIso);
  const log: TaskLogLine[] = [
    {
      ts: formatTime(task.created_at) ?? "--:--",
      type: "info",
      msg: "Task queued",
    },
    {
      ts: formatTime(task.started_at ?? null) ?? "--:--",
      type: "info",
      msg: `Stage: ${stage}`,
    },
  ];
  if (status === "failed" && task.error_message) {
    log.push({ ts: formatTime(task.completed_at ?? null) ?? "--:--", type: "err", msg: task.error_message });
  }
  if (status === "completed") {
    log.push({ ts: formatTime(task.completed_at ?? null) ?? "--:--", type: "ok", msg: "Task completed successfully" });
  }

  return {
    id: task.id,
    name: task.filename || "(no filename)",
    instance: task.instance_name || task.instance_id,
    instanceId: task.instance_id,
    uploadedBy: task.initiated_by ?? task.uploaded_by ?? task.created_by ?? null,
    createdAt: task.created_at ?? null,
    startedAt: task.started_at ?? null,
    finishedAt: task.completed_at ?? null,
    objectKey: task.object_key ?? "",
    type: (task.memory_type || "rag").toUpperCase(),
    status,
    progress,
    stage,
    started,
    finished,
    duration,
    completedAtIso: task.completed_at ?? null,
    chunks: inferChunks(task.result),
    size: formatBytes(task.byte_size),
    errorMessage: task.error_message || "",
    log,
  };
}

export default function TasksPage({ organizationId: organizationIdProp }: { organizationId?: string } = {}) {
  const router = useRouter();
  const { id: routeOrganizationId } = useParams<{ id?: string }>();
  const organizationId = organizationIdProp ?? routeOrganizationId;
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);
  const [instanceCount, setInstanceCount] = useState(0);
  const [agentCount, setAgentCount] = useState(0);
  const [storedFilesCount, setStoredFilesCount] = useState<number | null>(null);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [tokensUsed, setTokensUsed] = useState(0);
  const [tokensMax, setTokensMax] = useState(0);
  const [storageUsedBytes, setStorageUsedBytes] = useState(0);
  const [storageMaxBytes, setStorageMaxBytes] = useState(0);

  const [allTasks, setAllTasks] = useState<UiTask[]>([]);
  const [listErr, setListErr] = useState<string | null>(null);
  const [updating, setUpdating] = useState(false);
  const [actionBusyTaskId, setActionBusyTaskId] = useState<string | null>(null);
  const [currentTab, setCurrentTab] = useState<"all" | TaskStatus>("all");
  const [searchQ, setSearchQ] = useState("");
  const [detailTaskId, setDetailTaskId] = useState<string | null>(null);
  const taskRequestSequence = useRef(0);
  const currentWorkspaceId = useRef(organizationId);
  currentWorkspaceId.current = organizationId;

  const token = getToken() ?? "";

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
    if (!loading && !user && !getToken()) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  const refresh = useCallback(async (workspaceId: string | undefined) => {
    if (!token || workspaceId !== organizationId) return;
    const sequence = ++taskRequestSequence.current;
    setUpdating(true);
    try {
      const list = await listFileIngestTasksRequest(token, { active: "all", limit: 200 });
      if (sequence !== taskRequestSequence.current || workspaceId !== currentWorkspaceId.current) return;
      setAllTasks(list.map(toUiTask));
      setListErr(null);
    } catch (error) {
      if (sequence === taskRequestSequence.current && workspaceId === currentWorkspaceId.current) setListErr(error instanceof Error ? error.message : "Could not load tasks");
    } finally {
      if (sequence === taskRequestSequence.current && workspaceId === currentWorkspaceId.current) setUpdating(false);
    }
  }, [token, organizationId]);

  useEffect(() => {
    taskRequestSequence.current += 1;
    setAllTasks([]);
    setDetailTaskId(null);
    setListErr(null);
    setCurrentTab("all");
  }, [organizationId]);

  useEffect(() => {
    if (!user || !token) return;
    void refresh(organizationId);
    const id = setInterval(() => void refresh(organizationId), 3000);
    return () => clearInterval(id);
  }, [user, token, organizationId, refresh]);

  useEffect(() => {
    if (!user || !token) return;
    Promise.all([
      listInstances(token).catch(() => []),
      listAgents(token).catch(() => []),
      storedFilesOverviewRequest(token).catch(() => null),
      organizationId ? Promise.resolve(null) : billingMeRequest(token).catch(() => null),
    ]).then(([instances, agents, filesOverview, billing]) => {
      setInstanceCount(Array.isArray(instances) ? instances.length : 0);
      setAgentCount(Array.isArray(agents) ? agents.length : 0);
      setStoredFilesCount(filesOverview && typeof filesOverview.total_files === "number" ? filesOverview.total_files : null);
      if (!billing) return;
      const maxTok = Number(billing.plan?.monthly_tokens ?? 0);
      const rem = Number(billing.tokens_remaining ?? 0);
      const maxStorage =
        typeof billing.storage_limit_bytes === "number" && billing.storage_limit_bytes > 0
          ? billing.storage_limit_bytes
          : Number(billing.plan?.max_storage_mb ?? 0) * 1024 * 1024;
      setPlanLabel(billing.plan ? `${billing.plan.name} plan` : "Free plan");
      setTokensMax(maxTok > 0 ? maxTok : 0);
      setTokensUsed(maxTok > 0 ? Math.max(0, maxTok - rem) : 0);
      setStorageUsedBytes(Number(billing.storage_used_bytes ?? 0));
      setStorageMaxBytes(Number.isFinite(maxStorage) && maxStorage > 0 ? maxStorage : 0);
    });
  }, [user, token, organizationId]);

  const activeTasks = useMemo(() => allTasks.filter((task) => task.status === "running" || task.status === "pending"), [allTasks]);
  const historyTasks = useMemo(
    () => allTasks.filter((task) => task.status === "completed" || task.status === "failed" || task.status === "cancelled"),
    [allTasks],
  );

  const activeVisible = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return activeTasks.filter((t) => {
      if (currentTab !== "all" && t.status !== currentTab) return false;
      if (q && !`${t.name} ${t.instance} ${t.instanceId} ${t.type} ${t.objectKey} ${t.errorMessage}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [activeTasks, currentTab, searchQ]);

  const historyVisible = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return historyTasks.filter((t) => {
      if (currentTab !== "all" && t.status !== currentTab) return false;
      if (q && !`${t.name} ${t.instance} ${t.instanceId} ${t.type} ${t.objectKey} ${t.errorMessage}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [historyTasks, currentTab, searchQ]);

  const counts = useMemo(() => {
    const all = allTasks;
    const by = (status: TaskStatus) => all.filter((x) => x.status === status).length;
    return {
      all: all.length,
      running: by("running"),
      pending: by("pending"),
      completed: by("completed"),
      failed: by("failed"),
    };
  }, [allTasks]);

  const stats = useMemo(() => {
    const now = new Date();
    const completedToday = historyTasks.filter((item) => {
      if (item.status !== "completed" || !item.completedAtIso) return false;
      const when = new Date(item.completedAtIso);
      return (
        when.getFullYear() === now.getFullYear() &&
        when.getMonth() === now.getMonth() &&
        when.getDate() === now.getDate()
      );
    }).length;
    const failed = allTasks.filter((item) => item.status === "failed").length;
    const running = activeTasks.filter((item) => item.status === "running").length;
    const durations = historyTasks
      .filter((item) => item.duration)
      .slice(0, 10)
      .map((item) => parseDurationToSeconds(item.duration as string));
    const avgSeconds = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;
    return {
      running,
      completedToday,
      failed,
      avg: formatAvgDuration(avgSeconds),
    };
  }, [allTasks, activeTasks, historyTasks]);

  const detailTask = useMemo(() => {
    if (!detailTaskId) return null;
    return allTasks.find((item) => item.id === detailTaskId) ?? null;
  }, [detailTaskId, allTasks]);

  async function cancelTask(taskId: string) {
    if (!token || actionBusyTaskId) return;
    setActionBusyTaskId(taskId);
    try {
      await cancelFileIngestTaskRequest(token, taskId);
      await refresh(organizationId);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not cancel task");
    } finally {
      setActionBusyTaskId(null);
    }
  }

  async function retryTask(taskId: string) {
    if (!token || actionBusyTaskId) return;
    setActionBusyTaskId(taskId);
    try {
      await retryFileIngestTaskRequest(token, taskId);
      await refresh(organizationId);
    } catch (error) {
      window.alert(error instanceof Error ? error.message : "Could not retry task");
    } finally {
      setActionBusyTaskId(null);
    }
  }

  function logout() {
    clearToken();
    setUser(null);
    router.replace("/login");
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
    <div className="tasks-page">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instanceCount}
        agentCount={agentCount}
        storedFilesCount={storedFilesCount}
        isSuperadmin={user.role === "superadmin"}
        tokensUsed={tokensUsed}
        tokensMax={tokensMax}
        storageUsedBytes={storageUsedBytes}
        storageMaxBytes={storageMaxBytes}
        supportTicket={null}
        supportTicketCreateHref="/support/tickets/new"
        hidePersonalUsage={Boolean(organizationId)}
        onLogout={logout}
      />

      <div className="main">
        <div className="topbar">
          <span className="topbar-title">Task queue</span>
          <div className="topbar-right">
            <button className="btn-ghost" onClick={() => router.push(organizationId ? `/organizations/${organizationId}/files` : "/files")} type="button">
              Open Files
            </button>
            <div className="live-pill">
              <div className="live-dot" />
              {updating ? "Updating…" : "Live · every 3s"}
            </div>
          </div>
        </div>

        <div className="content">
          <div className="desc-bar">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="8" cy="8" r="6.5" />
              <path d="M8 7v4M8 5.5v.5" />
            </svg>
            Background file processing jobs: text extraction, chunking, embeddings, and writing into the selected memory workspace.
            Task ownership and history stay with this workspace.
          </div>
          {listErr ? <div className="inline-error">{listErr}</div> : null}

          <div className="stats-row">
            <div className="stat-card">
              <div className="stat-label">Running</div>
              <div className="stat-value blue">{stats.running}</div>
              <div className="stat-sub">in progress now</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Completed today</div>
              <div className="stat-value green">{stats.completedToday}</div>
              <div className="stat-sub">since midnight</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Failed</div>
              <div className="stat-value red">{stats.failed}</div>
              <div className="stat-sub">requires attention</div>
            </div>
            <div className="stat-card">
              <div className="stat-label">Avg duration</div>
              <div className="stat-value">{stats.avg}</div>
              <div className="stat-sub">last 10 tasks</div>
            </div>
          </div>

          <div className="filter-bar">
            <div className="filter-left">
              <div className="filter-tabs">
                {[
                  { key: "all", label: "All", count: counts.all },
                  { key: "running", label: "Running", count: counts.running },
                  { key: "pending", label: "Pending", count: counts.pending },
                  { key: "completed", label: "Done", count: counts.completed },
                  { key: "failed", label: "Failed", count: counts.failed },
                  { key: "cancelled", label: "Cancelled", count: allTasks.filter((task) => task.status === "cancelled").length },
                ].map((tab) => (
                  <button
                    key={tab.key}
                    className={`filter-tab ${currentTab === tab.key ? "active" : ""}`}
                    type="button"
                    onClick={() => setCurrentTab(tab.key as "all" | TaskStatus)}
                  >
                    {tab.label} <span className="count">{tab.count}</span>
                  </button>
                ))}
              </div>
              <div className="search-box">
                <svg width="13" height="13" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                  <circle cx="6.5" cy="6.5" r="4.5" />
                  <path d="M10 10l3 3" />
                </svg>
                <input
                  className="search-input"
                  placeholder="Search tasks…"
                  value={searchQ}
                  onChange={(event) => setSearchQ(event.target.value)}
                />
              </div>
            </div>
            <button className="btn-primary" type="button" onClick={() => router.push(organizationId ? `/organizations/${organizationId}/files` : "/files")}>
              <svg width="12" height="12" viewBox="0 0 16 16" fill="none" stroke="white" strokeWidth="2">
                <path d="M8 2v12M2 8h12" />
              </svg>
              New ingest
            </button>
          </div>

          {activeVisible.length > 0 ? (
            <div className="active-section">
              <div className="section-label">Active</div>
              <div>
                {activeVisible.map((task) => (
                  <div key={task.id} className={`task-card ${task.status}`} onClick={() => setDetailTaskId(task.id)}>
                    <div className={`status-icon ${task.status}`}>{statusIcon(task.status)}</div>
                    <div className="task-body">
                      <div className="task-top">
                        <div className="task-name">{task.name}</div>
                        <div className="task-meta">
                          <span className={`status-badge ${task.status}`}>{statusLabel(task.status)}</span>
                        </div>
                      </div>
                      <div className="task-detail">
                        <span>
                          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                            <rect x="2" y="3" width="12" height="10" rx="1.5" />
                            <path d="M5 3V2M11 3V2M2 7h12" />
                          </svg>{" "}
                          {task.started}
                        </span>
                        <span>
                          <svg width="11" height="11" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.8">
                            <path d="M3 3h10v10H3z" />
                          </svg>{" "}
                          {task.instance}
                        </span>
                        <span className="tag">{task.type}</span>
                        <span>{task.size}</span>
                      </div>
                      <div className="progress-wrap">
                        <div className="progress-track">
                          <div className={`progress-fill ${task.status}`} style={{ width: `${task.status === "pending" ? 3 : task.progress}%` }} />
                        </div>
                        <span className="progress-pct">{task.status === "pending" ? "—" : `${Math.round(task.progress)}%`}</span>
                        <span className="stage-pill">{task.stage}</span>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          {historyVisible.length > 0 ? (
            <div className="history-section">
              <div className="section-label">History</div>
              <div className="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>File / Task</th>
                      <th>Instance</th>
                      <th>Type</th>
                      <th>Status</th>
                      <th>Duration</th>
                      <th>Finished</th>
                    </tr>
                  </thead>
                  <tbody>
                    {historyVisible.map((task) => (
                      <tr key={task.id} onClick={() => setDetailTaskId(task.id)}>
                        <td className="td-name">
                          <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                            <div className={`status-icon ${task.status}`} style={{ width: 24, height: 24, flexShrink: 0 }}>
                              {statusIcon(task.status)}
                            </div>
                            {task.name}
                          </div>
                        </td>
                        <td className="td-mono">{task.instance}</td>
                        <td>
                          <span className="tag">{task.type}</span>
                        </td>
                        <td>
                          <span className={`status-badge ${task.status}`}>{statusLabel(task.status)}</span>
                        </td>
                        <td className="td-mono">{task.duration ?? "—"}</td>
                        <td className="td-muted">{task.finished ?? "—"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          ) : null}

          {activeVisible.length === 0 && historyVisible.length === 0 ? (
            <div className="empty-state">
              <div className="empty-icon">⚙️</div>
              <div className="empty-title">No tasks match your filter</div>
              <div className="empty-sub">Try changing the status filter or search term.</div>
            </div>
          ) : null}
        </div>
      </div>

      <div className={`detail-overlay ${detailTask ? "open" : ""}`} onClick={(event) => event.target === event.currentTarget && setDetailTaskId(null)}>
        <div className="detail-panel">
          <button className="detail-close" type="button" onClick={() => setDetailTaskId(null)}>
            ✕
          </button>
          {detailTask ? (
            <div>
              <div className="detail-header">
                <div style={{ display: "flex", alignItems: "center", gap: 10, marginBottom: 10 }}>
                  <div className={`status-icon ${detailTask.status}`} style={{ width: 36, height: 36 }}>
                    {statusIcon(detailTask.status)}
                  </div>
                  <div>
                    <div className="detail-name">{detailTask.name}</div>
                    <span className={`status-badge ${detailTask.status}`}>{statusLabel(detailTask.status)}</span>
                  </div>
                </div>
              </div>
              <div className="detail-row">
                <span className="detail-key">Task ID</span>
                <span className="detail-val">{detailTask.id}</span>
              </div>
              <div className="detail-row">
                <span className="detail-key">Workspace resource</span>
                <span className="detail-val">{detailTask.name}</span>
              </div>
              <div className="detail-row">
                <span className="detail-key">Instance</span>
                <span className="detail-val">{detailTask.instance}</span>
              </div>
              <div className="detail-row">
                <span className="detail-key">Created at</span>
                <span className="detail-val">{detailTask.createdAt ? new Date(detailTask.createdAt).toLocaleString() : "—"}</span>
              </div>
              <div className="detail-row">
                <span className="detail-key">Started at</span>
                <span className="detail-val">{detailTask.startedAt ? new Date(detailTask.startedAt).toLocaleString() : "—"}</span>
              </div>
              <div className="detail-row">
                <span className="detail-key">Finished at</span>
                <span className="detail-val">{detailTask.finishedAt ? new Date(detailTask.finishedAt).toLocaleString() : "—"}</span>
              </div>
              {detailTask.uploadedBy ? <div className="detail-row">
                <span className="detail-key">Initiated by</span>
                <span className="detail-val">{detailTask.uploadedBy}</span>
              </div> : null}
              <div className="detail-row">
                <span className="detail-key">Object key</span>
                <span className="detail-val">{detailTask.objectKey || "—"}</span>
              </div>
              <div className="detail-row">
                <span className="detail-key">Type</span>
                <span className="detail-val">{detailTask.type}</span>
              </div>
              <div className="detail-row">
                <span className="detail-key">File size</span>
                <span className="detail-val">{detailTask.size || "—"}</span>
              </div>
              {"chunks" in detailTask && detailTask.chunks ? (
                <div className="detail-row">
                  <span className="detail-key">Chunks</span>
                  <span className="detail-val">{detailTask.chunks}</span>
                </div>
              ) : null}
              {"progress" in detailTask ? (
                <div className="detail-row">
                  <span className="detail-key">Progress</span>
                  <span className="detail-val">{Math.round(detailTask.progress)}%</span>
                </div>
              ) : null}
              {"duration" in detailTask ? (
                <div className="detail-row">
                  <span className="detail-key">Duration</span>
                  <span className="detail-val">{detailTask.duration ?? "—"}</span>
                </div>
              ) : null}
              {"finished" in detailTask ? (
                <div className="detail-row">
                  <span className="detail-key">Finished at</span>
                  <span className="detail-val">{detailTask.finished ?? "—"}</span>
                </div>
              ) : null}
              {"started" in detailTask ? (
                <div className="detail-row">
                  <span className="detail-key">Started</span>
                  <span className="detail-val">{detailTask.started ?? "—"}</span>
                </div>
              ) : null}
              <div
                style={{
                  marginTop: 14,
                  fontSize: 11,
                  fontWeight: 600,
                  letterSpacing: ".06em",
                  textTransform: "uppercase",
                  color: "var(--text-faint)",
                  marginBottom: 6,
                }}
              >
                Log output
              </div>
              <div className="log-box">
                {(detailTask.log ?? [{ ts: "--:--:--", type: "ok", msg: "Task completed successfully." }]).map((line) => (
                  <div key={`${line.ts}-${line.msg}`} className={`log-line ${line.type}`}>
                    <span className="log-ts">{line.ts}</span>
                    {line.msg}
                  </div>
                ))}
              </div>
              {detailTask.status === "failed" || detailTask.status === "cancelled" ? (
                <button
                  className="btn-primary"
                  type="button"
                  style={{ marginTop: 12, width: "100%", justifyContent: "center" }}
                  onClick={() => void retryTask(detailTask.id)}
                  disabled={actionBusyTaskId === detailTask.id}
                >
                  {actionBusyTaskId === detailTask.id ? "Retrying…" : "↩ Retry task"}
                </button>
              ) : null}
              {detailTask.status === "running" || detailTask.status === "pending" ? (
                <button
                  className="btn-ghost"
                  type="button"
                  style={{ marginTop: 12, width: "100%", justifyContent: "center", color: "var(--red)" }}
                  onClick={() => void cancelTask(detailTask.id)}
                  disabled={actionBusyTaskId === detailTask.id}
                >
                  {actionBusyTaskId === detailTask.id ? "Cancelling…" : "Cancel task"}
                </button>
              ) : null}
            </div>
          ) : null}
        </div>
      </div>

      <style jsx global>{`
        .tasks-page,
        .tasks-page * {
          box-sizing: border-box;
        }

        .tasks-page {
          --bg: #efefec;
          --sidebar-bg: #f7f7f5;
          --surface: #ffffff;
          --border: #e2e2de;
          --border-subtle: #eaeae6;
          --text: #1a1a18;
          --text-muted: #6b6b65;
          --text-faint: #9b9b93;
          --accent: #1a1a18;
          --accent-text: #ffffff;
          --green: #22c55e;
          --green-bg: #f0fdf4;
          --green-border: #bbf7d0;
          --red: #ef4444;
          --red-bg: #fef2f2;
          --red-border: #fecaca;
          --orange: #f59e0b;
          --orange-bg: #fffbeb;
          --orange-border: #fde68a;
          --blue: #3b82f6;
          --blue-bg: #eff6ff;
          --blue-border: #bfdbfe;
          --gray-bg: #f5f5f3;
          --sidebar-w: 220px;
          --header-h: 48px;
          --radius: 8px;
          --radius-sm: 5px;

          font-family: var(--font-inter), sans-serif;
          background: var(--bg);
          color: var(--text);
          font-size: 13.5px;
          line-height: 1.5;
          min-height: 100vh;
          display: block;
        }

        .tasks-page .sidebar {
          width: var(--sidebar-w);
          min-height: 100vh;
          background: var(--sidebar-bg);
          border-right: 1px solid var(--border);
          display: flex;
          flex-direction: column;
          flex-shrink: 0;
          position: fixed;
          top: 0;
          left: 0;
          bottom: 0;
          z-index: 10;
        }

        .tasks-page .sidebar-logo {
          display: flex;
          align-items: center;
          gap: 8px;
          padding: 14px 16px;
          border-bottom: 1px solid var(--border-subtle);
        }

        .tasks-page .logo-icon {
          width: 24px;
          height: 24px;
          background: var(--accent);
          border-radius: 6px;
          display: flex;
          align-items: center;
          justify-content: center;
        }

        .tasks-page .logo-icon svg {
          width: 14px;
          height: 14px;
          fill: white;
        }

        .tasks-page .logo-name {
          font-weight: 600;
          font-size: 13.5px;
        }

        .tasks-page .sidebar-nav {
          flex: 1;
          padding: 10px 8px;
        }

        .tasks-page .nav-section {
          margin-bottom: 18px;
        }

        .tasks-page .nav-label {
          font-size: 10px;
          font-weight: 600;
          letter-spacing: 0.08em;
          text-transform: uppercase;
          color: var(--text-faint);
          padding: 0 8px;
          margin-bottom: 4px;
        }

        .tasks-page .nav-item {
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 6px 8px;
          border-radius: var(--radius-sm);
          color: var(--text-muted);
          font-size: 13px;
          font-weight: 400;
          cursor: pointer;
          transition:
            background 0.12s,
            color 0.12s;
          text-decoration: none;
        }

        .tasks-page .nav-item:hover {
          background: var(--border-subtle);
          color: var(--text);
        }

        .tasks-page .nav-item.active {
          background: var(--accent);
          color: white;
          font-weight: 500;
        }

        .tasks-page .nav-item .badge {
          font-size: 10.5px;
          font-weight: 600;
          background: var(--border);
          color: var(--text-muted);
          padding: 1px 6px;
          border-radius: 10px;
          min-width: 20px;
          text-align: center;
        }

        .tasks-page .nav-item.active .badge {
          background: rgba(255, 255, 255, 0.2);
          color: white;
        }

        .tasks-page .nav-item .badge.admin {
          background: #fee2e2;
          color: #dc2626;
          font-size: 9px;
          letter-spacing: 0.04em;
        }

        .tasks-page .nav-item .badge.you {
          background: var(--blue-bg);
          color: var(--blue);
          font-size: 9px;
        }

        .tasks-page .main {
          margin-left: var(--sidebar-w);
          flex: 1;
          display: flex;
          flex-direction: column;
          min-height: 100vh;
        }

        .tasks-page .topbar {
          height: var(--header-h);
          border-bottom: 1px solid var(--border);
          display: flex;
          align-items: center;
          justify-content: space-between;
          padding: 0 24px;
          background: var(--bg);
          position: sticky;
          top: 0;
          z-index: 5;
        }

        .tasks-page .topbar-title {
          font-size: 14px;
          font-weight: 600;
        }

        .tasks-page .topbar-right {
          display: flex;
          align-items: center;
          gap: 12px;
        }

        .tasks-page .live-pill {
          display: flex;
          align-items: center;
          gap: 6px;
          font-size: 11.5px;
          color: var(--text-muted);
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: 20px;
          padding: 3px 10px;
        }

        .tasks-page .live-dot {
          width: 6px;
          height: 6px;
          border-radius: 50%;
          background: var(--green);
          animation: pulse 2s infinite;
        }

        .tasks-page .btn-ghost {
          font-size: 12px;
          color: var(--text-muted);
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius-sm);
          padding: 4px 10px;
          cursor: pointer;
          font-family: inherit;
          transition: background 0.12s;
          display: inline-flex;
          align-items: center;
        }

        .tasks-page .btn-ghost:hover {
          background: var(--border-subtle);
        }

        .tasks-page .content {
          padding: 24px;
          flex: 1;
        }

        .tasks-page .desc-bar {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 12px 16px;
          font-size: 12.5px;
          color: var(--text-muted);
          margin-bottom: 20px;
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .tasks-page .desc-bar strong {
          color: var(--text);
        }

        .tasks-page .inline-error {
          margin: -8px 0 14px;
          background: #fef2f2;
          border: 1px solid #fecaca;
          color: #ef4444;
          border-radius: var(--radius-sm);
          font-size: 12px;
          padding: 8px 10px;
        }

        .tasks-page .filter-bar {
          display: flex;
          align-items: center;
          justify-content: space-between;
          margin-bottom: 14px;
          gap: 10px;
          flex-wrap: wrap;
        }

        .tasks-page .filter-left {
          display: flex;
          align-items: center;
          gap: 8px;
        }

        .tasks-page .filter-tabs {
          display: flex;
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius-sm);
          padding: 2px;
        }

        .tasks-page .filter-tab {
          font-size: 12px;
          font-family: inherit;
          font-weight: 500;
          padding: 4px 12px;
          border-radius: 4px;
          border: none;
          background: transparent;
          color: var(--text-muted);
          cursor: pointer;
          transition: all 0.12s;
          display: flex;
          align-items: center;
          gap: 5px;
        }

        .tasks-page .filter-tab.active {
          background: var(--accent);
          color: white;
        }

        .tasks-page .filter-tab .count {
          font-size: 10px;
          font-weight: 600;
          opacity: 0.7;
        }

        .tasks-page .filter-tab.active .count {
          opacity: 0.8;
        }

        .tasks-page .search-box {
          display: flex;
          align-items: center;
          gap: 6px;
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius-sm);
          padding: 5px 10px;
          font-size: 12.5px;
          color: var(--text-muted);
        }

        .tasks-page .search-box svg {
          opacity: 0.5;
        }

        .tasks-page .search-input {
          border: none;
          background: transparent;
          font-family: inherit;
          font-size: 12.5px;
          color: var(--text);
          outline: none;
          width: 160px;
        }

        .tasks-page .search-input::placeholder {
          color: var(--text-faint);
        }

        .tasks-page .btn-primary {
          display: flex;
          align-items: center;
          gap: 6px;
          background: var(--accent);
          color: white;
          border: none;
          border-radius: var(--radius-sm);
          padding: 6px 14px;
          font-family: inherit;
          font-size: 12.5px;
          font-weight: 500;
          cursor: pointer;
          transition: opacity 0.12s;
        }

        .tasks-page .btn-primary:hover {
          opacity: 0.85;
        }

        .tasks-page .active-section {
          margin-bottom: 20px;
        }

        .tasks-page .section-label {
          font-size: 11px;
          font-weight: 600;
          letter-spacing: 0.06em;
          text-transform: uppercase;
          color: var(--text-faint);
          margin-bottom: 8px;
          padding-left: 2px;
        }

        .tasks-page .task-card {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 14px 16px;
          display: flex;
          align-items: flex-start;
          gap: 14px;
          transition: border-color 0.15s;
          position: relative;
          overflow: hidden;
          cursor: pointer;
        }

        .tasks-page .task-card + .task-card {
          margin-top: 6px;
        }

        .tasks-page .task-card:hover {
          border-color: #c8c8c4;
        }

        .tasks-page .task-card.running {
          border-left: 3px solid var(--blue);
        }

        .tasks-page .task-card.completed {
          border-left: 3px solid var(--green);
        }

        .tasks-page .task-card.failed {
          border-left: 3px solid var(--red);
        }

        .tasks-page .task-card.pending {
          border-left: 3px solid var(--orange);
        }

        .tasks-page .task-card.cancelled {
          border-left: 3px solid var(--text-faint);
        }

        .tasks-page .task-card.running::after {
          content: "";
          position: absolute;
          bottom: 0;
          left: 3px;
          right: 0;
          height: 2px;
          background: linear-gradient(90deg, var(--blue), transparent);
          animation: shimmer 2s infinite;
        }

        .tasks-page .status-icon {
          width: 32px;
          height: 32px;
          border-radius: 50%;
          display: flex;
          align-items: center;
          justify-content: center;
          flex-shrink: 0;
          margin-top: 1px;
        }

        .tasks-page .status-icon.running {
          background: var(--blue-bg);
        }

        .tasks-page .status-icon.completed {
          background: var(--green-bg);
        }

        .tasks-page .status-icon.failed {
          background: var(--red-bg);
        }

        .tasks-page .status-icon.pending {
          background: var(--orange-bg);
        }

        .tasks-page .status-icon.cancelled {
          background: var(--gray-bg);
        }

        .tasks-page .spin {
          animation: spin 1.2s linear infinite;
        }

        .tasks-page .task-body {
          flex: 1;
          min-width: 0;
        }

        .tasks-page .task-top {
          display: flex;
          align-items: flex-start;
          justify-content: space-between;
          gap: 10px;
          margin-bottom: 4px;
        }

        .tasks-page .task-name {
          font-weight: 500;
          font-size: 13.5px;
          white-space: nowrap;
          overflow: hidden;
          text-overflow: ellipsis;
        }

        .tasks-page .task-meta {
          display: flex;
          align-items: center;
          gap: 6px;
          flex-shrink: 0;
        }

        .tasks-page .status-badge {
          font-size: 10.5px;
          font-weight: 600;
          letter-spacing: 0.03em;
          padding: 2px 8px;
          border-radius: 10px;
          display: flex;
          align-items: center;
          gap: 4px;
        }

        .tasks-page .status-badge.running {
          background: var(--blue-bg);
          color: var(--blue);
          border: 1px solid var(--blue-border);
        }

        .tasks-page .status-badge.completed {
          background: var(--green-bg);
          color: #16a34a;
          border: 1px solid var(--green-border);
        }

        .tasks-page .status-badge.failed {
          background: var(--red-bg);
          color: var(--red);
          border: 1px solid var(--red-border);
        }

        .tasks-page .status-badge.pending {
          background: var(--orange-bg);
          color: #b45309;
          border: 1px solid var(--orange-border);
        }

        .tasks-page .status-badge.cancelled {
          background: var(--gray-bg);
          color: var(--text-faint);
          border: 1px solid var(--border);
        }

        .tasks-page .task-detail {
          font-size: 12px;
          color: var(--text-muted);
          display: flex;
          align-items: center;
          flex-wrap: wrap;
          gap: 10px;
          margin-bottom: 6px;
        }

        .tasks-page .task-detail span {
          display: flex;
          align-items: center;
          gap: 4px;
        }

        .tasks-page .tag {
          font-size: 11px;
          background: var(--gray-bg);
          color: var(--text-muted);
          border: 1px solid var(--border);
          border-radius: 4px;
          padding: 1px 6px;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
        }

        .tasks-page .progress-wrap {
          display: flex;
          align-items: center;
          gap: 10px;
          margin-top: 8px;
        }

        .tasks-page .progress-track {
          flex: 1;
          height: 4px;
          background: var(--border-subtle);
          border-radius: 2px;
          overflow: hidden;
        }

        .tasks-page .progress-fill {
          height: 100%;
          border-radius: 2px;
          transition: width 0.4s ease;
        }

        .tasks-page .progress-fill.running {
          background: var(--blue);
        }

        .tasks-page .progress-fill.completed {
          background: var(--green);
        }

        .tasks-page .progress-fill.failed {
          background: var(--red);
        }

        .tasks-page .progress-fill.pending {
          background: var(--orange);
        }

        .tasks-page .progress-pct {
          font-size: 11px;
          color: var(--text-muted);
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          flex-shrink: 0;
          width: 32px;
          text-align: right;
        }

        .tasks-page .stage-pill {
          font-size: 10.5px;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          color: var(--blue);
          background: var(--blue-bg);
          border: 1px solid var(--blue-border);
          border-radius: 4px;
          padding: 1px 7px;
          flex-shrink: 0;
        }

        .tasks-page .history-section {
          margin-bottom: 20px;
        }

        .tasks-page .table-wrap {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          overflow: hidden;
        }

        .tasks-page table {
          width: 100%;
          border-collapse: collapse;
        }

        .tasks-page thead th {
          font-size: 11px;
          font-weight: 600;
          letter-spacing: 0.05em;
          text-transform: uppercase;
          color: var(--text-faint);
          padding: 10px 16px;
          text-align: left;
          background: var(--gray-bg);
          border-bottom: 1px solid var(--border);
          white-space: nowrap;
        }

        .tasks-page tbody tr {
          border-bottom: 1px solid var(--border-subtle);
          transition: background 0.1s;
          cursor: pointer;
        }

        .tasks-page tbody tr:last-child {
          border-bottom: none;
        }

        .tasks-page tbody tr:hover {
          background: var(--gray-bg);
        }

        .tasks-page tbody td {
          padding: 10px 16px;
          font-size: 12.5px;
          color: var(--text);
          vertical-align: middle;
        }

        .tasks-page .td-name {
          font-weight: 500;
        }

        .tasks-page .td-mono {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 11.5px;
          color: var(--text-muted);
        }

        .tasks-page .td-muted {
          color: var(--text-muted);
          font-size: 12px;
        }

        .tasks-page .stats-row {
          display: grid;
          grid-template-columns: repeat(4, 1fr);
          gap: 10px;
          margin-bottom: 20px;
        }

        .tasks-page .stat-card {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 14px 16px;
        }

        .tasks-page .stat-label {
          font-size: 11px;
          color: var(--text-faint);
          font-weight: 500;
          margin-bottom: 6px;
          text-transform: uppercase;
          letter-spacing: 0.05em;
        }

        .tasks-page .stat-value {
          font-size: 22px;
          font-weight: 600;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          line-height: 1;
        }

        .tasks-page .stat-sub {
          font-size: 11px;
          color: var(--text-muted);
          margin-top: 4px;
        }

        .tasks-page .stat-value.green {
          color: #16a34a;
        }

        .tasks-page .stat-value.red {
          color: var(--red);
        }

        .tasks-page .stat-value.blue {
          color: var(--blue);
        }

        .tasks-page .empty-state {
          background: var(--surface);
          border: 1px solid var(--border);
          border-radius: var(--radius);
          padding: 36px 24px;
          text-align: center;
        }

        .tasks-page .empty-icon {
          font-size: 28px;
          margin-bottom: 10px;
          opacity: 0.4;
        }

        .tasks-page .empty-title {
          font-size: 14px;
          font-weight: 600;
          color: var(--text-muted);
          margin-bottom: 4px;
        }

        .tasks-page .empty-sub {
          font-size: 12.5px;
          color: var(--text-faint);
        }

        .tasks-page .detail-overlay {
          position: fixed;
          inset: 0;
          background: rgba(0, 0, 0, 0.18);
          z-index: 50;
          display: none;
          align-items: flex-start;
          justify-content: flex-end;
        }

        .tasks-page .detail-overlay.open {
          display: flex;
          animation: fadeIn 0.15s ease;
        }

        .tasks-page .detail-panel {
          width: 380px;
          background: var(--surface);
          border-left: 1px solid var(--border);
          height: 100vh;
          overflow-y: auto;
          padding: 20px;
          animation: slideIn 0.18s ease;
          position: relative;
        }

        .tasks-page .detail-close {
          position: absolute;
          top: 16px;
          right: 16px;
          width: 28px;
          height: 28px;
          border-radius: var(--radius-sm);
          border: 1px solid var(--border);
          background: var(--surface);
          cursor: pointer;
          display: flex;
          align-items: center;
          justify-content: center;
          font-size: 16px;
          color: var(--text-muted);
          font-family: inherit;
        }

        .tasks-page .detail-header {
          margin-bottom: 16px;
        }

        .tasks-page .detail-name {
          font-size: 15px;
          font-weight: 600;
          margin-bottom: 6px;
        }

        .tasks-page .detail-row {
          display: flex;
          justify-content: space-between;
          align-items: center;
          padding: 8px 0;
          border-bottom: 1px solid var(--border-subtle);
          font-size: 12.5px;
        }

        .tasks-page .detail-key {
          color: var(--text-muted);
        }

        .tasks-page .detail-val {
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 11.5px;
        }

        .tasks-page .log-box {
          background: #1a1a18;
          border-radius: var(--radius-sm);
          padding: 12px;
          margin-top: 14px;
          font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
          font-size: 11px;
          color: #a8a8a0;
          line-height: 1.7;
          max-height: 240px;
          overflow-y: auto;
        }

        .tasks-page .log-line.ok {
          color: #4ade80;
        }

        .tasks-page .log-line.err {
          color: #f87171;
        }

        .tasks-page .log-line.info {
          color: #60a5fa;
        }

        .tasks-page .log-ts {
          color: #4a4a42;
          margin-right: 8px;
        }

        @keyframes pulse {
          0%,
          100% {
            opacity: 1;
          }
          50% {
            opacity: 0.4;
          }
        }

        @keyframes shimmer {
          0% {
            transform: translateX(-100%);
            opacity: 1;
          }
          100% {
            transform: translateX(100%);
            opacity: 0;
          }
        }

        @keyframes spin {
          to {
            transform: rotate(360deg);
          }
        }

        @keyframes fadeIn {
          from {
            opacity: 0;
          }
          to {
            opacity: 1;
          }
        }

        @keyframes slideIn {
          from {
            transform: translateX(30px);
            opacity: 0;
          }
          to {
            transform: translateX(0);
            opacity: 1;
          }
        }
      `}</style>
    </div>
  );
}
