"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { adminAgentsList, type AdminAgentRowDTO } from "@/lib/admin-api";
import { getToken } from "@/lib/token";

export default function SuperadminAgentsPage() {
  const token = getToken() ?? "";
  const [rows, setRows] = useState<AdminAgentRowDTO[]>([]);
  const [q, setQ] = useState("");
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setRows(await adminAgentsList(token, { q: q.trim() || undefined, limit: 100 }));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token, q]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 250);
    return () => clearTimeout(t);
  }, [load]);

  return (
    <div className="mx-auto w-full max-w-[1500px] text-[13px]">
      <div className="mb-4 flex gap-3">
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search name or email"
          className="h-9 w-[260px] rounded-lg border border-border2 px-3"
        />
        <button type="button" onClick={() => void load()} className="h-9 rounded-lg bg-ink px-4 text-[12px] text-bg">
          Refresh
        </button>
      </div>
      {err ? <div className="mb-3 text-error">{err}</div> : null}
      <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="border-b border-border bg-bg2 text-[10px] uppercase text-subtle">
              <th className="px-4 py-2">Agent</th>
              <th className="px-4 py-2">Owner</th>
              <th className="px-4 py-2">Status</th>
              <th className="px-4 py-2 text-right">Layers</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.id} className="border-b border-border/80">
                <td className="px-4 py-2">
                  <Link href={`/agents/${r.id}`} className="font-medium text-[#185fa5] hover:underline">
                    {r.name}
                  </Link>
                  <div className="font-mono text-[10px] text-subtle">{r.id}</div>
                </td>
                <td className="px-4 py-2 text-muted">{r.user_email}</td>
                <td className="px-4 py-2">{r.status}</td>
                <td className="px-4 py-2 text-right tabular-nums">{r.layer_count}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="py-8 text-center text-muted">No agents.</p> : null}
      </div>
    </div>
  );
}
