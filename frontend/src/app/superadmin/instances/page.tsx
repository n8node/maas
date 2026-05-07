"use client";

import { useCallback, useEffect, useState } from "react";

import Link from "next/link";

import { adminInstancePatchStatus, adminInstancesList, type AdminInstanceRowDTO } from "@/lib/admin-api";
import { getToken } from "@/lib/token";

const STATUSES = ["active", "paused", "archived"];

export default function SuperadminInstancesPage() {
  const token = getToken() ?? "";
  const [rows, setRows] = useState<AdminInstanceRowDTO[]>([]);
  const [q, setQ] = useState("");
  const [mem, setMem] = useState("");
  const [st, setSt] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setRows(
        await adminInstancesList(token, {
          q: q.trim() || undefined,
          memory_type: mem || undefined,
          status: st || undefined,
          limit: 100,
        }),
      );
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token, q, mem, st]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="mx-auto max-w-6xl text-[13px]">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name, email, id"
          className="h-9 w-[220px] rounded-lg border border-border2 px-3"
        />
        <input value={mem} onChange={(e) => setMem(e.target.value)} placeholder="memory_type" className="h-9 w-[120px] rounded-lg border border-border2 px-3" />
        <select value={st} onChange={(e) => setSt(e.target.value)} className="h-9 rounded-lg border border-border2 px-2">
          <option value="">any status</option>
          {STATUSES.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <button type="button" onClick={() => void load()} className="h-9 rounded-lg bg-ink px-4 text-[12px] text-bg">
          Refresh
        </button>
      </div>
      {err ? <div className="mb-3 text-error">{err}</div> : null}
      <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="border-b border-border bg-bg2 text-[10px] uppercase text-subtle">
              <th className="px-4 py-2">Instance</th>
              <th className="px-4 py-2">Type</th>
              <th className="px-4 py-2">Owner</th>
              <th className="px-4 py-2">Status</th>
              <th className="px-4 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/80">
                <td className="px-4 py-2">
                  <Link href={`/instances/${r.id}`} className="font-medium text-[#185fa5] hover:underline">
                    {r.name}
                  </Link>
                  <div className="font-mono text-[10px] text-subtle">{r.id}</div>
                </td>
                <td className="px-4 py-2">{r.memory_type}</td>
                <td className="px-4 py-2 text-muted">{r.user_email}</td>
                <td className="px-4 py-2">{r.status}</td>
                <td className="px-4 py-2 text-right">
                  <select
                    defaultValue=""
                    className="rounded border border-border2 py-1 text-[11px]"
                    onChange={(e) => {
                      const v = e.target.value;
                      e.target.value = "";
                      if (!v) return;
                      adminInstancePatchStatus(token, r.id, v).then(load).catch((er) => setErr(String(er)));
                    }}
                  >
                    <option value="">Set status…</option>
                    {STATUSES.map((s) => (
                      <option key={s} value={s}>
                        {s}
                      </option>
                    ))}
                  </select>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="py-8 text-center text-muted">No instances.</p> : null}
      </div>
    </div>
  );
}
