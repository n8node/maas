"use client";

import clsx from "clsx";
import { useMemo, useState } from "react";

import "./files-page.css";

type FileRowData = {
  id: string;
  icon: string;
  iconCls: string;
  name: string;
  subline: string;
  instanceLabel: string;
  instanceBadge: "b-wiki" | "b-rag" | "b-episodic" | "b-graph" | "b-reflective" | "b-working";
  fmt: string;
  size: string;
  status: "indexed" | "processing" | "queued" | "failed";
  conv: string;
  convFree: boolean;
  tokens: React.ReactNode;
  uploaded: string;
  panelSrc: string;
  /** Tab filters */
  isProcessing: boolean;
  isFailed: boolean;
  isDocsPdf: boolean;
  isAv: boolean;
  isImage: boolean;
};

const ROWS: FileRowData[] = [
  {
    id: "r0",
    icon: "📄",
    iconCls: "fi-pdf",
    name: "Q3 Product Roadmap.pdf",
    subline: "src_4a2f · label: roadmap",
    instanceLabel: "Wiki — Docs",
    instanceBadge: "b-wiki",
    fmt: "pdf_text",
    size: "2.4 MB",
    status: "indexed",
    conv: "Docling",
    convFree: true,
    tokens: <span style={{ color: "#3b6d11", fontSize: 10, fontWeight: 500 }}>free</span>,
    uploaded: "12 May 09:14",
    panelSrc: "source_id: src_4a2f · Wiki — Docs",
    isProcessing: false,
    isFailed: false,
    isDocsPdf: true,
    isAv: false,
    isImage: false,
  },
  {
    id: "r1",
    icon: "🎵",
    iconCls: "fi-audio",
    name: "customer-interview-alex.mp3",
    subline: "task_7d93 · label: interview · 47 min 20 sec",
    instanceLabel: "Episodic — CRM",
    instanceBadge: "b-episodic",
    fmt: "mp3",
    size: "43.1 MB",
    status: "processing",
    conv: "whisper-1",
    convFree: false,
    tokens: <span className="mono">~9 400</span>,
    uploaded: "12 May 08:51",
    panelSrc: "task_id: task_7d93 · Episodic — CRM",
    isProcessing: true,
    isFailed: false,
    isDocsPdf: false,
    isAv: true,
    isImage: false,
  },
  {
    id: "r2",
    icon: "📘",
    iconCls: "fi-doc",
    name: "Architecture Decision Record v2.docx",
    subline: "src_7c19 · label: adr",
    instanceLabel: "RAG — Codebase",
    instanceBadge: "b-rag",
    fmt: "docx",
    size: "890 KB",
    status: "indexed",
    conv: "Docling",
    convFree: true,
    tokens: <span style={{ color: "#3b6d11", fontSize: 10, fontWeight: 500 }}>free</span>,
    uploaded: "11 May 17:33",
    panelSrc: "source_id: src_7c19 · RAG — Codebase",
    isProcessing: false,
    isFailed: false,
    isDocsPdf: true,
    isAv: false,
    isImage: false,
  },
  {
    id: "r3",
    icon: "🖼️",
    iconCls: "fi-img",
    name: "whiteboard-sprint-planning.jpg",
    subline: "src_2b77 · label: sprint-23 · 4032×3024 px",
    instanceLabel: "Wiki — Ops",
    instanceBadge: "b-wiki",
    fmt: "jpg/ocr",
    size: "6.1 MB",
    status: "indexed",
    conv: "vision OCR",
    convFree: false,
    tokens: <span className="mono">720</span>,
    uploaded: "11 May 14:07",
    panelSrc: "source_id: src_2b77 · Wiki — Ops",
    isProcessing: false,
    isFailed: false,
    isDocsPdf: false,
    isAv: false,
    isImage: true,
  },
  {
    id: "r4",
    icon: "🎬",
    iconCls: "fi-video",
    name: "demo-recording-2025-05-10.mp4",
    subline: "task_e551 · label: demo · 12 min 48 sec · audio via ffmpeg",
    instanceLabel: "Reflective — Coach",
    instanceBadge: "b-reflective",
    fmt: "mp4",
    size: "187 MB",
    status: "queued",
    conv: "whisper-1",
    convFree: false,
    tokens: <span className="mono">~2 560</span>,
    uploaded: "11 May 11:22",
    panelSrc: "task_id: task_e551 · Reflective — Coach",
    isProcessing: false,
    isFailed: false,
    isDocsPdf: false,
    isAv: true,
    isImage: false,
  },
  {
    id: "r5",
    icon: "📊",
    iconCls: "fi-sheet",
    name: "revenue-by-region-2024.xlsx",
    subline: "src_9f04 · label: finance · 3 sheets → markdown",
    instanceLabel: "Graph — Analytics",
    instanceBadge: "b-graph",
    fmt: "xlsx",
    size: "412 KB",
    status: "indexed",
    conv: "Docling",
    convFree: true,
    tokens: <span style={{ color: "#3b6d11", fontSize: 10, fontWeight: 500 }}>free</span>,
    uploaded: "10 May 18:44",
    panelSrc: "source_id: src_9f04 · Graph — Analytics",
    isProcessing: false,
    isFailed: false,
    isDocsPdf: true,
    isAv: false,
    isImage: false,
  },
  {
    id: "r6",
    icon: "📄",
    iconCls: "fi-pdf",
    name: "scanned-contract-nda-2024.pdf",
    subline: "task_3c18 · label: legal · 8 pages · no text layer",
    instanceLabel: "RAG — Legal",
    instanceBadge: "b-rag",
    fmt: "pdf/ocr",
    size: "5.7 MB",
    status: "failed",
    conv: "vision OCR",
    convFree: false,
    tokens: (
      <span className="mono" style={{ color: "var(--text3)" }}>
        —
      </span>
    ),
    uploaded: "10 May 15:03",
    panelSrc: "task_id: task_3c18 · RAG — Legal",
    isProcessing: false,
    isFailed: true,
    isDocsPdf: true,
    isAv: false,
    isImage: false,
  },
  {
    id: "r7",
    icon: "📝",
    iconCls: "fi-text",
    name: "system-prompt-v7.md",
    subline: "src_1e88 · label: prompts",
    instanceLabel: "Working — Agent",
    instanceBadge: "b-working",
    fmt: "md",
    size: "18 KB",
    status: "indexed",
    conv: "Direct",
    convFree: true,
    tokens: <span style={{ color: "#3b6d11", fontSize: 10, fontWeight: 500 }}>free</span>,
    uploaded: "9 May 10:11",
    panelSrc: "source_id: src_1e88 · Working — Agent",
    isProcessing: false,
    isFailed: false,
    isDocsPdf: true,
    isAv: false,
    isImage: false,
  },
  {
    id: "r8",
    icon: "📊",
    iconCls: "fi-pptx",
    name: "investor-deck-seed-round.pptx",
    subline: "src_c3a1 · label: pitch · 24 slides",
    instanceLabel: "RAG — Codebase",
    instanceBadge: "b-rag",
    fmt: "pptx",
    size: "3.2 MB",
    status: "indexed",
    conv: "Docling",
    convFree: true,
    tokens: <span style={{ color: "#3b6d11", fontSize: 10, fontWeight: 500 }}>free</span>,
    uploaded: "8 May 22:07",
    panelSrc: "source_id: src_c3a1 · RAG — Codebase",
    isProcessing: false,
    isFailed: false,
    isDocsPdf: true,
    isAv: false,
    isImage: false,
  },
];

const PANEL_ICONS: { icon: string; iconCls: string; name: string; panelSrc: string }[] = ROWS.map((r) => ({
  icon: r.icon,
  iconCls: r.iconCls,
  name: r.name,
  panelSrc: r.panelSrc,
}));

type TabId = "all" | "processing" | "failed" | "docs" | "av" | "images";

/** Like `filterRows()` in files-page.html: only search filters; tabs are visual. */
function rowMatchesSearch(row: FileRowData, q: string): boolean {
  if (!q) return true;
  const hay = `${row.name} ${row.subline} ${row.instanceLabel} ${row.fmt} ${row.conv}`.toLowerCase();
  return hay.includes(q);
}

export function FilesPageView() {
  const [tab, setTab] = useState<TabId>("all");
  const [search, setSearch] = useState("");
  const [dropOpen, setDropOpen] = useState(false);
  const [panelOpen, setPanelOpen] = useState(false);
  const [panelIdx, setPanelIdx] = useState(0);

  const [selected, setSelected] = useState<Record<string, boolean>>({});
  /** Header checkbox: only header click or Clear updates it (matches html mock). */
  const [masterChecked, setMasterChecked] = useState(false);

  const searchNorm = useMemo(() => search.trim().toLowerCase(), [search]);

  const visibleCount = useMemo(
    () => ROWS.filter((r) => rowMatchesSearch(r, searchNorm)).length,
    [searchNorm],
  );

  const selectedCount = useMemo(() => Object.values(selected).filter(Boolean).length, [selected]);

  const toggleRow = (id: string, checked: boolean) => {
    setSelected((prev) => ({ ...prev, [id]: checked }));
  };

  const toggleAll = (checked: boolean) => {
    setMasterChecked(checked);
    if (!checked) {
      setSelected({});
      return;
    }
    const next: Record<string, boolean> = {};
    for (const r of ROWS) next[r.id] = true;
    setSelected(next);
  };

  const clearSel = () => {
    setSelected({});
    setMasterChecked(false);
  };

  const openPanel = (idx: number) => {
    setPanelIdx(idx);
    setPanelOpen(true);
  };

  const closePanel = () => setPanelOpen(false);

  const panel = PANEL_ICONS[panelIdx] ?? PANEL_ICONS[0];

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
            <div className="sv">247</div>
            <div className="sk">Total files</div>
            <div className="ss">across 8 instances</div>
          </div>
          <div className="stat-cell">
            <div className="sv sv-warn">3.8 GB</div>
            <div className="sk">Storage used</div>
            <div className="ss">of 10 GB · 38%</div>
          </div>
          <div className="stat-cell">
            <div className="sv">128K</div>
            <div className="sk">Conversion tokens</div>
            <div className="ss">audio + vision this month</div>
          </div>
          <div className="stat-cell">
            <div className="sv sv-warn">2</div>
            <div className="sk">Processing</div>
            <div className="ss">files in queue now</div>
          </div>
          <div className="stat-cell">
            <div className="sv sv-red">1</div>
            <div className="sk">Failed</div>
            <div className="ss">requires attention</div>
          </div>
        </div>

        <div className="tab-bar" role="tablist">
          <button
            type="button"
            role="tab"
            aria-selected={tab === "all"}
            className={clsx("tab", tab === "all" && "active")}
            onClick={() => setTab("all")}
          >
            All files <span className="tb">247</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "processing"}
            className={clsx("tab", tab === "processing" && "active")}
            onClick={() => setTab("processing")}
          >
            Processing <span className="tb">2</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === "failed"}
            className={clsx("tab", tab === "failed" && "active")}
            onClick={() => setTab("failed")}
          >
            Failed <span className="tb tb-red">1</span>
          </button>
          <button
            type="button"
            role="tab"
            className={clsx("tab", tab === "docs" && "active")}
            onClick={() => setTab("docs")}
          >
            Docs &amp; PDF
          </button>
          <button
            type="button"
            role="tab"
            className={clsx("tab", tab === "av" && "active")}
            onClick={() => setTab("av")}
          >
            Audio / Video
          </button>
          <button
            type="button"
            role="tab"
            className={clsx("tab", tab === "images" && "active")}
            onClick={() => setTab("images")}
          >
            Images
          </button>
        </div>

        <div className="content">
          {dropOpen ? (
            <div
              className="drop-zone"
              role="button"
              tabIndex={0}
              onClick={() => setDropOpen(false)}
              onKeyDown={(e) => e.key === "Enter" && setDropOpen(false)}
            >
              <div style={{ fontSize: 22, marginBottom: 6 }}>📂</div>
              <div style={{ fontSize: 13, fontWeight: 500, marginBottom: 3 }}>Drop files here or click to browse</div>
              <div style={{ fontSize: 11, color: "var(--text3)", marginBottom: 12 }}>
                Max 500 MB · Originals stored for lineage
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 4, justifyContent: "center" }}>
                {[
                  ["PDF", "#e6f1fb", "#185fa5"],
                  ["DOCX", "#e6f1fb", "#185fa5"],
                  ["XLSX", "#e6f1fb", "#185fa5"],
                  ["PPTX", "#e6f1fb", "#185fa5"],
                  ["MP3", "#eaf3de", "#3b6d11"],
                  ["WAV", "#eaf3de", "#3b6d11"],
                  ["M4A", "#eaf3de", "#3b6d11"],
                  ["MP4", "#eeedfe", "#534ab7"],
                  ["MOV", "#eeedfe", "#534ab7"],
                  ["JPG", "#faeeda", "#854f0b"],
                  ["PNG", "#faeeda", "#854f0b"],
                  ["WEBP", "#faeeda", "#854f0b"],
                ].map(([t, bg, fg]) => (
                  <span key={t} className="drop-tag" style={{ background: bg, color: fg }}>
                    {t}
                  </span>
                ))}
              </div>
            </div>
          ) : null}

          <div className="storage-card">
            <div className="storage-section">
              <div className="storage-label">Storage by type</div>
              <div className="seg-bar">
                <div className="seg-piece seg-pdf" style={{ width: "24%" }} />
                <div className="seg-piece seg-audio" style={{ width: "18%" }} />
                <div className="seg-piece seg-video" style={{ width: "32%" }} />
                <div className="seg-piece seg-img" style={{ width: "9%" }} />
                <div className="seg-piece seg-doc" style={{ width: "13%" }} />
                <div className="seg-piece seg-other" style={{ width: "4%" }} />
              </div>
              <div className="storage-legend">
                <div className="leg-item">
                  <div className="leg-dot" style={{ background: "#fb923c" }} />
                  PDF · 0.9 GB
                </div>
                <div className="leg-item">
                  <div className="leg-dot" style={{ background: "#facc15" }} />
                  Audio · 0.7 GB
                </div>
                <div className="leg-item">
                  <div className="leg-dot" style={{ background: "#f87171" }} />
                  Video · 1.2 GB
                </div>
                <div className="leg-item">
                  <div className="leg-dot" style={{ background: "#e879f9" }} />
                  Images · 0.3 GB
                </div>
                <div className="leg-item">
                  <div className="leg-dot" style={{ background: "#60a5fa" }} />
                  Docs · 0.5 GB
                </div>
                <div className="leg-item">
                  <div className="leg-dot" style={{ background: "#d1d5db" }} />
                  Other · 0.2 GB
                </div>
              </div>
            </div>
            <div className="storage-vsep" />
            <div className="storage-section">
              <div className="storage-label">By instance</div>
              <div className="inst-row">
                <span className="inst-name">Wiki — Docs</span>
                <div className="inst-track">
                  <div className="inst-fill" style={{ width: "72%" }} />
                </div>
                <span className="inst-size">1.4 GB</span>
              </div>
              <div className="inst-row">
                <span className="inst-name">RAG — Codebase</span>
                <div className="inst-track">
                  <div className="inst-fill" style={{ width: "46%" }} />
                </div>
                <span className="inst-size">890 MB</span>
              </div>
              <div className="inst-row">
                <span className="inst-name">Episodic — CRM</span>
                <div className="inst-track">
                  <div className="inst-fill" style={{ width: "35%" }} />
                </div>
                <span className="inst-size">680 MB</span>
              </div>
              <div className="inst-row">
                <span className="inst-name">Graph — Analytics</span>
                <div className="inst-track">
                  <div className="inst-fill" style={{ width: "21%" }} />
                </div>
                <span className="inst-size">412 MB</span>
              </div>
              <div className="inst-row">
                <span className="inst-name">Others</span>
                <div className="inst-track">
                  <div className="inst-fill" style={{ width: "22%" }} />
                </div>
                <span className="inst-size">418 MB</span>
              </div>
            </div>
          </div>

          <div className="toolbar">
            <input
              className="search"
              type="search"
              placeholder="Search by name, label, source_id…"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <select className="filter" defaultValue="">
              <option value="">All instances</option>
              <option>Wiki — Docs</option>
              <option>RAG — Codebase</option>
              <option>Episodic — CRM</option>
              <option>Reflective — Coach</option>
              <option>Graph — Analytics</option>
              <option>Working — Agent</option>
              <option>RAG — Legal</option>
            </select>
            <select className="filter" defaultValue="">
              <option value="">All statuses</option>
              <option>Indexed</option>
              <option>Processing</option>
              <option>Queued</option>
              <option>Failed</option>
            </select>
            <select className="filter" defaultValue="">
              <option value="">All converters</option>
              <option>Direct</option>
              <option>Docling</option>
              <option>whisper-1</option>
              <option>vision OCR</option>
            </select>
            <div className="toolbar-sep" />
            <select className="filter" defaultValue="newest">
              <option value="newest">Newest first</option>
              <option>Oldest first</option>
              <option>Largest first</option>
              <option>Tokens used ↓</option>
              <option>Name A–Z</option>
            </select>
          </div>

          <div className={clsx("bulk-bar", selectedCount > 0 && "visible")}>
            <span className="bulk-count">{selectedCount}</span>
            &nbsp;files selected
            <button type="button" className="btn-xs" style={{ marginLeft: 8 }}>
              Download
            </button>
            <button type="button" className="btn-xs">
              Move to instance
            </button>
            <button type="button" className="btn-xs">
              Re-ingest
            </button>
            <button type="button" className="btn-xs danger">
              Delete
            </button>
            <div style={{ flex: 1 }} />
            <button type="button" className="btn-xs" onClick={clearSel}>
              Clear
            </button>
          </div>

          <div className="tbl">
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

            {ROWS.map((row, origIdx) => {
              const visible = rowMatchesSearch(row, searchNorm);
              return (
                <div
                  key={row.id}
                  className={clsx("tbl-row", selected[row.id] && "selected", !visible && "hidden-row")}
                  onClick={() => openPanel(origIdx)}
                  role="button"
                  tabIndex={0}
                  onKeyDown={(e) => e.key === "Enter" && openPanel(origIdx)}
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
                      <div className={clsx("file-ico", row.iconCls)}>{row.icon}</div>
                      <div className="file-info">
                        <div className="file-name">{row.name}</div>
                        <div className="file-src">{row.subline}</div>
                      </div>
                    </div>
                  </div>
                  <div className="td">
                    <span className={clsx("badge", row.instanceBadge)}>{row.instanceLabel}</span>
                  </div>
                  <div className="td">
                    <span className="fmt-tag">{row.fmt}</span>
                  </div>
                  <div className="td r mono">{row.size}</div>
                  <div className="td">
                    {row.status === "indexed" ? (
                      <span className="st-pill st-indexed">
                        <span className="st-dot" />
                        Indexed
                      </span>
                    ) : null}
                    {row.status === "processing" ? (
                      <div className="prog-wrap">
                        <span className="st-pill st-processing">
                          <span className="st-dot" />
                          Transcribing
                        </span>
                        <div className="prog-bar">
                          <div className="prog-fill" style={{ width: "55%" }} />
                        </div>
                      </div>
                    ) : null}
                    {row.status === "queued" ? (
                      <span className="st-pill st-queued">
                        <span className="st-dot" />
                        Queued
                      </span>
                    ) : null}
                    {row.status === "failed" ? (
                      <span className="st-pill st-failed">
                        <span className="st-dot" />
                        Failed
                      </span>
                    ) : null}
                  </div>
                  <div className="td">
                    <span className={clsx("conv-cell", row.convFree && "conv-free")}>{row.conv}</span>
                  </div>
                  <div className="td r">{row.tokens}</div>
                  <div className="td mono">{row.uploaded}</div>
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
              );
            })}
          </div>

          <div className="pagination">
            <span>
              Showing {visibleCount} of 247 files
            </span>
            <div className="pg-btns">
              <button type="button" className="pg-btn" disabled>
                ‹
              </button>
              <button type="button" className="pg-btn active">
                1
              </button>
              <button type="button" className="pg-btn">
                2
              </button>
              <button type="button" className="pg-btn">
                3
              </button>
              <span className="pg-ell">…</span>
              <button type="button" className="pg-btn">
                28
              </button>
              <button type="button" className="pg-btn">
                ›
              </button>
            </div>
          </div>
        </div>
      </div>

      <div
        className={clsx("overlay", panelOpen && "open")}
        role="presentation"
        onClick={closePanel}
      />

      <div className={clsx("slide-panel", panelOpen && "open")}>
        <div className="sp-head">
          <div
            className={clsx("file-ico", panel.iconCls)}
            style={{ width: 30, height: 30, borderRadius: 6, fontSize: 16, flexShrink: 0 }}
          >
            {panel.icon}
          </div>
          <div style={{ minWidth: 0 }}>
            <div style={{ fontSize: 13, fontWeight: 500, overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>
              {panel.name}
            </div>
            <div
              style={{
                fontSize: 10,
                fontFamily: "var(--mono)",
                color: "var(--text3)",
                marginTop: 1,
              }}
            >
              {panel.panelSrc}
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
                <div className="meta-v">pdf_text</div>
              </div>
              <div className="meta-item">
                <div className="meta-k">Size</div>
                <div className="meta-v">2.4 MB</div>
              </div>
              <div className="meta-item">
                <div className="meta-k">Converter</div>
                <div className="meta-v">Docling</div>
              </div>
              <div className="meta-item">
                <div className="meta-k">Conv. cost</div>
                <div className="meta-v" style={{ color: "#3b6d11" }}>
                  free
                </div>
              </div>
              <div className="meta-item">
                <div className="meta-k">Duration</div>
                <div className="meta-v">1 240 ms</div>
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
                <div className="meta-k">Storage path</div>
                <div className="meta-v" style={{ fontSize: 9, wordBreak: "break-all" }}>
                  sources/usr_a1b2/inst_c3d4/src_4a2f/Q3-Product-Roadmap.pdf
                </div>
              </div>
              <div className="meta-item">
                <div className="meta-k">Uploaded</div>
                <div className="meta-v">2025-05-12 09:14</div>
              </div>
              <div className="meta-item">
                <div className="meta-k">Label</div>
                <div className="meta-v plain">roadmap</div>
              </div>
            </div>
          </div>

          <div className="sp-section">
            <div className="sp-section-title">Lineage chain</div>
            <div className="lineage-chain">
              <div className="lc-step">
                <div className="lc-dot" style={{ background: "#6366f1" }} />
                <span className="lc-label">Original file</span>
                <span className="lc-val">Q3-Product-Roadmap.pdf (object storage)</span>
              </div>
              <div className="lc-step">
                <div className="lc-dot" style={{ background: "#8b5cf6" }} />
                <span className="lc-label">Extracted text</span>
                <span className="lc-val">src_4a2f · 14 820 chars</span>
              </div>
              <div className="lc-step">
                <div className="lc-dot" style={{ background: "#06b6d4" }} />
                <span className="lc-label">Segments</span>
                <span className="lc-val">18 segments created</span>
              </div>
              <div className="lc-step">
                <div className="lc-dot" style={{ background: "#639922" }} />
                <span className="lc-label">Concepts</span>
                <span className="lc-val">7 concepts created / attached</span>
              </div>
              <div className="lc-step">
                <div className="lc-dot" style={{ background: "#ba7517" }} />
                <span className="lc-label">Citations</span>
                <span className="lc-val">[Concept:abc] [Source:src_4a2f]</span>
              </div>
            </div>
          </div>

          <div className="sp-section">
            <div className="sp-section-title">Extracted text preview</div>
            <div className="text-preview">
              {`# Q3 2025 Product Roadmap

## Executive Summary
This document outlines the key product initiatives planned for Q3 2025. Our primary focus areas are: (1) memory performance improvements targeting 40% reduction in p99 latency, (2) gardener automation enhancements, and (3) SDK release for Python and TypeScript...`}
              <div className="text-fade" />
            </div>
            <button type="button" className="btn-xs" style={{ marginTop: 7, width: "100%" }}>
              Show full extracted text
            </button>
          </div>

          <div className="sp-section">
            <div className="sp-section-title">Segments (18)</div>
            <div className="seg-chips">
              {["seg_001", "seg_002", "seg_003", "seg_004", "seg_005", "seg_006", "seg_007", "seg_008"].map((s) => (
                <span key={s} className="seg-chip">
                  {s}
                </span>
              ))}
              <span className="seg-chip" style={{ color: "var(--text3)" }}>
                + 10 more
              </span>
            </div>
          </div>

          <div className="sp-section">
            <div className="sp-section-title">Token usage</div>
            <div className="usage-rows">
              <div className="usage-row">
                <span className="usage-op">Embedding (chunks)</span>
                <div className="usage-track">
                  <div className="usage-fill" style={{ width: "80%" }} />
                </div>
                <span className="usage-val">4 820</span>
              </div>
              <div className="usage-row">
                <span className="usage-op">SGR extraction</span>
                <div className="usage-track">
                  <div className="usage-fill" style={{ width: "55%" }} />
                </div>
                <span className="usage-val">3 310</span>
              </div>
              <div className="usage-row">
                <span className="usage-op">Conversion (Docling)</span>
                <div className="usage-track">
                  <div className="usage-fill" style={{ width: "0%" }} />
                </div>
                <span className="usage-free">free</span>
              </div>
            </div>
          </div>
        </div>

        <div className="sp-actions">
          <button type="button" className="btn-xs">
            Download original
          </button>
          <button type="button" className="btn-xs">
            Re-ingest
          </button>
          <button type="button" className="btn-xs">
            View in instance
          </button>
          <button type="button" className="btn-xs danger">
            Delete
          </button>
        </div>
      </div>
    </div>
  );
}
