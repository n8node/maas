"use client";

import { useCallback, useEffect, useState } from "react";

import { adminAlerts, type AdminAlertDTO } from "@/lib/admin-api";
import { getToken } from "@/lib/token";

export default function SuperadminAlertsPage() {
  const token = getToken() ?? "";
  const [rows, setRows] = useState<AdminAlertDTO[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setRows(await adminAlerts(token));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto w-full max-w-[1100px] text-[13px]">
      <div className="mb-4 flex items-center justify-between">
        <p className="text-muted">Token exhaustion and subscription end warnings from live data.</p>
        <button type="button" onClick={() => void load()} className="rounded-lg border border-border2 px-3 py-1.5 text-[12px] hover:bg-bg2">
          Refresh
        </button>
      </div>
      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}
      <ul className="space-y-2">
        {rows.map((a, i) => (
          <li
            key={`${a.user_id}-${a.type}-${i}`}
            className={`rounded-[12px] border px-4 py-3 ${
              a.severity === "error" ? "border-error-border bg-error-bg" : "border-[#faeeda] bg-[#faeeda]/40"
            }`}
          >
            <div className="font-medium text-ink">{a.message ?? a.type}</div>
            <div className="mt-1 text-[12px] text-muted">
              {a.user_email}
              {a.period_end ? ` · period end ${a.period_end}` : ""}
            </div>
            <div className="mt-1 text-[10px] uppercase text-subtle">{a.type}</div>
          </li>
        ))}
      </ul>
      {rows.length === 0 && !err ? <p className="text-center text-muted">No active alerts.</p> : null}
    </div>
  );
}
