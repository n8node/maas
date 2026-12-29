"use client";

import { useCallback, useEffect, useState } from "react";

import { adminDownloadUsageCsv, adminOverview, type AdminOverviewDTO } from "@/lib/admin-api";
import { formatTokens } from "@/lib/format";
import { getToken } from "@/lib/token";

export default function SuperadminTokensPage() {
  const token = getToken() ?? "";
  const [ov, setOv] = useState<AdminOverviewDTO | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [downloading, setDownloading] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!token) return;
    try {
      setOv(await adminOverview(token));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  async function download() {
    if (!token) return;
    setDownloading(true);
    setErr(null);
    try {
      const blob = await adminDownloadUsageCsv(token);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = `usage-export-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Download failed");
    } finally {
      setDownloading(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] text-[13px]">
      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}

      <div className="rounded-[12px] border border-border bg-bg p-5">
        <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Export usage (CSV)</h2>
        <p className="mt-2 text-muted">
          Aggregated tokens and events by day, memory type, and operation for the last 90 days.
        </p>
        <button
          type="button"
          disabled={downloading || !token}
          onClick={() => void download()}
          className="mt-4 rounded-lg bg-ink px-5 py-2 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
        >
          {downloading ? "Preparing…" : "Download export.csv"}
        </button>
      </div>

      <div className="mt-4 rounded-[12px] border border-border bg-bg p-5">
        <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Last 30 days (summary)</h2>
        <button type="button" onClick={() => void loadOverview()} className="mt-2 text-[12px] text-[#185fa5] underline">
          Refresh summary
        </button>
        {ov ? (
          <ul className="mt-3 space-y-1 text-[12px] text-muted">
            <li>
              Tokens: <span className="font-medium text-ink">{formatTokens(Number(ov.usage_tokens_30d))}</span>
            </li>
            <li>
              Events: <span className="font-medium text-ink">{ov.usage_events_30d.toLocaleString()}</span>
            </li>
          </ul>
        ) : null}
      </div>
    </div>
  );
}
