"use client";

import clsx from "clsx";
import { useEffect, useMemo, useState } from "react";

import { resolvePageHelp, type PageHelpResolvedDTO } from "@/lib/api";
import { getToken } from "@/lib/token";

type Props = {
  open: boolean;
  path: string;
  onClose: () => void;
};

export function PageHelpDrawer({ open, path, onClose }: Props) {
  const token = getToken() ?? "";
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolved, setResolved] = useState<PageHelpResolvedDTO | null>(null);

  const normalizedPath = useMemo(() => {
    const p = (path ?? "").trim();
    return p === "" ? "/" : p;
  }, [path]);

  useEffect(() => {
    if (!open || !token) return;
    let canceled = false;
    setLoading(true);
    setError(null);
    resolvePageHelp(token, normalizedPath)
      .then((data) => {
        if (!canceled) setResolved(data);
      })
      .catch((e) => {
        if (!canceled) {
          setResolved(null);
          setError(e instanceof Error ? e.message : "Could not load help");
        }
      })
      .finally(() => {
        if (!canceled) setLoading(false);
      });
    return () => {
      canceled = true;
    };
  }, [open, normalizedPath, token]);

  return (
    <>
      <div
        className={clsx(
          "fixed inset-0 z-[90] bg-[rgba(0,0,0,0.16)] transition-opacity",
          open ? "pointer-events-auto opacity-100" : "pointer-events-none opacity-0",
        )}
        onClick={onClose}
      />
      <aside
        className={clsx(
          "fixed right-0 top-0 z-[91] flex h-screen w-[775px] max-w-[92vw] flex-col border-l border-border bg-bg transition-transform duration-200 ease-out",
          open ? "translate-x-0" : "translate-x-full",
        )}
        aria-label="Page help"
      >
        <div
          className={clsx(
            "flex items-start gap-2 border-b border-border px-5 py-4 transition-all duration-200 ease-out",
            open ? "translate-y-0 opacity-100" : "translate-y-1 opacity-0",
          )}
        >
          <div className="min-w-0 flex-1">
            <div className="text-[15px] font-medium text-ink">Page guide</div>
            <div className="mt-1 text-[11px] text-subtle">{normalizedPath}</div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md border border-border2 bg-bg px-2.5 py-1 text-[11px] text-muted hover:bg-bg2 hover:text-ink"
          >
            Close
          </button>
        </div>
        <div
          className={clsx(
            "min-h-0 flex-1 overflow-y-auto px-6 py-5 transition-all duration-200 ease-out",
            open ? "translate-y-0 opacity-100 delay-75" : "translate-y-1 opacity-0",
          )}
        >
          {loading ? <p className="text-[13px] text-muted">Loading help…</p> : null}
          {!loading && error ? (
            <div className="rounded-lg border border-error-border bg-error-bg px-3 py-2 text-[12px] text-error">{error}</div>
          ) : null}
          {!loading && !error && resolved?.found && resolved.article ? (
            <article>
              <h2 className="text-[18px] font-medium text-ink">{resolved.article.title}</h2>
              <div
                className="prose prose-sm mt-4 max-w-none text-[13px] leading-relaxed text-ink"
                dangerouslySetInnerHTML={{ __html: resolved.article.content_html }}
              />
            </article>
          ) : null}
          {!loading && !error && (!resolved || !resolved.found) ? (
            <div className="rounded-lg border border-border bg-bg2 px-4 py-3 text-[12px] text-muted">
              No help article assigned for this page yet.
            </div>
          ) : null}
        </div>
      </aside>
    </>
  );
}
