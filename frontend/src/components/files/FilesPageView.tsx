"use client";

import clsx from "clsx";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useState } from "react";

import {
  billingMeRequest,
  ingestInstanceFile,
  listInstances,
  listStoredFilesRequest,
  storedFileDownloadUrlRequest,
  type MemoryInstanceDTO,
  type StoredFileDTO,
  type StoredFilesOverviewDTO,
  bulkDeleteStoredFilesRequest,
  deleteStoredFileRequest,
  storedFilesOverviewRequest,
} from "@/lib/api";
import { getToken } from "@/lib/token";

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

export function FilesPageView() {
  const token = getToken() ?? "";

  const [overview, setOverview] = useState<StoredFilesOverviewDTO | null>(null);
  const [instances, setInstances] = useState<MemoryInstanceDTO[]>([]);
  const [planMaxBytes, setPlanMaxBytes] = useState<number | null>(null);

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
  const [uploadInstanceId, setUploadInstanceId] = useState("");
  const [uploadBusy, setUploadBusy] = useState(false);
  const [uploadErr, setUploadErr] = useState<string | null>(null);

  const [panelOpen, setPanelOpen] = useState(false);
  const [panelFile, setPanelFile] = useState<StoredFileDTO | null>(null);

  const [selected, setSelected] = useState<Record<string, boolean>>({});
  const [masterChecked, setMasterChecked] = useState(false);

  useEffect(() => {
    const t = setTimeout(() => setSearchDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    setPage(1);
  }, [searchDebounced, instanceFilter, sort, tab]);

  const loadOverview = useCallback(async () => {
    if (!token) return;
    try {
      const o = await storedFilesOverviewRequest(token);
      setOverview(o);
    } catch {
      setOverview(null);
    }
  }, [token]);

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
    } catch {
      setInstances([]);
    }
  }, [token]);

  useEffect(() => {
    if (instances.length === 0) return;
    setUploadInstanceId((prev) => prev || instances[0]!.id);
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
  }, [token, page, searchDebounced, sort, instanceFilter, categoryParam]);

  useEffect(() => {
    void loadOverview();
    void loadBilling();
    void loadInstances();
  }, [loadOverview, loadBilling, loadInstances]);

  useEffect(() => {
    void loadFiles();
  }, [loadFiles]);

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
  };

  const closePanel = () => {
    setPanelOpen(false);
    setPanelFile(null);
  };

  const refreshAll = async () => {
    await loadOverview();
    await loadFiles();
  };

  const onBulkDelete = async () => {
    if (!token || selectedCount === 0) return;
    const ids = Object.entries(selected)
      .filter(([, v]) => v)
      .map(([k]) => k);
    try {
      await bulkDeleteStoredFilesRequest(token, ids);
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

  const onUpload = async (fileList: FileList | null) => {
    if (!token || !fileList?.length || !uploadInstanceId) {
      setUploadErr("Choose an instance and files.");
      return;
    }
    setUploadBusy(true);
    setUploadErr(null);
    try {
      for (let i = 0; i < fileList.length; i++) {
        const file = fileList[i];
        await ingestInstanceFile(token, uploadInstanceId, file);
      }
      setDropOpen(false);
      await refreshAll();
    } catch (e) {
      setUploadErr(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploadBusy(false);
    }
  };

  const totalBytes = overview?.total_bytes ?? 0;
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
            <span>Dashboard</span>
            <span>›</span>
            <span className="bc-cur">Files</span>
          </div>
          <div className="topbar-right">
            <button type="button" className="btn-xs" onClick={() => setDropOpen((v) => !v)}>
              Upload files
            </button>
            <button type="button" className="btn-xs dark" onClick={() => setDropOpen((v) => !v)}>
              Ingest to instance
            </button>
          </div>
        </div>

        <div className="stat-strip">
          <div className="stat-cell">
            <div className="sv">{overview?.total_files ?? "—"}</div>
            <div className="sk">Total files</div>
            <div className="ss">
              {overview != null
                ? `across ${overview.instance_count} instance${overview.instance_count === 1 ? "" : "s"}`
                : "—"}
            </div>
          </div>
          <div className="stat-cell">
            <div className="sv sv-warn">{formatBytes(totalBytes)}</div>
            <div className="sk">Storage used</div>
            <div className="ss">
              {planMaxBytes != null
                ? `of ${formatBytes(planMaxBytes)} · ${storageCapPct}%`
                : "originals tracked in your plan storage pool"}
            </div>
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
              <div style={{ fontSize: 22, marginBottom: 6 }}>📂</div>
              <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 3 }}>
                Upload and ingest into a memory instance
              </div>
              <div style={{ fontSize: 11, color: "var(--text3)", marginBottom: 10 }}>
                Max {formatBytes(32 * 1024 * 1024)} per file (server limit). originals stored when object storage is enabled.
              </div>
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <label className="text-[11px] text-[var(--text2)]" htmlFor="files-upload-inst">
                  Instance
                </label>
                <select
                  id="files-upload-inst"
                  className="filter min-w-[180px]"
                  value={uploadInstanceId}
                  onChange={(e) => setUploadInstanceId(e.target.value)}
                >
                  {instances.length === 0 ? <option value="">No instances</option> : null}
                  {instances.map((i) => (
                    <option key={i.id} value={i.id}>
                      {instanceLabel(i.name, i.memory_type)}
                    </option>
                  ))}
                </select>
              </div>
              <input
                type="file"
                multiple
                className="text-[12px]"
                disabled={uploadBusy || !uploadInstanceId}
                onChange={(e) => void onUpload(e.target.files)}
              />
              {uploadErr ? (
                <div className="mt-2 text-[11px] text-[#a32d2d]">{uploadErr}</div>
              ) : null}
              {uploadBusy ? <div className="mt-2 text-[11px] text-[var(--text3)]">Uploading…</div> : null}
              <button type="button" className="btn-xs mt-3" onClick={() => setDropOpen(false)}>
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
            <button type="button" className="btn-xs danger" onClick={() => void onBulkDelete()}>
              Delete
            </button>
            <div style={{ flex: 1 }} />
            <button type="button" className="btn-xs" onClick={clearSel}>
              Clear
            </button>
          </div>

          <div className="tbl">
            {listLoading ? (
              <div className="files-tbl-loading">Loading…</div>
            ) : files.length === 0 ? (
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
                    <button type="button" className="btn-xs dark" onClick={() => setDropOpen(true)}>
                      Upload files
                    </button>
                    {instances.length > 0 ? (
                      <Link href={`/instances/${instances[0]!.id}`} className="btn-xs">
                        Open an instance
                      </Link>
                    ) : (
                      <Link href="/instances/new" className="btn-xs">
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
                  <div className="th">Uploaded</div>
                  <div className="th" />
                </div>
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
                    <div className="td">
                      <span className={clsx("badge", badgeClass(row.memory_type))}>
                        {instanceLabel(row.instance_name, row.memory_type)}
                      </span>
                    </div>
                    <div className="td">
                      <span className="fmt-tag">{row.format}</span>
                    </div>
                    <div className="td r mono">{formatBytes(row.byte_size)}</div>
                    <div className="td">
                      <span className="st-pill st-indexed">
                        <span className="st-dot" />
                        Indexed
                      </span>
                    </div>
                    <div className="td">
                      <span className="conv-cell">{row.converter}</span>
                    </div>
                    <div className="td r">
                      {row.tokens_rag_total != null ? (
                        <span className="mono">{row.tokens_rag_total.toLocaleString()}</span>
                      ) : (
                        <span className="mono" style={{ color: "var(--text3)" }}>
                          —
                        </span>
                      )}
                    </div>
                    <div className="td mono">{formatUploaded(row.created_at)}</div>
                    <div className="td">
                      <button
                        type="button"
                        className="row-act"
                        title="Actions"
                        onClick={(e) => e.stopPropagation()}
                      >
                        ···
                      </button>
                    </div>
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
                  {panelFile.primary_source_id} · {instanceLabel(panelFile.instance_name, panelFile.memory_type)}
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
                    <div className="meta-v plain">
                      <span className="st-pill st-indexed">
                        <span className="st-dot" />
                        Indexed
                      </span>
                    </div>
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
                  <div className="lc-step">
                    <div className="lc-dot" style={{ background: "#639922" }} />
                    <span className="lc-label">In instance</span>
                    <span className="lc-val">
                      <Link
                        href={`/instances/${panelFile.instance_id}`}
                        className="text-accent underline"
                        onClick={(e) => e.stopPropagation()}
                      >
                        Open instance
                      </Link>
                    </span>
                  </div>
                  {panelFile.rag_source_id ? (
                    <div className="lc-step">
                      <div className="lc-dot" style={{ background: "#185fa5" }} />
                      <span className="lc-label">RAG source</span>
                      <span className="lc-val">{panelFile.rag_source_id}</span>
                    </div>
                  ) : null}
                  {panelFile.wiki_source_id ? (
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
              <Link
                href={`/instances/${panelFile.instance_id}`}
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
              <button
                type="button"
                className="btn-xs danger"
                onClick={async () => {
                  if (!token || !panelFile) return;
                  try {
                    await deleteStoredFileRequest(token, panelFile.id);
                    closePanel();
                    await refreshAll();
                  } catch (e) {
                    setError(e instanceof Error ? e.message : "Delete failed");
                  }
                }}
              >
                Delete
              </button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
