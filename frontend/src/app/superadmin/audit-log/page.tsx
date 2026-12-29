"use client";

import { useCallback, useEffect, useState } from "react";

import { adminAuditList, type AdminAuditRowDTO } from "@/lib/admin-api";
import { getToken } from "@/lib/token";

export default function SuperadminAuditLogPage() {
  const token = getToken() ?? "";
  const [rows, setRows] = useState<AdminAuditRowDTO[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setRows(await adminAuditList(token, 200));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto w-full max-w-[1500px] text-[13px]">
      <div className="mb-4 flex justify-between">
        <p className="text-muted">Immutable log of privileged admin actions.</p>
        <button type="button" onClick={() => void load()} className="rounded-lg border border-border2 px-3 py-1.5 text-[12px] hover:bg-bg2">
          Refresh
        </button>
      </div>
      {err ? <div className="mb-3 text-error">{err}</div> : null}
      <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="border-b border-border bg-bg2 text-[10px] uppercase text-subtle">
              <th className="px-4 py-2">ID</th>
              <th className="px-4 py-2">Time</th>
              <th className="px-4 py-2">Action</th>
              <th className="px-4 py-2">Admin</th>
              <th className="px-4 py-2">Target</th>
              <th className="px-4 py-2">Details</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/80 align-top">
                <td className="px-4 py-2 font-mono text-[10px] text-subtle">{r.id}</td>
                <td className="whitespace-nowrap px-4 py-2 text-muted">{r.created_at}</td>
                <td className="px-4 py-2 font-medium">{r.action}</td>
                <td className="px-4 py-2 font-mono text-[10px] text-muted">{r.admin_user_id ?? "—"}</td>
                <td className="px-4 py-2 font-mono text-[10px] text-muted">{r.target_user_id ?? "—"}</td>
                <td className="max-w-[280px] px-4 py-2 font-mono text-[10px] text-subtle">
                  <pre className="whitespace-pre-wrap break-all">{JSON.stringify(r.details ?? {}, null, 0)}</pre>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="py-8 text-center text-muted">No entries.</p> : null}
      </div>
    </div>
  );
}
