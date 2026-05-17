"use client";

import Link from "next/link";
import { DM_Mono, DM_Sans } from "next/font/google";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { meRequest, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

type TaskStatus = "running" | "completed" | "failed" | "pending" | "cancelled";

type TaskLogLine = {
  ts: string;
  type: "ok" | "err" | "info";
  msg: string;
};

type ActiveTask = {
  id: string;
  name: string;
  instance: string;
  type: "RAG" | "Wiki" | "Graph";
  status: TaskStatus;
  progress: number;
  stage: string;
  started: string;
  chunks: number | null;
  size: string;
  log: TaskLogLine[];
};

type HistoryTask = {
  id: string;
  name: string;
  instance: string;
  type: "RAG" | "Wiki" | "Graph";
  status: TaskStatus;
  duration: string;
  finished: string;
  size: string;
  chunks: number | null;
  log?: TaskLogLine[];
};

const dmSans = DM_Sans({
  subsets: ["latin"],
  weight: ["300", "400", "500", "600"],
  variable: "--font-dm-sans",
});

const dmMono = DM_Mono({
  subsets: ["latin"],
  weight: ["400", "500"],
  variable: "--font-dm-mono",
});

const initialTasks: ActiveTask[] = [
  {
    id: "task_9a2f",
    name: "quarterly_report_2025.pdf",
    instance: "main-rag",
    type: "RAG",
    status: "running",
    progress: 62,
    stage: "chunking",
    started: "2 min ago",
    chunks: 142,
    size: "4.2 MB",
    log: [
      { ts: "13:22:01", type: "info", msg: "Task queued" },
      { ts: "13:22:02", type: "ok", msg: "Text extraction complete — 142 chunks" },
      { ts: "13:22:05", type: "info", msg: "Embedding batch 1/5…" },
      { ts: "13:23:10", type: "info", msg: "Embedding batch 2/5…" },
      { ts: "13:23:58", type: "info", msg: "Embedding batch 3/5…" },
    ],
  },
  {
    id: "task_3b7c",
    name: "onboarding_wiki_v3.md",
    instance: "wiki-instance",
    type: "Wiki",
    status: "running",
    progress: 88,
    stage: "writing to memory",
    started: "4 min ago",
    chunks: 38,
    size: "890 KB",
    log: [
      { ts: "13:20:01", type: "info", msg: "Task queued" },
      { ts: "13:20:03", type: "ok", msg: "Text extraction complete — 38 chunks" },
      { ts: "13:20:10", type: "ok", msg: "Embeddings done" },
      { ts: "13:23:44", type: "info", msg: "Writing to memory instance…" },
    ],
  },
  {
    id: "task_1d4e",
    name: "product_specs_draft.docx",
    instance: "main-rag",
    type: "RAG",
    status: "pending",
    progress: 0,
    stage: "queued",
    started: "just now",
    chunks: null,
    size: "1.1 MB",
    log: [{ ts: "13:24:00", type: "info", msg: "Task queued, waiting for worker…" }],
  },
];

const initialHistory: HistoryTask[] = [
  {
    id: "task_7e2a",
    name: "customer_interviews.pdf",
    instance: "main-rag",
    type: "RAG",
    status: "completed",
    duration: "1m 32s",
    finished: "13:21",
    size: "6.1 MB",
    chunks: 211,
  },
  {
    id: "task_8c1b",
    name: "api_reference_v2.md",
    instance: "docs-graph",
    type: "Graph",
    status: "completed",
    duration: "0m 48s",
    finished: "13:18",
    size: "320 KB",
    chunks: 55,
  },
  {
    id: "task_5f3d",
    name: "error_logs_batch.txt",
    instance: "main-rag",
    type: "RAG",
    status: "failed",
    duration: "0m 12s",
    finished: "13:15",
    size: "22 MB",
    chunks: null,
  },
  {
    id: "task_2a9f",
    name: "design_system_docs.pdf",
    instance: "wiki-instance",
    type: "Wiki",
    status: "completed",
    duration: "2m 04s",
    finished: "12:58",
    size: "8.3 MB",
    chunks: 390,
  },
  {
    id: "task_6d0c",
    name: "release_notes_q3.md",
    instance: "docs-graph",
    type: "Graph",
    status: "completed",
    duration: "0m 33s",
    finished: "12:44",
    size: "210 KB",
    chunks: 28,
  },
  {
    id: "task_4b8e",
    name: "hr_handbook_2025.docx",
    instance: "main-rag",
    type: "RAG",
    status: "completed",
    duration: "1m 18s",
    finished: "12:30",
    size: "3.9 MB",
    chunks: 178,
  },
  {
    id: "task_0e5c",
    name: "meeting_notes_all.txt",
    instance: "wiki-instance",
    type: "Wiki",
    status: "completed",
    duration: "0m 55s",
    finished: "11:55",
    size: "580 KB",
    chunks: 67,
  },
  {
    id: "task_3a7b",
    name: "product_roadmap_2025.pdf",
    instance: "main-rag",
    type: "RAG",
    status: "completed",
    duration: "1m 02s",
    finished: "11:32",
    size: "2.7 MB",
    chunks: 124,
  },
  {
    id: "task_9c4d",
    name: "support_kb_export.csv",
    instance: "docs-graph",
    type: "Graph",
    status: "completed",
    duration: "0m 41s",
    finished: "11:10",
    size: "1.4 MB",
    chunks: 89,
  },
  {
    id: "task_7b2e",
    name: "brand_guidelines.pdf",
    instance: "main-rag",
    type: "RAG",
    status: "completed",
    duration: "1m 45s",
    finished: "10:47",
    size: "5.8 MB",
    chunks: 203,
  },
  {
    id: "task_1f6a",
    name: "changelog_2024.md",
    instance: "docs-graph",
    type: "Graph",
    status: "completed",
    duration: "0m 29s",
    finished: "10:22",
    size: "160 KB",
    chunks: 31,
  },
];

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

export default function TasksPage() {
  const router = useRouter();
  const [user, setUser] = useState<MeUser | null>(null);
  const [loading, setLoading] = useState(true);

  const [tasks, setTasks] = useState<ActiveTask[]>(initialTasks);
  const [history, setHistory] = useState<HistoryTask[]>(initialHistory);
  const [currentTab, setCurrentTab] = useState<"all" | TaskStatus>("all");
  const [searchQ, setSearchQ] = useState("");
  const [taskCounter, setTaskCounter] = useState(10);
  const [detail, setDetail] = useState<{ source: "active" | "history"; id: string } | null>(null);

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

  useEffect(() => {
    const id = setInterval(() => {
      setTasks((prev) =>
        prev.map((task) => {
          if (task.status !== "running") return task;
          const nextProgress = Math.min(task.progress + Math.random() * 4, 99);
          const stages = ["extracting text", "chunking", "embedding", "writing to memory"];
          const stageIndex = Math.min(Math.floor(nextProgress / 25), stages.length - 1);
          return { ...task, progress: nextProgress, stage: stages[stageIndex] };
        }),
      );
    }, 3000);
    return () => clearInterval(id);
  }, []);

  const activeVisible = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return tasks.filter((t) => {
      if (currentTab !== "all" && t.status !== currentTab) return false;
      if (q && !t.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [tasks, currentTab, searchQ]);

  const historyVisible = useMemo(() => {
    const q = searchQ.trim().toLowerCase();
    return history.filter((t) => {
      if (currentTab !== "all" && t.status !== currentTab) return false;
      if (q && !t.name.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [history, currentTab, searchQ]);

  const counts = useMemo(() => {
    const all = [...tasks, ...history];
    const by = (status: TaskStatus) => all.filter((x) => x.status === status).length;
    return {
      all: all.length,
      running: by("running"),
      pending: by("pending"),
      completed: by("completed"),
      failed: by("failed"),
    };
  }, [tasks, history]);

  const stats = useMemo(() => {
    const completedToday = history.filter((item) => item.status === "completed").length;
    const failed = tasks.filter((item) => item.status === "failed").length + history.filter((item) => item.status === "failed").length;
    const running = tasks.filter((item) => item.status === "running").length;
    const durations = history.slice(0, 10).map((item) => parseDurationToSeconds(item.duration));
    const avgSeconds = durations.length ? Math.round(durations.reduce((a, b) => a + b, 0) / durations.length) : 0;
    return {
      running,
      completedToday,
      failed,
      avg: formatAvgDuration(avgSeconds),
    };
  }, [tasks, history]);

  const detailTask = useMemo(() => {
    if (!detail) return null;
    if (detail.source === "active") return tasks.find((item) => item.id === detail.id) ?? null;
    return history.find((item) => item.id === detail.id) ?? null;
  }, [detail, tasks, history]);

  function simulateNewTask() {
    const names = ["architecture_overview.pdf", "user_research_q2.docx", "support_tickets_export.csv", "glossary_v4.md"];
    const instances = ["main-rag", "wiki-instance", "docs-graph"] as const;
    const types: Array<"RAG" | "Wiki" | "Graph"> = ["RAG", "Wiki", "Graph"];
    const nextCounter = taskCounter + 1;
    setTaskCounter(nextCounter);
    const idx = nextCounter % names.length;

    const nextTask: ActiveTask = {
      id: `task_sim${nextCounter}`,
      name: names[idx],
      instance: instances[idx % instances.length],
      type: types[idx % types.length],
      status: "pending",
      progress: 0,
      stage: "queued",
      started: "just now",
      chunks: null,
      size: `${(Math.random() * 5 + 0.5).toFixed(1)} MB`,
      log: [{ ts: new Date().toTimeString().slice(0, 8), type: "info", msg: "Task queued, waiting for worker…" }],
    };
    setTasks((prev) => [nextTask, ...prev]);

    setTimeout(() => {
      setTasks((prev) =>
        prev.map((item) =>
          item.id === nextTask.id
            ? {
                ...item,
                status: "running",
                stage: "extracting text",
                progress: 15,
                started: "1 min ago",
              }
            : item,
        ),
      );
    }, 1500);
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
    <div className={`tasks-page ${dmSans.variable} ${dmMono.variable}`}>
      <aside className="sidebar">
        <div className="sidebar-logo">
          <div className="logo-icon">
            <svg viewBox="0 0 16 16">
              <path d="M8 1.5C4.41 1.5 1.5 4.41 1.5 8S4.41 14.5 8 14.5 14.5 11.59 14.5 8 11.59 1.5 8 1.5zm0 2a4.5 4.5 0 110 9 4.5 4.5 0 010-9zm0 2a2.5 2.5 0 100 5 2.5 2.5 0 000-5z" />
            </svg>
          </div>
          <span className="logo-name">Mnemonika</span>
        </div>
        <nav className="sidebar-nav">
          <div className="nav-section">
            <a className="nav-item" href="#">
              Overview
            </a>
            <a className="nav-item" href="#">
              Instances <span className="badge">5</span>
            </a>
            <a className="nav-item" href="#">
              Agents <span className="badge">1</span>
            </a>
          </div>
          <div className="nav-section">
            <div className="nav-label">Data</div>
            <a className="nav-item" href="#">
              Files <span className="badge">7</span>
            </a>
            <a className="nav-item active" href="#">
              Tasks <span className="badge">12</span>
            </a>
          </div>
          <div className="nav-section">
            <div className="nav-label">Developer</div>
            <a className="nav-item" href="#">
              API keys
            </a>
            <a className="nav-item" href="#">
              API docs
            </a>
            <a className="nav-item" href="#">
              MCP Connect
            </a>
            <a className="nav-item" href="#">
              Webhooks
            </a>
          </div>
          <div className="nav-section">
            <div className="nav-label">Account</div>
            <a className="nav-item" href="#">
              Billing
            </a>
            <a className="nav-item" href="#">
              Welcome preview <span className="badge you">you</span>
            </a>
            <a className="nav-item" href="#">
              Superadmin <span className="badge admin">ADMIN</span>
            </a>
            <a className="nav-item" href="#">
              LLM settings
            </a>
          </div>
        </nav>
      </aside>

      <div className="main">
        <div className="topbar">
          <span className="topbar-title">Task queue</span>
          <div className="topbar-right">
            <button className="btn-ghost" onClick={() => router.push("/files")} type="button">
              Open Files
            </button>
            <div className="live-pill">
              <div className="live-dot" />
              Live · every 3s
            </div>
          </div>
        </div>

        <div className="content">
          <div className="desc-bar">
            <svg width="14" height="14" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5">
              <circle cx="8" cy="8" r="6.5" />
              <path d="M8 7v4M8 5.5v.5" />
            </svg>
            Background jobs for <strong>&nbsp;file ingest&nbsp;</strong>: text extraction, chunking, embeddings, and writing into your
            memory instance. Only <strong>active</strong> jobs are listed — completed tasks drop off shortly after they finish.
          </div>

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
            <button className="btn-primary" type="button" onClick={simulateNewTask}>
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
                  <div key={task.id} className={`task-card ${task.status}`} onClick={() => setDetail({ source: "active", id: task.id })}>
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
                      <tr key={task.id} onClick={() => setDetail({ source: "history", id: task.id })}>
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
                        <td className="td-mono">{task.duration}</td>
                        <td className="td-muted">{task.finished}</td>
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

      <div className={`detail-overlay ${detailTask ? "open" : ""}`} onClick={(event) => event.target === event.currentTarget && setDetail(null)}>
        <div className="detail-panel">
          <button className="detail-close" type="button" onClick={() => setDetail(null)}>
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
                <span className="detail-key">Instance</span>
                <span className="detail-val">{detailTask.instance}</span>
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
                  <span className="detail-val">{detailTask.duration}</span>
                </div>
              ) : null}
              {"finished" in detailTask ? (
                <div className="detail-row">
                  <span className="detail-key">Finished at</span>
                  <span className="detail-val">{detailTask.finished}</span>
                </div>
              ) : null}
              {"started" in detailTask ? (
                <div className="detail-row">
                  <span className="detail-key">Started</span>
                  <span className="detail-val">{detailTask.started}</span>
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
              {detailTask.status === "failed" ? (
                <button
                  className="btn-primary"
                  type="button"
                  style={{ marginTop: 12, width: "100%", justifyContent: "center" }}
                  onClick={() => window.alert(`Retry triggered for ${detailTask.id}`)}
                >
                  ↩ Retry task
                </button>
              ) : null}
              {detailTask.status === "running" ? (
                <button
                  className="btn-ghost"
                  type="button"
                  style={{ marginTop: 12, width: "100%", justifyContent: "center", color: "var(--red)" }}
                  onClick={() => window.alert(`Cancel triggered for ${detailTask.id}`)}
                >
                  Cancel task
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
          margin: 0;
          padding: 0;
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
          --sidebar-w: 200px;
          --header-h: 48px;
          --radius: 8px;
          --radius-sm: 5px;

          font-family: var(--font-dm-sans), sans-serif;
          background: var(--bg);
          color: var(--text);
          font-size: 13.5px;
          line-height: 1.5;
          min-height: 100vh;
          display: flex;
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
          font-family: var(--font-dm-mono), monospace;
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
          font-family: var(--font-dm-mono), monospace;
          flex-shrink: 0;
          width: 32px;
          text-align: right;
        }

        .tasks-page .stage-pill {
          font-size: 10.5px;
          font-family: var(--font-dm-mono), monospace;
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
          font-family: var(--font-dm-mono), monospace;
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
          font-family: var(--font-dm-mono), monospace;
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
          font-family: var(--font-dm-mono), monospace;
          font-size: 11.5px;
        }

        .tasks-page .log-box {
          background: #1a1a18;
          border-radius: var(--radius-sm);
          padding: 12px;
          margin-top: 14px;
          font-family: var(--font-dm-mono), monospace;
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
