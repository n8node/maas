"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import {
  adminHelpCreateArticle,
  adminHelpCreateAssignment,
  adminHelpDeleteArticle,
  adminHelpDeleteAssignment,
  adminHelpGetArticle,
  adminHelpListArticles,
  adminHelpListAssignments,
  adminHelpPatchArticle,
  adminHelpPatchAssignment,
  adminHelpResolve,
  adminHelpUploadAsset,
  type AdminHelpArticleDTO,
  type AdminHelpAssignmentDTO,
  type AdminHelpAudience,
  type AdminHelpMatchType,
  type AdminHelpStatus,
} from "@/lib/admin-api";
import { getToken } from "@/lib/token";

type EditorProps = {
  value: string;
  onChange: (next: string) => void;
  onUploadImage: (file: File) => Promise<string>;
};

function HtmlEditor({ value, onChange, onUploadImage }: EditorProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const imageInputRef = useRef<HTMLInputElement | null>(null);
  const [sourceMode, setSourceMode] = useState(false);
  const [sourceDraft, setSourceDraft] = useState(value);

  useEffect(() => {
    const el = editorRef.current;
    if (!el) return;
    if (el.innerHTML !== value) {
      el.innerHTML = value;
    }
  }, [value]);

  useEffect(() => {
    setSourceDraft(value);
  }, [value]);

  const run = (cmd: string, arg?: string) => {
    const el = editorRef.current;
    if (!el) return;
    el.focus();
    document.execCommand(cmd, false, arg);
    onChange(el.innerHTML);
  };

  const insertLink = () => {
    const url = window.prompt("Enter URL", "https://");
    if (!url) return;
    run("createLink", url.trim());
  };

  const insertImageUrl = () => {
    const url = window.prompt("Image URL", "https://");
    if (!url) return;
    run("insertImage", url.trim());
  };

  const insertLocalImage = async (file: File) => {
    try {
      const url = await onUploadImage(file);
      if (!url) return;
      run("insertImage", url);
    } catch (e) {
      window.alert(e instanceof Error ? e.message : "Image upload failed");
    }
  };

  const insertTable = () => {
    const rowsRaw = window.prompt("Table rows", "3");
    if (!rowsRaw) return;
    const colsRaw = window.prompt("Table columns", "3");
    if (!colsRaw) return;
    const rows = Math.max(1, Math.min(20, Number.parseInt(rowsRaw, 10) || 0));
    const cols = Math.max(1, Math.min(12, Number.parseInt(colsRaw, 10) || 0));
    if (!rows || !cols) return;
    const headCells = Array.from({ length: cols }, (_, i) => `<th>Header ${i + 1}</th>`).join("");
    const bodyRows = Array.from({ length: rows }, (_, r) => {
      const cells = Array.from({ length: cols }, (_, c) => `<td>Row ${r + 1}, Col ${c + 1}</td>`).join("");
      return `<tr>${cells}</tr>`;
    }).join("");
    run(
      "insertHTML",
      `<table border="1" style="border-collapse:collapse;width:100%;margin:12px 0;"><thead><tr>${headCells}</tr></thead><tbody>${bodyRows}</tbody></table>`,
    );
  };

  const insertRawHtml = () => {
    const html = window.prompt("Paste HTML to insert", "<p>Your HTML here</p>");
    if (!html) return;
    run("insertHTML", html);
  };

  return (
    <div className="rounded-lg border border-border2 bg-bg">
      <div className="flex flex-wrap gap-1 border-b border-border px-2 py-1.5">
        <button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={() => run("bold")}>
          Bold
        </button>
        <button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={() => run("italic")}>
          Italic
        </button>
        <button
          type="button"
          className="rounded border border-border2 px-2 py-1 text-[11px]"
          onClick={() => run("insertUnorderedList")}
        >
          List
        </button>
        <button
          type="button"
          className="rounded border border-border2 px-2 py-1 text-[11px]"
          onClick={() => run("formatBlock", "h2")}
        >
          H2
        </button>
        <button
          type="button"
          className="rounded border border-border2 px-2 py-1 text-[11px]"
          onClick={() => run("formatBlock", "h3")}
        >
          H3
        </button>
        <button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={insertLink}>
          Link
        </button>
        <label className="inline-flex items-center gap-1 rounded border border-border2 px-2 py-1 text-[11px]">
          Text color
          <input
            type="color"
            className="h-5 w-6 cursor-pointer border-0 bg-transparent p-0"
            onChange={(e) => run("foreColor", e.target.value)}
            title="Text color"
          />
        </label>
        <button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={() => run("removeFormat")}>
          Clear format
        </button>
        <button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={insertTable}>
          Table
        </button>
        <button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={insertRawHtml}>
          Insert HTML
        </button>
        <button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={insertImageUrl}>
          Image URL
        </button>
        <button
          type="button"
          className="rounded border border-border2 px-2 py-1 text-[11px]"
          onClick={() => imageInputRef.current?.click()}
        >
          Upload image
        </button>
        <input
          ref={imageInputRef}
          type="file"
          accept="image/*"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.currentTarget.value = "";
            if (f) void insertLocalImage(f);
          }}
        />
        <button
          type="button"
          className="rounded border border-border2 px-2 py-1 text-[11px]"
          onClick={() => setSourceMode((prev) => !prev)}
        >
          {sourceMode ? "WYSIWYG mode" : "HTML mode"}
        </button>
      </div>
      {sourceMode ? (
        <textarea
          value={sourceDraft}
          onChange={(e) => {
            const next = e.target.value;
            setSourceDraft(next);
            onChange(next);
          }}
          className="min-h-[320px] w-full resize-y border-0 px-3 py-2 font-mono text-[12px] leading-relaxed text-ink focus:outline-none"
        />
      ) : (
        <div
          ref={editorRef}
          contentEditable
          suppressContentEditableWarning
          onInput={() => onChange(editorRef.current?.innerHTML ?? "")}
          className="min-h-[320px] px-3 py-2 text-[13px] leading-relaxed text-ink focus:outline-none"
        />
      )}
    </div>
  );
}

type PageCatalogItem = {
  title: string;
  pattern: string;
  samplePath: string;
  keywords: string;
};

const PAGE_CATALOG: PageCatalogItem[] = [
  { title: "Overview", pattern: "/", samplePath: "/", keywords: "dashboard home main" },
  { title: "Instances list", pattern: "/instances", samplePath: "/instances", keywords: "memory instances" },
  { title: "Instance details", pattern: "/instances/:id", samplePath: "/instances/demo-id", keywords: "instance details" },
  { title: "Files", pattern: "/files", samplePath: "/files", keywords: "uploads library storage" },
  { title: "Tasks", pattern: "/tasks", samplePath: "/tasks", keywords: "queue jobs ingest" },
  { title: "Agents list", pattern: "/agents", samplePath: "/agents", keywords: "agents list" },
  { title: "Agent details", pattern: "/agents/:id", samplePath: "/agents/demo-id", keywords: "agent details workspace" },
  { title: "Billing", pattern: "/billing", samplePath: "/billing", keywords: "plan usage payments" },
  { title: "API keys", pattern: "/api-keys", samplePath: "/api-keys", keywords: "developer auth key" },
  { title: "API docs", pattern: "/docs", samplePath: "/docs", keywords: "documentation quickstart" },
  { title: "MCP Connect", pattern: "/mcp-connect", samplePath: "/mcp-connect", keywords: "mcp integration tools" },
  { title: "LLM settings", pattern: "/settings/llm", samplePath: "/settings/llm", keywords: "byok llm provider model" },
  { title: "Superadmin dashboard", pattern: "/superadmin", samplePath: "/superadmin", keywords: "admin overview" },
  { title: "Superadmin users", pattern: "/superadmin/users", samplePath: "/superadmin/users", keywords: "admin users" },
  { title: "Superadmin instances", pattern: "/superadmin/instances", samplePath: "/superadmin/instances", keywords: "admin instances" },
  { title: "Superadmin agents", pattern: "/superadmin/agents", samplePath: "/superadmin/agents", keywords: "admin agents" },
  { title: "Superadmin plans", pattern: "/superadmin/plans", samplePath: "/superadmin/plans", keywords: "admin plans pricing" },
  { title: "Superadmin storage", pattern: "/superadmin/storage", samplePath: "/superadmin/storage", keywords: "admin s3 storage" },
  { title: "Superadmin page help", pattern: "/superadmin/help", samplePath: "/superadmin/help", keywords: "admin page help docs" },
];

export default function SuperadminHelpPage() {
  const token = getToken() ?? "";

  const [list, setList] = useState<AdminHelpArticleDTO[]>([]);
  const [loadingList, setLoadingList] = useState(true);
  const [listErr, setListErr] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState<string>("");
  const [localeFilter, setLocaleFilter] = useState<string>("");

  const [selectedID, setSelectedID] = useState<string>("");
  const [article, setArticle] = useState<AdminHelpArticleDTO | null>(null);
  const [assignments, setAssignments] = useState<AdminHelpAssignmentDTO[]>([]);
  const [loadingDetail, setLoadingDetail] = useState(false);
  const [detailErr, setDetailErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const [createSlug, setCreateSlug] = useState("");
  const [createTitle, setCreateTitle] = useState("");
  const [createLocale, setCreateLocale] = useState<"en" | "ru">("en");

  const [newMatchType, setNewMatchType] = useState<AdminHelpMatchType>("exact");
  const [newPattern, setNewPattern] = useState("/");
  const [newAudience, setNewAudience] = useState<AdminHelpAudience>("both");
  const [newPriority, setNewPriority] = useState(0);
  const [newEnabled, setNewEnabled] = useState(true);
  const [assignBusy, setAssignBusy] = useState(false);

  const [resolvePath, setResolvePath] = useState("/instances");
  const [resolveAudience, setResolveAudience] = useState<"user" | "superadmin">("user");
  const [resolveLocale, setResolveLocale] = useState("en");
  const [resolveResult, setResolveResult] = useState<string>("");
  const [pageFinder, setPageFinder] = useState("");

  const loadList = useCallback(async () => {
    if (!token) return;
    setLoadingList(true);
    setListErr(null);
    try {
      const rows = await adminHelpListArticles(token, {
        q: q.trim() || undefined,
        locale: localeFilter || undefined,
        status: statusFilter || undefined,
      });
      const full = await Promise.all(rows.map((x) => adminHelpGetArticle(token, x.id)));
      setList(full);
      if (!selectedID && full.length > 0) {
        setSelectedID(full[0]!.id);
      }
    } catch (e) {
      setListErr(e instanceof Error ? e.message : "Could not load help articles");
    } finally {
      setLoadingList(false);
    }
  }, [token, q, localeFilter, statusFilter, selectedID]);

  const loadSelected = useCallback(async () => {
    if (!token || !selectedID) {
      setArticle(null);
      setAssignments([]);
      return;
    }
    setLoadingDetail(true);
    setDetailErr(null);
    try {
      const [a, asn] = await Promise.all([adminHelpGetArticle(token, selectedID), adminHelpListAssignments(token, selectedID)]);
      setArticle(a);
      setAssignments(asn);
    } catch (e) {
      setDetailErr(e instanceof Error ? e.message : "Could not load article details");
    } finally {
      setLoadingDetail(false);
    }
  }, [token, selectedID]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    void loadSelected();
  }, [loadSelected]);

  const canSave = useMemo(() => {
    if (!article) return false;
    return article.slug.trim() !== "" && article.title.trim() !== "";
  }, [article]);

  const pageMatches = useMemo(() => {
    const qv = pageFinder.trim().toLowerCase();
    if (!qv) return PAGE_CATALOG.slice(0, 8);
    return PAGE_CATALOG.filter((x) => {
      const fullUrl = `https://mnemoniqa.com/dashboard${x.samplePath === "/" ? "" : x.samplePath}`.toLowerCase();
      return (
        x.title.toLowerCase().includes(qv) ||
        x.pattern.toLowerCase().includes(qv) ||
        x.samplePath.toLowerCase().includes(qv) ||
        x.keywords.toLowerCase().includes(qv) ||
        fullUrl.includes(qv)
      );
    }).slice(0, 12);
  }, [pageFinder]);

  const createArticle = async () => {
    if (!token) return;
    const slug = createSlug.trim().toLowerCase();
    const title = createTitle.trim();
    if (!slug || !title) return;
    try {
      const id = await adminHelpCreateArticle(token, {
        slug,
        title,
        locale: createLocale,
        status: "draft",
        content_html: `<h2>${title}</h2><p>Write help text here.</p>`,
      });
      setCreateSlug("");
      setCreateTitle("");
      await loadList();
      setSelectedID(id);
    } catch (e) {
      setListErr(e instanceof Error ? e.message : "Could not create article");
    }
  };

  const saveArticle = async () => {
    if (!token || !article || !canSave) return;
    setSaving(true);
    setDetailErr(null);
    try {
      await adminHelpPatchArticle(token, article.id, {
        slug: article.slug,
        title: article.title,
        locale: article.locale,
        status: article.status,
        content_html: article.content_html,
      });
      await loadList();
      await loadSelected();
    } catch (e) {
      setDetailErr(e instanceof Error ? e.message : "Could not save article");
    } finally {
      setSaving(false);
    }
  };

  const createAssignment = async () => {
    if (!token || !article) return;
    setAssignBusy(true);
    try {
      await adminHelpCreateAssignment(token, article.id, {
        match_type: newMatchType,
        route_pattern: newPattern,
        audience: newAudience,
        priority: Number.isFinite(newPriority) ? newPriority : 0,
        enabled: newEnabled,
      });
      setNewPattern("/");
      await loadSelected();
    } catch (e) {
      setDetailErr(e instanceof Error ? e.message : "Could not create assignment");
    } finally {
      setAssignBusy(false);
    }
  };

  const removeArticle = async () => {
    if (!token || !article) return;
    if (!window.confirm("Delete this help article?")) return;
    try {
      await adminHelpDeleteArticle(token, article.id);
      setSelectedID("");
      await loadList();
    } catch (e) {
      setDetailErr(e instanceof Error ? e.message : "Could not delete article");
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[320px_minmax(0,1fr)]">
      <section className="rounded-[12px] border border-border bg-bg p-4">
        <div className="mb-3 text-[12px] font-medium uppercase tracking-[0.08em] text-subtle">Help articles</div>
        <div className="space-y-2">
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by slug or title"
            className="w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px] focus:outline-none"
          />
          <div className="grid grid-cols-2 gap-2">
            <select
              value={statusFilter}
              onChange={(e) => setStatusFilter(e.target.value)}
              className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
            >
              <option value="">All status</option>
              <option value="draft">Draft</option>
              <option value="published">Published</option>
              <option value="archived">Archived</option>
            </select>
            <select
              value={localeFilter}
              onChange={(e) => setLocaleFilter(e.target.value)}
              className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
            >
              <option value="">All locales</option>
              <option value="en">EN</option>
              <option value="ru">RU</option>
            </select>
          </div>
          <button
            type="button"
            onClick={() => void loadList()}
            className="w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px] hover:bg-bg2"
          >
            Refresh
          </button>
        </div>

        <div className="mt-4 max-h-[420px] space-y-1 overflow-y-auto">
          {loadingList ? <div className="text-[12px] text-muted">Loading…</div> : null}
          {listErr ? <div className="text-[12px] text-error">{listErr}</div> : null}
          {list.map((row) => (
            <button
              key={row.id}
              type="button"
              onClick={() => setSelectedID(row.id)}
              className={`w-full rounded-lg border px-3 py-2 text-left ${
                selectedID === row.id ? "border-accent bg-accent-bg" : "border-border hover:bg-bg2"
              }`}
            >
              <div className="truncate text-[12px] font-medium text-ink">{row.title}</div>
              <div className="mt-0.5 truncate text-[11px] text-subtle">
                {row.slug} · {row.locale.toUpperCase()} · {row.status}
              </div>
            </button>
          ))}
        </div>

        <div className="mt-4 border-t border-border pt-4">
          <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.08em] text-subtle">Find page</div>
          <input
            value={pageFinder}
            onChange={(e) => setPageFinder(e.target.value)}
            placeholder="By title, path, or full URL"
            className="w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px]"
          />
          <div className="mt-2 max-h-44 space-y-1 overflow-y-auto rounded-lg border border-border bg-bg2/40 p-2">
            {pageMatches.map((p) => (
              <button
                key={`${p.pattern}-${p.title}`}
                type="button"
                className="w-full rounded-md border border-border bg-bg px-2 py-1.5 text-left hover:bg-bg2"
                onClick={() => {
                  setNewPattern(p.pattern);
                  setNewMatchType(p.pattern.includes(":") ? "template" : "exact");
                  setResolvePath(p.samplePath);
                  if (p.pattern.startsWith("/superadmin")) {
                    setNewAudience("superadmin");
                    setResolveAudience("superadmin");
                  } else {
                    setNewAudience("user");
                    setResolveAudience("user");
                  }
                }}
              >
                <div className="text-[12px] font-medium text-ink">{p.title}</div>
                <div className="text-[11px] text-subtle">{p.pattern}</div>
              </button>
            ))}
            {pageMatches.length === 0 ? <div className="text-[11px] text-subtle">No page match.</div> : null}
          </div>
        </div>

        <div className="mt-4 border-t border-border pt-4">
          <div className="mb-2 text-[11px] font-medium uppercase tracking-[0.08em] text-subtle">Create new</div>
          <div className="space-y-2">
            <input
              value={createSlug}
              onChange={(e) => setCreateSlug(e.target.value)}
              placeholder="slug e.g. files-overview"
              className="w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px]"
            />
            <input
              value={createTitle}
              onChange={(e) => setCreateTitle(e.target.value)}
              placeholder="Title"
              className="w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px]"
            />
            <div className="flex items-center gap-2">
              <select
                value={createLocale}
                onChange={(e) => setCreateLocale((e.target.value as "en" | "ru") ?? "en")}
                className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
              >
                <option value="en">EN</option>
                <option value="ru">RU</option>
              </select>
              <button type="button" onClick={() => void createArticle()} className="rounded-lg bg-ink px-3 py-2 text-[12px] text-bg">
                Create
              </button>
            </div>
          </div>
        </div>
      </section>

      <section className="rounded-[12px] border border-border bg-bg p-5">
        {loadingDetail ? <div className="text-[12px] text-muted">Loading article…</div> : null}
        {detailErr ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-[12px] text-error">{detailErr}</div> : null}
        {!loadingDetail && !article ? (
          <div className="text-[13px] text-muted">Select a help article from the left list.</div>
        ) : null}
        {article ? (
          <>
            <div className="grid gap-2 md:grid-cols-4">
              <input
                value={article.slug}
                onChange={(e) => setArticle((prev) => (prev ? { ...prev, slug: e.target.value } : prev))}
                className="rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px] md:col-span-2"
                placeholder="slug"
              />
              <select
                value={article.locale}
                onChange={(e) => setArticle((prev) => (prev ? { ...prev, locale: e.target.value } : prev))}
                className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
              >
                <option value="en">EN</option>
                <option value="ru">RU</option>
              </select>
              <select
                value={article.status}
                onChange={(e) =>
                  setArticle((prev) => (prev ? { ...prev, status: e.target.value as AdminHelpStatus } : prev))
                }
                className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
              >
                <option value="draft">Draft</option>
                <option value="published">Published</option>
                <option value="archived">Archived</option>
              </select>
            </div>
            <input
              value={article.title}
              onChange={(e) => setArticle((prev) => (prev ? { ...prev, title: e.target.value } : prev))}
              className="mt-2 w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[13px]"
              placeholder="Article title"
            />

            <div className="mt-3">
              <HtmlEditor
                value={article.content_html}
                onChange={(next) => setArticle((prev) => (prev ? { ...prev, content_html: next } : prev))}
                onUploadImage={async (file) => {
                  const out = await adminHelpUploadAsset(token, file);
                  return out.url;
                }}
              />
            </div>

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                disabled={!canSave || saving}
                onClick={() => void saveArticle()}
                className="rounded-lg bg-ink px-4 py-2 text-[12px] text-bg disabled:opacity-50"
              >
                {saving ? "Saving…" : "Save article"}
              </button>
              <button
                type="button"
                onClick={() => void removeArticle()}
                className="rounded-lg border border-error-border bg-error-bg px-4 py-2 text-[12px] text-error"
              >
                Delete article
              </button>
            </div>

            <div className="mt-6 border-t border-border pt-4">
              <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-subtle">Assignments</div>
              <div className="mt-3 grid gap-2 md:grid-cols-6">
                <select
                  value={newMatchType}
                  onChange={(e) => setNewMatchType(e.target.value as AdminHelpMatchType)}
                  className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
                >
                  <option value="exact">exact</option>
                  <option value="template">template</option>
                  <option value="prefix">prefix</option>
                  <option value="global">global</option>
                </select>
                <input
                  value={newPattern}
                  onChange={(e) => setNewPattern(e.target.value)}
                  className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px] md:col-span-2"
                  placeholder="/instances/:id"
                />
                <select
                  value={newAudience}
                  onChange={(e) => setNewAudience(e.target.value as AdminHelpAudience)}
                  className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
                >
                  <option value="both">both</option>
                  <option value="user">user</option>
                  <option value="superadmin">superadmin</option>
                </select>
                <input
                  type="number"
                  value={newPriority}
                  onChange={(e) => setNewPriority(Number(e.target.value))}
                  className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
                />
                <label className="flex items-center gap-2 rounded-lg border border-border2 px-2 py-2 text-[12px]">
                  <input type="checkbox" checked={newEnabled} onChange={(e) => setNewEnabled(e.target.checked)} />
                  enabled
                </label>
              </div>
              <button
                type="button"
                disabled={assignBusy}
                onClick={() => void createAssignment()}
                className="mt-2 rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px] hover:bg-bg2 disabled:opacity-50"
              >
                Add assignment
              </button>

              <div className="mt-3 space-y-2">
                {assignments.map((asn) => (
                  <div key={asn.id} className="rounded-lg border border-border p-3">
                    <div className="grid gap-2 md:grid-cols-6">
                      <select
                        value={asn.match_type}
                        onChange={(e) =>
                          setAssignments((prev) =>
                            prev.map((x) => (x.id === asn.id ? { ...x, match_type: e.target.value as AdminHelpMatchType } : x)),
                          )
                        }
                        className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
                      >
                        <option value="exact">exact</option>
                        <option value="template">template</option>
                        <option value="prefix">prefix</option>
                        <option value="global">global</option>
                      </select>
                      <input
                        value={asn.route_pattern}
                        onChange={(e) =>
                          setAssignments((prev) => prev.map((x) => (x.id === asn.id ? { ...x, route_pattern: e.target.value } : x)))
                        }
                        className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px] md:col-span-2"
                      />
                      <select
                        value={asn.audience}
                        onChange={(e) =>
                          setAssignments((prev) =>
                            prev.map((x) => (x.id === asn.id ? { ...x, audience: e.target.value as AdminHelpAudience } : x)),
                          )
                        }
                        className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
                      >
                        <option value="both">both</option>
                        <option value="user">user</option>
                        <option value="superadmin">superadmin</option>
                      </select>
                      <input
                        type="number"
                        value={asn.priority}
                        onChange={(e) =>
                          setAssignments((prev) => prev.map((x) => (x.id === asn.id ? { ...x, priority: Number(e.target.value) } : x)))
                        }
                        className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
                      />
                      <label className="flex items-center gap-2 rounded-lg border border-border2 px-2 py-2 text-[12px]">
                        <input
                          type="checkbox"
                          checked={asn.enabled}
                          onChange={(e) =>
                            setAssignments((prev) => prev.map((x) => (x.id === asn.id ? { ...x, enabled: e.target.checked } : x)))
                          }
                        />
                        enabled
                      </label>
                    </div>
                    <div className="mt-2 flex gap-2">
                      <button
                        type="button"
                        onClick={async () => {
                          await adminHelpPatchAssignment(token, asn.id, {
                            match_type: asn.match_type,
                            route_pattern: asn.route_pattern,
                            audience: asn.audience,
                            priority: asn.priority,
                            enabled: asn.enabled,
                          });
                          await loadSelected();
                        }}
                        className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px]"
                      >
                        Save
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          if (!window.confirm("Delete assignment?")) return;
                          await adminHelpDeleteAssignment(token, asn.id);
                          await loadSelected();
                        }}
                        className="rounded-lg border border-error-border bg-error-bg px-3 py-1.5 text-[12px] text-error"
                      >
                        Delete
                      </button>
                    </div>
                  </div>
                ))}
                {assignments.length === 0 ? <div className="text-[12px] text-muted">No assignment rules yet.</div> : null}
              </div>
            </div>

            <div className="mt-6 border-t border-border pt-4">
              <div className="text-[12px] font-medium uppercase tracking-[0.08em] text-subtle">Resolver preview</div>
              <div className="mt-2 grid gap-2 md:grid-cols-5">
                <input
                  value={resolvePath}
                  onChange={(e) => setResolvePath(e.target.value)}
                  className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px] md:col-span-2"
                  placeholder="/instances/123"
                />
                <select
                  value={resolveAudience}
                  onChange={(e) => setResolveAudience((e.target.value as "user" | "superadmin") ?? "user")}
                  className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
                >
                  <option value="user">user</option>
                  <option value="superadmin">superadmin</option>
                </select>
                <select
                  value={resolveLocale}
                  onChange={(e) => setResolveLocale(e.target.value)}
                  className="rounded-lg border border-border2 bg-bg px-2 py-2 text-[12px]"
                >
                  <option value="en">en</option>
                  <option value="ru">ru</option>
                </select>
                <button
                  type="button"
                  onClick={async () => {
                    const out = await adminHelpResolve(token, {
                      path: resolvePath,
                      audience: resolveAudience,
                      locale: resolveLocale,
                      include_drafts: true,
                    });
                    setResolveResult(out.found ? `${out.title} (${out.slug})` : "No matching article");
                  }}
                  className="rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px]"
                >
                  Resolve
                </button>
              </div>
              {resolveResult ? <div className="mt-2 text-[12px] text-muted">{resolveResult}</div> : null}
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
