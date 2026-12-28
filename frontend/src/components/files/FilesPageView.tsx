"use client";

import clsx from "clsx";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type ReactNode } from "react";
import { HelpCircle } from "lucide-react";

import {
  attachStoredFileRequest,
  billingMeRequest,
  ingestInstanceFile,
  listInstances,
  listStoredFilesRequest,
  listActiveFileIngestTasksRequest,
  getFileIngestTaskRequest,
  cancelFileIngestTaskRequest,
  getMemoryWorkspace,
  getLastMemoryWorkspace,
  instanceWorkspacePath,
  isOrganizationMemoryWorkspace,
  resolvePageHelp,
  storedFileDownloadUrlRequest,
  type FileIngestTaskDTO,
  type MemoryInstanceDTO,
  type StoredFileDTO,
  type StoredFilesOverviewDTO,
  bulkDeleteStoredFilesRequest,
  deleteOrganizationStoredFileRequest,
  deleteStoredFileInWorkspaceRequest,
  storedFilesOverviewRequest,
  uploadFileToLibrary,
} from "@/lib/api";
import { PageHelpDrawer } from "@/components/dashboard/PageHelpDrawer";
import { getToken } from "@/lib/token";
import { INGEST_ACCEPT, INGEST_FORMATS_SUMMARY, ingestFileClientGate } from "@/lib/ingestFormats";

import "./files-page.css";

type TabId = "all" | "docs" | "av" | "images";

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

function pct(part: number, whole: number): string {
  if (whole <= 0) return "0";
  return Math.min(100, Math.round((part / whole) * 100)).toString();
}

function badgeClass(memoryType: string): string {
  switch (memoryType) {
    case "rag":
      return "b-rag";
    case "wiki":
      return "b-wiki";
    case "episodic":
      return "b-episodic";
    case "graph":
      return "b-graph";
    case "reflective":
      return "b-reflective";
    case "working":
      return "b-working";
    default:
      return "b-working";
  }
}

function instanceLabel(name: string, memoryType: string | null | undefined): string {
  const nm = name ?? "—";
  const mt = (memoryType ?? "").trim();
  const t = mt ? mt.charAt(0).toUpperCase() + mt.slice(1) : "Instance";
  return `${t} — ${nm}`;
}

function ingestStageLabel(task: FileIngestTaskDTO): string {
  if (task.status === "queued") return "Waiting for worker";
  switch (task.stage) {
    case "loading":
      return "Starting";
    case "downloading":
      return "Downloading from storage";
    case "extracting":
      return "Extracting text";
    case "chunking":
      return "Splitting into chunks";
    case "embedding":
      return `Creating embeddings · ${Math.round(Number(task.progress ?? 0) * 100)}%`;
    case "saving":
      return "Saving index";
    case "finalizing":
      return "Finishing up";
    case "indexing":
      return "Indexing content";
    default:
      return "Processing";
  }
}

function ingestTaskAgeLabel(task: FileIngestTaskDTO, now = Date.now()): string {
  const startedAt = task.started_at ? new Date(task.started_at) : null;
  const reference = startedAt && !Number.isNaN(startedAt.getTime()) ? startedAt : new Date(task.created_at);
  const elapsedSeconds = Math.max(0, Math.floor((now - reference.getTime()) / 1000));
  if (task.status === "queued") return `Queued for ${elapsedSeconds}s`;
  if (elapsedSeconds < 60) return `Running for ${elapsedSeconds}s`;
  const elapsedMinutes = Math.floor(elapsedSeconds / 60);
  if (elapsedMinutes < 60) return `Running for ${elapsedMinutes}m`;
  return `Running for ${Math.floor(elapsedMinutes / 60)}h ${elapsedMinutes % 60}m`;
}

function fileIcon(f: StoredFileDTO): string {
  const fmt = (f.format ?? "").toLowerCase();
  if (fmt.includes("pdf")) return "📄";
  if (["docx", "doc", "rtf", "odt"].some((x) => fmt.includes(x))) return "📘";
  if (["xlsx", "xls", "csv"].some((x) => fmt.includes(x))) return "📊";
  if (["pptx", "ppt"].some((x) => fmt.includes(x))) return "📊";
  const mime = f.mime_type ?? "";
  if (mime.startsWith("audio/")) return "🎵";
  if (mime.startsWith("video/")) return "🎬";
  if (mime.startsWith("image/")) return "🖼️";
  if (fmt === "md" || fmt.includes("markdown")) return "📝";
  return "📄";
}

function iconBoxClass(f: StoredFileDTO): string {
  const m = (f.mime_type ?? "").toLowerCase();
  const fn = (f.filename ?? "").toLowerCase();
  if (m.includes("pdf") || fn.endsWith(".pdf")) return "fi-pdf";
  if (m.startsWith("audio/")) return "fi-audio";
  if (m.startsWith("video/")) return "fi-video";
  if (m.startsWith("image/")) return "fi-img";
  if (fn.match(/\.(md|txt)$/)) return "fi-text";
  if (fn.match(/\.(xlsx?|csv)$/)) return "fi-sheet";
  if (fn.match(/\.pptx?$/)) return "fi-pptx";
  if (fn.match(/\.(docx?)$/)) return "fi-doc";
  return "fi-doc";
}

function shortenId(id: string | null | undefined): string {
  if (id == null || id === "") return "—";
  const s = id.replace(/-/g, "");
  if (s.length <= 12) return id.slice(0, 8);
  return `${s.slice(0, 4)}…${s.slice(-4)}`;
}

function objectKeyTail(key: string | null | undefined): string {
  if (key == null || key === "") return "—";
  const parts = key.split("/").filter(Boolean);
  return parts.length > 0 ? parts[parts.length - 1]! : key;
}

function formatUploaded(iso: string): string {
  try {
    const d = new Date(iso);
    return d.toLocaleString(undefined, {
      day: "numeric",
      month: "short",
      hour: "2-digit",
      minute: "2-digit",
    });
  } catch {
    return iso;
  }
}

function embedLinkCell(row: StoredFileDTO): ReactNode {
  if (row.instance_id && row.memory_type === "rag" && row.rag_source_id) {
    return (
      <Link
        href={instanceWorkspacePath(`/${encodeURIComponent(row.instance_id)}/files/${encodeURIComponent(row.rag_source_id)}`)}
        className="text-[12px] font-medium text-[#185fa5] hover:underline"
        onClick={(e) => e.stopPropagation()}
      >
        View vectors
      </Link>
    );
  }
  if (row.instance_id && row.memory_type === "wiki" && row.wiki_source_id) {
    return (
      <Link
        href={instanceWorkspacePath(`/${encodeURIComponent(row.instance_id)}`)}
        className="text-[12px] font-medium text-[#185fa5] hover:underline"
        onClick={(e) => e.stopPropagation()}
      >
        Open wiki
      </Link>
    );
  }
  if (row.status === "stored") {
    return <span className="text-[var(--text3)]">Attach</span>;
  }
  return (
    <span className="text-[var(--text3)]" title="No vector index for this memory type">
      No vectors
    </span>
  );
}

function instanceTagsCell(row: StoredFileDTO): ReactNode {
  if (!row.attachments || row.attachments.length === 0) {
    return <span className="text-[11px] text-[var(--text3)]">Not attached</span>;
  }
  return (
    <div className="instance-tags" title={`${row.attachments.length} attached instance(s)`}>
      {row.attachments.map((a) => (
        <span key={`${row.id}-${a.instance_id}`} className={clsx("badge", badgeClass(a.memory_type), "instance-tag")}>
          {instanceLabel(a.instance_name, a.memory_type)}
        </span>
      ))}
    </div>
  );
}

function statusPill(row: StoredFileDTO): ReactNode {
  if (row.status === "indexed") {
    return (
      <span className="st-pill st-indexed">
        <span className="st-dot" />
        Indexed
      </span>
    );
  }
  if (row.status === "stored") {
    return (
      <span className="st-pill st-processing">
        <span className="st-dot" />
        Stored only
      </span>
    );
  }
  return (
    <span className="st-pill st-processing">
      <span className="st-dot" />
      Attached
    </span>
  );
}

function segClassForCategory(cat: string): string {
  switch (cat) {
    case "pdf":
      return "seg-pdf";
    case "documents":
      return "seg-doc";
    case "audio":
      return "seg-audio";
    case "video":
      return "seg-video";
    case "images":
      return "seg-img";
    default:
      return "seg-other";
  }
}

const PER_PAGE = 20;
const NO_ATTACH_INSTANCE = "__none__";

type UploadRowStatus = "queued" | "uploading" | "processing" | "done" | "error" | "skipped" | "cancelled";

type UploadRow = {
  id: string;
  file: File;
  name: string;
  size: number;
  status: UploadRowStatus;
  progress: number;
  detail?: string;
  taskId?: string;
};

type UploadSession = {
  instanceId: string;
  rows: UploadRow[];
};

function newLocalId(file: File, index: number): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") {
    return crypto.randomUUID();
  }
  return `${Date.now()}-${index}-${file.name}`;
}

export function FilesPageView() {
  const token = getToken() ?? "";
  const pathname = usePathname();
  const organizationWorkspace = isOrganizationMemoryWorkspace();
  const organizationID = organizationWorkspace ? pathname?.match(/^\/organizations\/([^/]+)/)?.[1] : undefined;
  const routeWorkspace = getMemoryWorkspace(organizationID);
  const workspaceMatchesRoute = !organizationWorkspace || routeWorkspace?.id === organizationID;
  const canUploadFiles = !organizationWorkspace || (workspaceMatchesRoute && ["owner", "admin", "member"].includes(routeWorkspace?.role ?? ""));
  const canAttachFiles = !organizationWorkspace || (workspaceMatchesRoute && ["owner", "admin", "member"].includes(routeWorkspace?.role ?? ""));
  const instanceHref = (instanceId: string, suffix = "") => instanceWorkspacePath(`/${encodeURIComponent(instanceId)}${suffix}`);

  const [overview, setOverview] = useState<StoredFilesOverviewDTO | null>(null);
  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);
  const [planMaxBytes, setPlanMaxBytes] = useState<number | null>(null);
  const [canManageFiles, setCanManageFiles] = useState(!organizationWorkspace);

  const [files, setFiles] = useState<StoredFileDTO[]>([]);
  const [listMeta, setListMeta] = useState({ total: 0, page: 1, per_page: PER_PAGE });
  const [listLoading, setListLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tab, setTab] = useState<TabId>("all");
  const [search, setSearch] = useState("");
  const [searchDebounced, setSearchDebounced] = useState("");
  const [instanceFilter, setInstanceFilter] = useState("");
  const [sort, setSort] = useState("newest");
  const [page, setPage] = useState(1);

  const [dropOpen, setDropOpen] = useState(false);
  const [uploadInstanceId, setUploadInstanceId] = useState(NO_ATTACH_INSTANCE);
  const [uploadErr, setUploadErr] = useState<string | null>(null);
  const [uploadSession, setUploadSession] = useState<UploadSession | null>(null);
  const [statusNow, setStatusNow] = useState(() => Date.now());

  const uploadCancelRequested = useRef(false);
  const uploadAbortRef = useRef<AbortController | null>(null);
  const uploadCurrentRowIdRef = useRef<string | null>(null);
  const uploadCurrentTaskIdRef = useRef<string | null>(null);
  const uploadStopRowIdsRef = useRef<Set<string>>(new Set());
  const uploadStoppedRowIdsRef = useRef<Set<string>>(new Set());

  const [panelOpen, setPanelOpen] = useState(false);
  const [panelFile, setPanelFile] = useState<StoredFileDTO | null>(null);
  const [attachInstanceId, setAttachInstanceId] = useState("");
  const [attachBusy, setAttachBusy] = useState(false);
  const [attachMsg, setAttachMsg] = useState<string | null>(null);
  const [bulkAttachInstanceId, setBulkAttachInstanceId] = useState("");
  const [bulkAttachBusy, setBulkAttachBusy] = useState(false);

  /** Server-side ingest jobs (queued/processing); survives page reload. */
  const [bgIngestTasks, setBgIngestTasks] = useState<FileIngestTaskDTO[]>([]);
  const [cancelingTaskIds, setCancelingTaskIds] = useState<Record<string, boolean>>({});
  const resolvingTaskIdsRef = useRef<Set<string>>(new Set());

  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [masterChecked, setMasterChecked] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasHelpForPage, setHasHelpForPage] = useState(false);

  useEffect(() => {
    const id = setInterval(() => setStatusNow(Date.now()), 1000);
    return () => clearInterval(id);
  }, []);

  useEffect(() => {
    const t = setTimeout(() => setSearchDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    if (!token || !pathname) return;
    let canceled = false;
    resolvePageHelp(token, pathname)
      .then((d) => {
        if (!canceled) setHasHelpForPage(d.found === true);
      })
      .catch(() => {
        if (!canceled) setHasHelpForPage(false);
      });
    return () => {
      canceled = true;
    };
  }, [token, pathname]);

  useEffect(() => {
    setPage(1);
  }, [searchDebounced, instanceFilter, sort, tab]);

  useEffect(() => {
    setFiles([]);
    setOverview(null);
    setSelected({});
    setMasterChecked(false);
    setPage(1);
    setBgIngestTasks([]);
    setUploadSession(null);
    setPanelFile(null);
    setPanelOpen(false);
  }, [pathname]);

  const loadOverview = useCallback(async () => {
    if (!token) return;
    try {
      const o = await storedFilesOverviewRequest(token);
      setOverview(o);
      if (organizationWorkspace) setCanManageFiles(o.can_manage === true);
    } catch {
      setOverview(null);
    }
  }, [token, organizationWorkspace]);

  const loadBilling = useCallback(async () => {
    if (!token) return;
    try {
      const b = await billingMeRequest(token);
      const mb = b.plan?.max_storage_mb;
      if (mb != null && mb > 0) {
        setPlanMaxBytes(mb * 1024 * 1024);
      } else {
        setPlanMaxBytes(null);
      }
    } catch {
      setPlanMaxBytes(null);
    }
  }, [token]);

  const loadInstances = useCallback(async () => {
    if (!token) return;
    try {
      const list = await listInstances(token);
      setInstances(list);
      const workspace = getMemoryWorkspace(organizationID);
      if (organizationWorkspace && !workspace) {
        setCanManageFiles(false);
      } else {
        setCanManageFiles(workspace?.can_manage === true || !organizationWorkspace);
      }
      if (organizationWorkspace && workspace) {
        setPlanMaxBytes(null);
        void billingMeRequest(token)
          .then((billing) => setPlanMaxBytes((billing.plan?.max_storage_mb ?? 0) * 1024 * 1024 || null))
          .catch(() => setPlanMaxBytes(null));
      }
    } catch {
      setInstances([]);
      setCanManageFiles(!organizationWorkspace);
    }
  }, [token, organizationWorkspace, organizationID, pathname]);

  useEffect(() => {
    if (instances.length === 0) {
      setAttachInstanceId("");
      setBulkAttachInstanceId("");
      setUploadInstanceId(NO_ATTACH_INSTANCE);
      return;
    }
    setUploadInstanceId((prev) =>
      prev === NO_ATTACH_INSTANCE || instances.some((i) => i.id === prev) ? prev : NO_ATTACH_INSTANCE,
    );
    setAttachInstanceId((prev) => (prev && instances.some((i) => i.id === prev) ? prev : instances[0]!.id));
    setBulkAttachInstanceId((prev) => (prev && instances.some((i) => i.id === prev) ? prev : instances[0]!.id));
  }, [instances]);

  const categoryParam = useMemo(() => {
    switch (tab) {
      case "docs":
        return "docs";
      case "av":
        return "av";
      case "images":
        return "images";
      default:
        return "";
    }
  }, [tab]);

  const loadFiles = useCallback(async () => {
    if (!token) {
      setFiles([]);
      setListLoading(false);
      return;
    }
    setListLoading(true);
    setError(null);
    try {
      const { files: rows, meta } = await listStoredFilesRequest(token, {
        page,
        per_page: PER_PAGE,
        q: searchDebounced || undefined,
        sort,
        instance_id: instanceFilter || undefined,
        category: categoryParam || undefined,
      });
      setFiles(rows);
      setListMeta(meta);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load files");
      setFiles([]);
    } finally {
      setListLoading(false);
    }
  }, [token, page, searchDebounced, sort, instanceFilter, categoryParam, pathname]);

  useEffect(() => {
    void loadOverview();
    void loadBilling();
    void loadInstances();
  }, [loadOverview, loadBilling, loadInstances]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

  useEffect(() => {
    if (!token) {
      setBgIngestTasks([]);
      return;
    }
    let cancelled = false;
    const tick = async () => {
      try {
        const tasks = await listActiveFileIngestTasksRequest(token);
        if (!cancelled) setBgIngestTasks(tasks);
      } catch {
        // Retain the last confirmed task state during transient polling failures.
      }
    };
    void tick();
    const id = setInterval(tick, 2000);
    return () => {
      cancelled = true;
      clearInterval(id);
    };
  }, [token, pathname]);

  const selectedCount = useMemo(() => Object.values(selected).filter(Boolean).length, [selected]);

  const toggleRow = (id: string, checked: boolean) => {
    setSelected((prev) => ({ ...prev, [id]: checked }));
  };

  const idsOnPage = files.map((f) => f.id);

  const toggleAll = (checked: boolean) => {
    setMasterChecked(checked);
    if (!checked) {
      setSelected({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const id of idsOnPage) next[id] = true;
    setSelected((prev) => ({ ...prev, ...next }));
  };

  const clearSel = () => {
    setSelected({});
    setMasterChecked(false);
  };

  const openPanel = (f: StoredFileDTO) => {
    setPanelFile(f);
    setPanelOpen(true);
    setAttachMsg(null);
    if (instances.length > 0) {
      setAttachInstanceId((prev) => prev || instances[0]!.id);
    }
  };

  const closePanel = () => {
    setPanelOpen(false);
    setPanelFile(null);
  };

  const refreshAll = useCallback(async () => {
    await loadOverview();
    await loadFiles();
  }, [loadOverview, loadFiles]);

  const cancelIngestTask = useCallback(async (taskId: string) => {
    if (!token || cancelingTaskIds[taskId]) return;
    setCancelingTaskIds((prev) => ({ ...prev, [taskId]: true }));
    setError(null);
    try {
      const task = await cancelFileIngestTaskRequest(token, taskId);
      setBgIngestTasks((prev) => prev.filter((item) => item.id !== taskId));
      setUploadSession((prev) =>
        prev
          ? {
              ...prev,
              rows: prev.rows.map((row) => {
                if (row.taskId !== taskId) return row;
                if (task.status === "completed") return { ...row, status: "done" as const, progress: 100, detail: undefined };
                if (task.status === "failed") return { ...row, status: "error" as const, detail: task.error_message?.trim() || "Ingest failed" };
                return { ...row, status: "cancelled" as const, detail: "Processing stopped" };
              }),
            }
          : prev,
      );
      if (task.status !== "cancelled" && task.status !== "completed" && task.status !== "failed") {
        setError("The file finished processing before the stop request could be applied.");
      }
      void refreshAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not stop file processing");
    } finally {
      setCancelingTaskIds((prev) => {
        const next = { ...prev };
        delete next[taskId];
        return next;
      });
    }
  }, [token, cancelingTaskIds, refreshAll]);

  const stopUploadRow = useCallback(async (rowId: string, taskId?: string) => {
    uploadStopRowIdsRef.current.add(rowId);
    if (uploadCurrentRowIdRef.current === rowId && !uploadCurrentTaskIdRef.current) {
      uploadAbortRef.current?.abort();
    }
    if (taskId) {
      await cancelIngestTask(taskId);
      return;
    }
    uploadStoppedRowIdsRef.current.add(rowId);
    setUploadSession((prev) =>
      prev
        ? {
            ...prev,
            rows: prev.rows.map((row) =>
              row.id === rowId && row.status !== "done" && row.status !== "error"
                ? { ...row, status: "cancelled" as const, detail: "Cancelled by user" }
                : row,
            ),
          }
        : prev,
    );
  }, [cancelIngestTask]);

  useEffect(() => {
    if (!uploadSession || !token) return;
    for (const r of uploadSession.rows) {
      if (r.status !== "processing" || !r.taskId) continue;
      if (bgIngestTasks.some((t) => t.id === r.taskId)) continue;
      const tid = r.taskId;
      if (resolvingTaskIdsRef.current.has(tid)) continue;
      resolvingTaskIdsRef.current.add(tid);
      void getFileIngestTaskRequest(token, tid)
        .then((t) => {
          resolvingTaskIdsRef.current.delete(tid);
          if (t.status === "completed") {
            setUploadSession((prev) =>
              prev
                ? {
                    ...prev,
                    rows: prev.rows.map((row) =>
                      row.taskId === tid ? { ...row, status: "done" as const, progress: 100, detail: undefined } : row,
                    ),
                  }
                : prev,
            );
            void refreshAll();
          } else if (t.status === "failed" || t.status === "cancelled") {
            setUploadSession((prev) =>
              prev
                ? {
                    ...prev,
                    rows: prev.rows.map((row) =>
                      row.taskId === tid
                        ? {
                            ...row,
                            status: t.status === "cancelled" ? "cancelled" as const : "error" as const,
                            detail: t.status === "cancelled" ? "Processing stopped" : t.error_message?.trim() || "Ingest failed",
                          }
                        : row,
                    ),
                  }
                : prev,
            );
          }
        })
        .catch(() => {
          resolvingTaskIdsRef.current.delete(tid);
        });
    }
  }, [uploadSession, bgIngestTasks, token, refreshAll]);

  const onBulkDelete = async () => {
    if (!token || selectedCount === 0) return;
    const ids = Object.entries(selected)
      .filter(([, v]) => v)
      .map(([k]) => k);
    try {
      if (organizationWorkspace) {
        for (const id of ids) await deleteOrganizationStoredFileRequest(token, id);
      } else {
        await bulkDeleteStoredFilesRequest(token, ids);
      }
      clearSel();
      await refreshAll();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Delete failed");
    }
  };

  const onDownloadSelected = async () => {
    if (!token || selectedCount === 0) return;
    const ids = Object.entries(selected)
      .filter(([, v]) => v)
      .map(([k]) => k);
    for (const id of ids) {
      try {
        const url = await storedFileDownloadUrlRequest(token, id);
        window.open(url, "_blank", "noopener,noreferrer");
      } catch {
        setError("Download requires object storage or failed for some files.");
        break;
      }
    }
  };

  const onAttachSelected = async () => {
    if (!token || selectedCount === 0 || !bulkAttachInstanceId || bulkAttachBusy) return;
    const ids = Object.entries(selected)
      .filter(([, v]) => v)
      .map(([k]) => k);
    if (ids.length === 0) return;
    setBulkAttachBusy(true);
    setError(null);
    let failed = 0;
    for (const id of ids) {
      try {
        await attachStoredFileRequest(token, id, { instance_id: bulkAttachInstanceId });
      } catch {
        failed += 1;
      }
    }
    if (failed > 0) {
      setError(`Attached ${ids.length - failed}/${ids.length} files. ${failed} failed. Check embedding provider settings and model access.`);
    }
    clearSel();
    await refreshAll();
    setBulkAttachBusy(false);
  };

  const uploadPipelineActive = useMemo(
    () =>
      uploadSession?.rows.some(
        (r) => r.status === "queued" || r.status === "uploading" || r.status === "processing",
      ) ?? false,
    [uploadSession],
  );
  const uploadTransferActive = useMemo(
    () => uploadSession?.rows.some((r) => r.status === "queued" || r.status === "uploading") ?? false,
    [uploadSession],
  );

  const uploadAggregate = useMemo(() => {
    if (!uploadSession) return null;
    let loaded = 0;
    let total = 0;
    for (const r of uploadSession.rows) {
      total += r.size;
      const uploadedPct = r.status === "done" ? 100 : Math.min(100, Math.max(0, r.progress));
      loaded += r.size * (uploadedPct / 100);
    }
    const pct = total > 0 ? Math.min(100, Math.round((loaded / total) * 100)) : 0;
    const resolved = uploadSession.rows.filter((r) =>
      ["done", "error", "skipped", "cancelled"].includes(r.status),
    ).length;
    const succeeded = uploadSession.rows.filter((r) => r.status === "done").length;
    const failed = uploadSession.rows.filter((r) => r.status === "error").length;
    const skipped = uploadSession.rows.filter((r) => r.status === "skipped" || r.status === "cancelled").length;
    return { loaded, total, pct, resolved, succeeded, failed, skipped, totalCount: uploadSession.rows.length };
  }, [uploadSession]);

  const cancelUploadBatch = useCallback(() => {
    uploadCancelRequested.current = true;
    uploadAbortRef.current?.abort();
    const taskIds = uploadSession?.rows
      .filter((row) => row.status === "processing" && row.taskId)
      .map((row) => row.taskId!) ?? [];
    for (const taskId of taskIds) void cancelIngestTask(taskId);
  }, [uploadSession, cancelIngestTask]);

  const dismissUploadPanel = useCallback(() => {
    setUploadSession(null);
  }, []);

  const runUploadQueue = useCallback(
    async (files: File[]) => {
      if (!token || !files.length) {
        setUploadErr("Choose files to upload.");
        return;
      }
      const rows: UploadRow[] = files.map((file, i) => {
        const id = newLocalId(file, i);
        const gate = ingestFileClientGate(file.name);
        if (!gate.ok) {
          return {
            id,
            file,
            name: file.name,
            size: file.size,
            status: "skipped" as const,
            progress: 0,
            detail: gate.reason,
          };
        }
        return {
          id,
          file,
          name: file.name,
          size: file.size,
          status: "queued" as const,
          progress: 0,
        };
      });

      uploadCancelRequested.current = false;
      uploadStopRowIdsRef.current.clear();
      uploadStoppedRowIdsRef.current.clear();
      uploadAbortRef.current = null;
      setUploadSession({ instanceId: uploadInstanceId, rows });
      setDropOpen(false);
      setUploadErr(null);

      const instanceId = uploadInstanceId;

      for (const row of rows) {
        if (row.status === "skipped") {
          continue;
        }
        if (uploadStopRowIdsRef.current.has(row.id)) continue;
        if (uploadCancelRequested.current) {
          setUploadSession((prev) =>
            prev
              ? {
                  ...prev,
                  rows: prev.rows.map((r) =>
                    r.status === "queued"
                      ? { ...r, status: "skipped" as const, detail: "Cancelled" }
                      : r,
                  ),
                }
              : null,
          );
          break;
        }

        const ac = new AbortController();
        uploadCurrentRowIdRef.current = row.id;
        uploadCurrentTaskIdRef.current = null;
        uploadAbortRef.current = ac;

        setUploadSession((prev) =>
          prev
            ? {
                ...prev,
                rows: prev.rows.map((r) =>
                  r.id === row.id ? { ...r, status: "uploading" as const, progress: 0 } : r,
                ),
              }
            : null,
        );

        try {
          if (instanceId === NO_ATTACH_INSTANCE) {
            await uploadFileToLibrary(token, row.file, {
              signal: ac.signal,
              onUploadProgress: (loaded, tot) => {
                const p = tot > 0 ? Math.min(100, Math.round((loaded / tot) * 100)) : 0;
                setUploadSession((prev) =>
                  prev
                    ? {
                        ...prev,
                        rows: prev.rows.map((r) => (r.id === row.id ? { ...r, progress: p } : r)),
                      }
                    : null,
                );
              },
            });
            setUploadSession((prev) =>
              prev
                ? {
                    ...prev,
                    rows: prev.rows.map((r) =>
                      r.id === row.id ? { ...r, status: "done" as const, progress: 100 } : r,
                    ),
                  }
                : null,
            );
          } else {
            const out = await ingestInstanceFile(token, instanceId, row.file, {
              signal: ac.signal,
              detach: true,
              onUploadProgress: (loaded, tot) => {
                const p = tot > 0 ? Math.min(100, Math.round((loaded / tot) * 100)) : 0;
                setUploadSession((prev) =>
                  prev
                    ? {
                        ...prev,
                        rows: prev.rows.map((r) => (r.id === row.id ? { ...r, progress: p } : r)),
                      }
                    : null,
                );
              },
            });
            if ("async" in out && out.async) {
              uploadCurrentTaskIdRef.current = out.task_id;
              setUploadSession((prev) =>
                prev
                  ? {
                      ...prev,
                      rows: prev.rows.map((r) =>
                        r.id === row.id
                          ? { ...r, status: "processing" as const, progress: 100, taskId: out.task_id }
                          : r,
                      ),
                    }
                  : null,
              );
            }
          }
        } catch (e) {
          const isAbort =
            (e instanceof DOMException && e.name === "AbortError") ||
            (e instanceof Error && e.name === "AbortError");
          if (isAbort) {
            const stoppedOnly = uploadStopRowIdsRef.current.has(row.id) && !uploadCancelRequested.current;
            setUploadSession((prev) =>
              prev
                ? {
                    ...prev,
                    rows: prev.rows.map((r) => {
                      if (uploadStoppedRowIdsRef.current.has(r.id)) {
                        return { ...r, status: "cancelled" as const, detail: "Cancelled by user" };
                      }
                      if (!stoppedOnly && (r.status === "queued" || r.status === "uploading")) {
                        return { ...r, status: "skipped" as const, detail: "Cancelled" };
                      }
                      return r;
                    }),
                  }
                : null,
            );
            if (!stoppedOnly) break;
            continue;
          }
          const msg = e instanceof Error ? e.message : "Upload failed";
          setUploadSession((prev) =>
            prev
              ? {
                  ...prev,
                  rows: prev.rows.map((r) =>
                    r.id === row.id ? { ...r, status: "error" as const, detail: msg } : r,
                  ),
                }
              : null,
          );
        }
      }

      uploadAbortRef.current = null;
      uploadCurrentRowIdRef.current = null;
      uploadCurrentTaskIdRef.current = null;
      await refreshAll();
    },
    [token, uploadInstanceId, refreshAll, pathname],
  );

  const onUploadInputChange = useCallback(
    (e: ChangeEvent<HTMLInputElement>) => {
      const picked = e.target.files ? Array.from(e.target.files) : [];
      e.target.value = "";
      if (picked.length) void runUploadQueue(picked);
    },
    [runUploadQueue],
  );

  const totalBytes = overview?.total_bytes ?? 0;
  const originalBytes = overview?.original_bytes ?? totalBytes;
  const derivedBytes = overview?.derived_bytes ?? 0;
  const typeTotal = useMemo(
    () => (overview?.by_type ?? []).reduce((s, x) => s + x.bytes, 0),
    [overview],
  );
  const maxInst = useMemo(
    () => (overview?.by_instance ?? []).reduce((m, x) => Math.max(m, x.bytes), 0),
    [overview],
  );

  const storageCapPct = planMaxBytes && planMaxBytes > 0 ? pct(totalBytes, planMaxBytes) : null;

  const listTotal = Number.isFinite(Number(listMeta.total)) ? Number(listMeta.total) : 0;
  const totalPages = Math.max(1, Math.ceil(listTotal / PER_PAGE));

  return (
    <div className="mnq-files-page font-sans">
      <div className="mnq-files-main">
        <div className="topbar">
          <div className="breadcrumb">
            <span>{organizationWorkspace ? "Organization workspace" : "Dashboard"}</span>
            <span>›</span>
            <span className="bc-cur">Files</span>
          </div>
          <div className="topbar-right">
            <button type="button" className="btn-xs inline-flex items-center gap-1.5" onClick={() => setHelpOpen(true)}>
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              <span>What is this?</span>
              {hasHelpForPage ? <span className="h-2 w-2 rounded-full bg-[#639922]" aria-hidden /> : null}
            </button>
            {canUploadFiles ? <button type="button" className="btn-xs" onClick={() => setDropOpen((v) => !v)}>
              Upload files
            </button> : null}
            {canUploadFiles ? <button type="button" className="btn-xs dark" onClick={() => setDropOpen(true)}>
              Ingest to instance
            </button> : null}
          </div>
        </div>

        {uploadSession && uploadAggregate ? (
          <div className="upload-queue-panel">
            <div className="upload-queue-head">
              <div className="upload-queue-head-text">
                <div className="upload-queue-title">
                  {uploadTransferActive ? "Uploading files" : uploadPipelineActive ? "Processing files" : "Upload finished"} — {uploadAggregate.resolved} /{" "}
                  {uploadAggregate.totalCount} finished
                </div>
                <div className="upload-queue-bytes">
                  {formatBytes(uploadAggregate.loaded)} of {formatBytes(uploadAggregate.total)}
                </div>
              </div>
              {uploadPipelineActive ? (
                <button type="button" className="btn-xs upload-queue-cancel" onClick={cancelUploadBatch}>
                  Cancel
                </button>
              ) : (
                <button type="button" className="btn-xs" onClick={dismissUploadPanel}>
                  Dismiss
                </button>
              )}
            </div>
            <div className="upload-queue-bar-track">
              <div className="upload-queue-bar-fill" style={{ width: `${uploadAggregate.pct}%` }} />
            </div>
              <div className="upload-queue-pct">Upload bytes: {uploadAggregate.pct}%</div>
            {!uploadPipelineActive ? (
              <div className="upload-queue-summary">
                {uploadAggregate.succeeded > 0 ? <span>{uploadAggregate.succeeded} succeeded</span> : null}
                {uploadAggregate.failed > 0 ? <span className="upload-queue-summary-err">{uploadAggregate.failed} failed</span> : null}
                {uploadAggregate.skipped > 0 ? <span className="upload-queue-summary-skip">{uploadAggregate.skipped} skipped</span> : null}
              </div>
            ) : null}
            <ul className="upload-queue-list" aria-label="Upload queue">
              {uploadSession.rows.map((r) => (
                <li key={r.id} className={clsx("upload-queue-row", `uq-${r.status}`)}>
                  <span className="upload-queue-status" aria-hidden>
                    {r.status === "done" ? "✓" : null}
                    {r.status === "uploading" ? "◐" : null}
                    {r.status === "processing" ? "◑" : null}
                    {r.status === "queued" ? "○" : null}
                    {r.status === "error" ? "!" : null}
                    {r.status === "skipped" || r.status === "cancelled" ? "—" : null}
                  </span>
                  <div className="upload-queue-row-main">
                    <span className="upload-queue-name" title={r.name}>
                      {r.name}
                    </span>
                    {r.detail && (r.status === "error" || r.status === "skipped" || r.status === "cancelled") ? (
                      <span className="upload-queue-detail">{r.detail}</span>
                    ) : null}
                  </div>
                  <span className="upload-queue-meta">
                    {r.status === "uploading" ? `Uploading · ${r.progress}%` : null}
                    {r.status === "processing"
                      ? (() => {
                          const t = r.taskId ? bgIngestTasks.find((x) => x.id === r.taskId) : undefined;
                          return t ? `${ingestStageLabel(t)} · ${ingestTaskAgeLabel(t, statusNow)}` : "Waiting for status";
                        })()
                      : null}
                    {r.status === "queued" ? "Waiting to upload" : null}
                    {r.status !== "uploading" && r.status !== "processing" ? formatBytes(r.size) : null}
                  </span>
                  {r.status === "processing" && r.taskId ? (
                    <button
                      type="button"
                      className="btn-xs danger upload-queue-stop"
                      disabled={!!cancelingTaskIds[r.taskId]}
                      onClick={() => void cancelIngestTask(r.taskId!)}
                      aria-label={`Stop processing ${r.name}`}
                    >
                      {cancelingTaskIds[r.taskId] ? "Stopping…" : "Stop"}
                    </button>
                  ) : null}
                  {(r.status === "queued" || r.status === "uploading") ? (
                    <button
                      type="button"
                      className="btn-xs danger upload-queue-stop"
                      onClick={() => void stopUploadRow(r.id, r.taskId)}
                      aria-label={`Cancel upload of ${r.name}`}
                    >
                      {cancelingTaskIds[r.taskId ?? r.id] ? "Stopping…" : "Stop"}
                    </button>
                  ) : null}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <div className="stat-strip">
          <div className="stat-cell">
            <div className="sv">{overview?.total_files ?? "—"}</div>
            <div className="sk">Total files</div>
            <div className="ss">
                  {overview != null
                ? `across ${overview.instance_count} attached instance${overview.instance_count === 1 ? "" : "s"}`
                : "—"}
            </div>
          </div>
          <div className="stat-cell">
            <div className="sv sv-warn">{formatBytes(totalBytes)}</div>
            <div className="sk">Storage used</div>
            <div className="ss">
              {planMaxBytes != null
                ? `of ${formatBytes(planMaxBytes)} · ${storageCapPct}%`
                : "originals and indexes tracked in your plan storage pool"}
            </div>
            <div className="ss">Originals {formatBytes(originalBytes)} · Indexes {formatBytes(derivedBytes)}</div>
          </div>
          <div className="stat-cell">
            <div className="sv">{overview?.object_storage_enabled ? "Yes" : "No"}</div>
            <div className="sk">Direct upload</div>
            <div className="ss">
              {overview?.object_storage_enabled
                ? "Browser → object storage → ingest"
                : "Multipart ingest only"}
            </div>
          </div>
          <div className="stat-cell">
            <div className="sv">{instances.length}</div>
            <div className="sk">Instances</div>
            <div className="ss">available for ingest</div>
          </div>
        </div>

        <div className="tab-bar" role="tablist">
          {(
            [
              ["all", "All files"],
              ["docs", "Docs & PDF"],
              ["av", "Audio / Video"],
              ["images", "Images"],
            ] as const
          ).map(([id, label]) => (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={tab === id}
              className={clsx("tab", tab === id && "active")}
              onClick={() => setTab(id)}
            >
              {label}
              {id === "all" && overview != null ? <span className="tb">{overview.total_files}</span> : null}
            </button>
          ))}
        </div>

        <div className="content">
          {error ? (
            <div
              className="mb-3 rounded-lg border border-[#f09595] bg-[#fcebeb] px-3 py-2 text-[12px] text-[#a32d2d]"
              role="alert"
            >
              {error}
            </div>
          ) : null}

          {dropOpen ? (
            <div className="drop-zone">
              <div className="drop-zone-hero">📂</div>
              <div className="drop-zone-title">Upload and ingest into a memory instance</div>
              <p className="drop-zone-sub">
                Max {formatBytes(32 * 1024 * 1024)} per file (server limit). {INGEST_FORMATS_SUMMARY}
              </p>
              <div className="drop-zone-instance">
                <label className="drop-zone-label" htmlFor="files-upload-inst">
                  Target instance
                </label>
                <select
                  id="files-upload-inst"
                  className="filter drop-zone-select"
                  value={uploadInstanceId}
                  onChange={(e) => setUploadInstanceId(e.target.value)}
                >
                  <option value={NO_ATTACH_INSTANCE}>Do not attach to instance (disk only)</option>
                  {instances.length === 0 ? <option value="">No instances</option> : null}
                  {instances.map((i) => (
                    <option key={i.id} value={i.id}>
                      {instanceLabel(i.name, i.memory_type)}
                    </option>
                  ))}
                </select>
              </div>
              <div className="drop-zone-file">
                <input
                  type="file"
                  multiple
                  accept={INGEST_ACCEPT}
                  className="drop-zone-file-input"
                  disabled={uploadPipelineActive}
                  onChange={onUploadInputChange}
                />
              </div>
              {uploadErr ? <div className="drop-zone-msg drop-zone-msg-err">{uploadErr}</div> : null}
              <button type="button" className="btn-xs drop-zone-close" onClick={() => setDropOpen(false)}>
                Close
              </button>
            </div>
          ) : null}

          {overview && overview.total_files > 0 ? (
            <div className="storage-card">
              <div className="storage-section">
                <div className="storage-label">Storage by type</div>
                <div className="seg-bar">
                  {(overview.by_type ?? []).map((t) => (
                    <div
                      key={t.category}
                      className={clsx("seg-piece", segClassForCategory(t.category))}
                      style={{ width: typeTotal > 0 ? `${pct(t.bytes, typeTotal)}%` : "0%" }}
                      title={`${t.category}: ${formatBytes(t.bytes)}`}
                    />
                  ))}
                </div>
                <div className="storage-legend">
                  {(overview.by_type ?? []).map((t) => (
                    <div key={t.category} className="leg-item">
                      <div
                        className="leg-dot"
                        style={{
                          background:
                            t.category === "pdf"
                              ? "#fb923c"
                              : t.category === "documents"
                                ? "#60a5fa"
                                : t.category === "audio"
                                  ? "#facc15"
                                  : t.category === "video"
                                    ? "#f87171"
                                    : t.category === "images"
                                      ? "#e879f9"
                                      : "#d1d5db",
                        }}
                      />
                      {t.category} · {formatBytes(t.bytes)}
                    </div>
                  ))}
                </div>
              </div>
              <div className="storage-vsep" />
              <div className="storage-section">
                <div className="storage-label">By instance</div>
                {(overview.by_instance ?? []).map((row) => (
                  <div key={row.instance_id} className="inst-row">
                    <span className="inst-name" title={row.instance_name}>
                      {instanceLabel(row.instance_name, row.memory_type)}
                    </span>
                    <div className="inst-track">
                      <div
                        className="inst-fill"
                        style={{ width: maxInst > 0 ? `${pct(row.bytes, maxInst)}%` : "0%" }}
                      />
                    </div>
                    <span className="inst-size">{formatBytes(row.bytes)}</span>
                  </div>
                ))}
              </div>
            </div>
          ) : null}

          <div className="toolbar">
            <input
              className="search"
              type="search"
              placeholder="Search by name, object key…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select
              className="filter"
              value={instanceFilter}
              onChange={(e) => setInstanceFilter(e.target.value)}
            >
              <option value="">All instances</option>
              {instances.map((i) => (
                <option key={i.id} value={i.id}>
                  {instanceLabel(i.name, i.memory_type)}
                </option>
              ))}
            </select>
            <select className="filter" value="" disabled>
              <option value="">Status: indexed</option>
            </select>
            <select className="filter" value="" disabled>
              <option value="">Converter: all</option>
            </select>
            <div className="toolbar-sep" />
            <select className="filter" value={sort} onChange={(e) => setSort(e.target.value)}>
              <option value="newest">Newest first</option>
              <option value="oldest">Oldest first</option>
              <option value="largest">Largest first</option>
              <option value="name">Name A–Z</option>
            </select>
          </div>

          <div className={clsx("bulk-bar", selectedCount > 0 && "visible")}>
            <span className="bulk-count">{selectedCount}</span>
            &nbsp;files selected
            <button type="button" className="btn-xs" style={{ marginLeft: 8 }} onClick={() => void onDownloadSelected()}>
              Download
            </button>
            <select
              className="filter"
              value={bulkAttachInstanceId}
              onChange={(e) => setBulkAttachInstanceId(e.target.value)}
              disabled={bulkAttachBusy || instances.length === 0}
              style={{ marginLeft: 8, minWidth: 220 }}
            >
              {instances.length === 0 ? <option value="">No instances</option> : null}
              {instances.map((i) => (
                <option key={i.id} value={i.id}>
                  {instanceLabel(i.name, i.memory_type)}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="btn-xs dark"
              disabled={bulkAttachBusy || !bulkAttachInstanceId || instances.length === 0}
              onClick={() => void onAttachSelected()}
              style={{ marginLeft: 8 }}
            >
              {bulkAttachBusy ? "Attaching..." : "Attach selected"}
            </button>
              {canManageFiles ? <button type="button" className="btn-xs danger" onClick={() => void onBulkDelete()}>
              Delete
            </button> : null}
            <div style={{ flex: 1 }} />
            <button type="button" className="btn-xs" onClick={clearSel}>
              Clear
            </button>
          </div>

          <div className="tbl">
            {listLoading && files.length === 0 && bgIngestTasks.length === 0 ? (
              <div className="files-tbl-loading">Loading…</div>
            ) : files.length === 0 && bgIngestTasks.length === 0 ? (
              <div className="files-empty">
                <div className="files-empty-inner">
                  <div className="files-empty-ico" aria-hidden>
                    📁
                  </div>
                  <div className="files-empty-title">
                    {searchDebounced || instanceFilter || tab !== "all"
                      ? "No files match your filters"
                      : "No stored files yet"}
                  </div>
                  <p className="files-empty-desc">
                    {searchDebounced || instanceFilter || tab !== "all"
                      ? "Try clearing search, switching tabs, or choosing \"All instances\"."
                      : "Upload and ingest from this page, or use an instance playground. Files listed here are originals tracked in object storage after ingest."}
                  </p>
                  <div className="files-empty-actions">
                    {canUploadFiles ? <button type="button" className="btn-xs dark" onClick={() => setDropOpen(true)}>
                      Upload files
                    </button> : null}
                    {instances.length > 0 ? (
                      <Link href={instanceHref(instances[0]!.id)} className="btn-xs">
                        Open an instance
                      </Link>
                    ) : (
                      <Link href={organizationWorkspace ? instanceWorkspacePath("/new") : "/instances/new"} className="btn-xs">
                        Create instance
                      </Link>
                    )}
                  </div>
                </div>
              </div>
            ) : (
              <>
                <div className="tbl-head">
                  <div className="th">
                    <input
                      type="checkbox"
                      style={{ width: 13, height: 13, cursor: "pointer" }}
                      checked={masterChecked}
                      onChange={(e) => toggleAll(e.target.checked)}
                    />
                  </div>
                  <div className="th">File</div>
                  <div className="th">Instance</div>
                  <div className="th">Format</div>
                  <div className="th r">Size</div>
                  <div className="th">Status</div>
                  <div className="th">Converter</div>
                  <div className="th r">Tokens</div>
                  <div className="th">Embeddings</div>
                  <div className="th">Uploaded</div>
                </div>
                {bgIngestTasks.map((t) => {
                  const mt = (t.mime_type ?? "").includes("/")
                    ? (t.mime_type.split("/")[1] ?? "").slice(0, 8)
                    : "file";
                  return (
                    <div key={`ingest-${t.id}`} className="tbl-row tbl-row-bg-task" role="status" aria-live="polite">
                      <div className="td" />
                      <div className="td">
                        <div className="file-cell">
                          <div className="file-ico fi-doc" aria-hidden>
                            ⏳
                          </div>
                          <div className="file-info">
                            <div className="file-name">{t.filename}</div>
                            <div className="file-src">
                              {shortenId(t.id)} · {objectKeyTail(t.object_key)}
                            </div>
                          </div>
                        </div>
                      </div>
                      <div className="td">
                        <span className={clsx("badge", badgeClass(t.memory_type))}>
                          {instanceLabel(t.instance_name, t.memory_type)}
                        </span>
                      </div>
                      <div className="td">
                        <span className="fmt-tag">{mt || "—"}</span>
                      </div>
                      <div className="td r mono">{formatBytes(t.byte_size)}</div>
                      <div className="td">
                        <div className="ingest-task-status">
                          <span className="st-pill st-processing">
                            <span className="st-dot" />
                            {ingestStageLabel(t)} · {ingestTaskAgeLabel(t, statusNow)}
                          </span>
                          {t.stage === "embedding" ? (
                            <div className="ingest-progress-track" aria-label={`${Math.round(Number(t.progress ?? 0) * 100)}% embeddings created`}>
                              <div
                                className="ingest-progress-fill"
                                style={{ width: `${Math.min(100, Math.max(0, Math.round(Number(t.progress ?? 0) * 100)))}%` }}
                              />
                            </div>
                          ) : null}
                        </div>
                      </div>
                      <div className="td">
                        <span className="conv-cell">—</span>
                      </div>
                      <div className="td r">
                        <span className="mono" style={{ color: "var(--text3)" }}>
                          —
                        </span>
                      </div>
                      <div className="td">
                        <span style={{ color: "var(--text3)" }}>—</span>
                      </div>
                      <div className="td mono ingest-task-actions">
                        <span>{formatUploaded(t.created_at)}</span>
                        <button
                          type="button"
                          className="btn-xs danger"
                          disabled={!!cancelingTaskIds[t.id]}
                          onClick={() => void cancelIngestTask(t.id)}
                          aria-label={`Stop processing ${t.filename}`}
                        >
                          {cancelingTaskIds[t.id] ? "Stopping…" : "Stop"}
                        </button>
                      </div>
                    </div>
                  );
                })}
                {files.map((row) => (
                  <div
                    key={row.id}
                    className={clsx("tbl-row", selected[row.id] && "selected")}
                    onClick={() => openPanel(row)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => e.key === "Enter" && openPanel(row)}
                  >
                    <div className="td">
                      <input
                        type="checkbox"
                        style={{ width: 13, height: 13, cursor: "pointer" }}
                        checked={!!selected[row.id]}
                        onChange={(e) => {
                          e.stopPropagation();
                          toggleRow(row.id, e.target.checked);
                        }}
                        onClick={(e) => e.stopPropagation()}
                      />
                    </div>
                    <div className="td">
                      <div className="file-cell">
                        <div className={clsx("file-ico", iconBoxClass(row))}>{fileIcon(row)}</div>
                        <div className="file-info">
                          <div className="file-name">{row.filename}</div>
                          <div className="file-src">
                            {shortenId(row.primary_source_id)} · {objectKeyTail(row.object_key)}
                          </div>
                        </div>
                      </div>
                    </div>
                    <div className="td instance-col">{instanceTagsCell(row)}</div>
                    <div className="td">
                      <span className="fmt-tag">{row.format}</span>
                    </div>
                    <div className="td r mono">{formatBytes(row.byte_size)}</div>
                    <div className="td">
                      {statusPill(row)}
                    </div>
                    <div className="td">
                      <span className="conv-cell">{row.converter}</span>
                    </div>
                    <div className="td r">
                      {row.tokens_rag_total != null ? (
                        <span className="mono">{row.tokens_rag_total.toLocaleString()}</span>
                      ) : row.status === "stored" ? (
                        <span className="mono" style={{ color: "var(--text3)" }}>
                          Pending
                        </span>
                      ) : (
                        <span className="mono" style={{ color: "var(--text3)" }}>
                          N/A
                        </span>
                      )}
                    </div>
                    <div className="td">{embedLinkCell(row)}</div>
                    <div className="td mono">{formatUploaded(row.created_at)}</div>
                  </div>
                ))}
              </>
            )}
          </div>

          {!listLoading && files.length > 0 ? (
            <div className="pagination">
              <span>
                Showing {Math.min((page - 1) * PER_PAGE + 1, listTotal)}–
                {Math.min(page * PER_PAGE, listTotal)} of {listTotal} files
              </span>
              <div className="pg-btns">
                <button
                  type="button"
                  className="pg-btn"
                  disabled={page <= 1}
                  onClick={() => setPage((p) => Math.max(1, p - 1))}
                >
                  ‹
                </button>
                <span className="flex h-7 min-w-[72px] items-center justify-center px-1 text-[11px] text-[var(--text2)]">
                  {page} / {totalPages}
                </span>
                <button
                  type="button"
                  className="pg-btn"
                  disabled={page >= totalPages}
                  onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                >
                  ›
                </button>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      <div className={clsx("overlay", panelOpen && "open")} role="presentation" onClick={closePanel} />

      <div className={clsx("slide-panel", panelOpen && "open")}>
        {panelFile ? (
          <>
            <div className="sp-head">
              <div
                className={clsx("file-ico", iconBoxClass(panelFile))}
                style={{ width: 30, height: 30, borderRadius: 6, fontSize: 16, flexShrink: 0 }}
              >
                {fileIcon(panelFile)}
              </div>
              <div style={{ minWidth: 0 }}>
                <div
                  style={{
                    fontSize: 13,
                    fontWeight: 500,
                    overflow: "hidden",
                    textOverflow: "ellipsis",
                    whiteSpace: "nowrap",
                  }}
                >
                  {panelFile.filename}
                </div>
                <div
                  style={{
                    fontSize: 10,
                    fontFamily: "var(--mono)",
                    color: "var(--text3)",
                    marginTop: 1,
                  }}
                >
                  {panelFile.primary_source_id} ·{" "}
                  {panelFile.instance_id
                    ? instanceLabel(panelFile.instance_name, panelFile.memory_type)
                    : "Not attached to any instance"}
                </div>
              </div>
              <button type="button" className="sp-close" onClick={closePanel}>
                ✕ Close
              </button>
            </div>

            <div className="sp-body">
              <div className="sp-section">
                <div className="sp-section-title">Metadata</div>
                <div className="meta-grid">
                  <div className="meta-item">
                    <div className="meta-k">Format</div>
                    <div className="meta-v">{panelFile.format}</div>
                  </div>
                  <div className="meta-item">
                    <div className="meta-k">Size</div>
                    <div className="meta-v">{formatBytes(panelFile.byte_size)}</div>
                  </div>
                  <div className="meta-item">
                    <div className="meta-k">MIME</div>
                    <div className="meta-v" style={{ fontSize: 9 }}>
                      {panelFile.mime_type}
                    </div>
                  </div>
                  <div className="meta-item">
                    <div className="meta-k">Status</div>
                    <div className="meta-v plain">{statusPill(panelFile)}</div>
                  </div>
                  <div className="meta-item" style={{ gridColumn: "1 / -1" }}>
                    <div className="meta-k">Storage key</div>
                    <div className="meta-v" style={{ fontSize: 9, wordBreak: "break-all" }}>
                      {panelFile.object_key}
                    </div>
                  </div>
                  <div className="meta-item">
                    <div className="meta-k">Uploaded</div>
                    <div className="meta-v">{panelFile.created_at}</div>
                  </div>
                </div>
              </div>

              <div className="sp-section">
                <div className="sp-section-title">Lineage</div>
                <div className="lineage-chain">
                  <div className="lc-step">
                    <div className="lc-dot" style={{ background: "#6366f1" }} />
                    <span className="lc-label">Original</span>
                    <span className="lc-val">{panelFile.filename}</span>
                  </div>
                  {panelFile.instance_id ? (
                    <div className="lc-step">
                      <div className="lc-dot" style={{ background: "#639922" }} />
                      <span className="lc-label">In instance</span>
                      <span className="lc-val">
                        <Link
                          href={instanceHref(panelFile.instance_id)}
                          className="text-accent underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          Open instance
                        </Link>
                      </span>
                    </div>
                  ) : (
                    <div className="lc-step">
                      <div className="lc-dot" style={{ background: "#9ca3af" }} />
                      <span className="lc-label">In instance</span>
                      <span className="lc-val">Not attached</span>
                    </div>
                  )}
                  {panelFile.instance_id && panelFile.rag_source_id ? (
                    <div className="lc-step">
                      <div className="lc-dot" style={{ background: "#185fa5" }} />
                      <span className="lc-label">RAG source</span>
                      <span className="lc-val">
                        <Link
                          href={instanceHref(panelFile.instance_id, `/files/${panelFile.rag_source_id}`)}
                          className="text-accent underline"
                          onClick={(e) => e.stopPropagation()}
                        >
                          View embeddings
                        </Link>
                        <span className="text-[var(--text3)]"> · {panelFile.rag_source_id}</span>
                      </span>
                    </div>
                  ) : null}
                  {panelFile.instance_id && panelFile.wiki_source_id ? (
                    <div className="lc-step">
                      <div className="lc-dot" style={{ background: "#534ab7" }} />
                      <span className="lc-label">Wiki source</span>
                      <span className="lc-val">{panelFile.wiki_source_id}</span>
                    </div>
                  ) : null}
                </div>
              </div>
            </div>

            <div className="sp-actions">
              {instances.length > 0 ? (
                <div className="flex w-full items-center gap-2">
                  <select
                    className="filter"
                    value={attachInstanceId}
                    onChange={(e) => setAttachInstanceId(e.target.value)}
                    disabled={attachBusy}
                  >
                    {instances.map((i) => (
                      <option key={i.id} value={i.id}>
                        {instanceLabel(i.name, i.memory_type)}
                      </option>
                    ))}
                  </select>
                  {canAttachFiles ? <button
                    type="button"
                    className="btn-xs"
                    disabled={attachBusy || !attachInstanceId}
                    onClick={async () => {
                      if (!token || !panelFile || !attachInstanceId) return;
                      setAttachBusy(true);
                      setAttachMsg(null);
                      try {
                        const out = await attachStoredFileRequest(token, panelFile.id, { instance_id: attachInstanceId });
                        setAttachMsg(
                          out.reused_vectors
                            ? "Attached using existing vectors (no extra tokenization)."
                            : "Attached and indexed for selected instance.",
                        );
                        await refreshAll();
                      } catch (e) {
                        setAttachMsg(e instanceof Error ? e.message : "Attach failed");
                      } finally {
                        setAttachBusy(false);
                      }
                    }}
                  >
                    {attachBusy ? "Attaching..." : "Attach to instance"}
                  </button> : null}
                </div>
              ) : null}
              {attachMsg ? <div className="w-full text-[11px] text-[var(--text2)]">{attachMsg}</div> : null}
              <button
                type="button"
                className="btn-xs"
                onClick={async () => {
                  if (!token) return;
                  try {
                    const url = await storedFileDownloadUrlRequest(token, panelFile.id);
                    window.open(url, "_blank", "noopener,noreferrer");
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Download failed");
                  }
                }}
              >
                Download original
              </button>
              {panelFile.instance_id ? (
                <Link
                      href={instanceHref(panelFile.instance_id)}
                  className="btn-xs"
                  style={{
                    flex: 1,
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    textDecoration: "none",
                  }}
                >
                  View in instance
                </Link>
              ) : null}
              {canManageFiles ? <button
                type="button"
                className="btn-xs danger"
                onClick={async () => {
                  if (!token || !panelFile) return;
                  try {
                    await deleteStoredFileInWorkspaceRequest(token, panelFile.id, organizationWorkspace ? organizationID : undefined);
                    closePanel();
                    await refreshAll();
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Delete failed");
                  }
                }}
              >
                Delete
              </button> : null}
            </div>
          </>
        ) : null}
      </div>
      <PageHelpDrawer open={helpOpen} path={pathname ?? "/files"} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
