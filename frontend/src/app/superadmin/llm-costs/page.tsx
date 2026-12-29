"use client";

import { useCallback, useEffect, useState } from "react";

import { adminOverview, type AdminOverviewDTO } from "@/lib/admin-api";
import { formatTokens } from "@/lib/format";
import { getToken } from "@/lib/token";

export default function SuperadminLlmCostsPage() {
  const token = getToken() ?? "";
  const [ov, setOv] = useState<AdminOverviewDTO | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setOv(await adminOverview(token));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto w-full max-w-[1280px] text-[13px]">
      <p className="mb-4 text-muted">
        Token usage by memory type for the last 30 days (from <code className="font-mono text-[11px]">usage_events</code>). Costs in
        currency require matching usage to model pricing.
      </p>
      {err ? <div className="mb-3 text-error">{err}</div> : null}
      {ov ? (
        <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
          <table className="w-full text-left text-[13px]">
            <thead>
              <tr className="border-b border-border bg-bg2 text-[10px] uppercase text-subtle">
                <th className="px-4 py-2.5">Memory type</th>
                <th className="px-4 py-2.5 text-right">Tokens (30d)</th>
              </tr>
            </thead>
            <tbody>
              {Object.entries(ov.usage_by_memory_type)
                .sort((a, b) => b[1] - a[1])
                .map(([k, v]) => (
                  <tr key={k} className="border-b border-border/80">
                    <td className="px-4 py-2">{k || "(empty)"}</td>
                    <td className="px-4 py-2 text-right tabular-nums text-muted">{formatTokens(Number(v))}</td>
                  </tr>
                ))}
            </tbody>
          </table>
          <div className="border-t border-border px-4 py-3 text-[12px] text-muted">
            Total events: {ov.usage_events_30d.toLocaleString()} · Total tokens: {formatTokens(Number(ov.usage_tokens_30d))}
          </div>
        </div>
      ) : (
        !err && <p>Loading…</p>
      )}
    </div>
  );
}
