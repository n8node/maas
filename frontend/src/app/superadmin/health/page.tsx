"use client";

import { useCallback, useEffect, useState } from "react";

import { fetchPublicHealth } from "@/lib/admin-api";

export default function SuperadminHealthPage() {
  const [h, setH] = useState<{ status?: string; postgres?: string; version?: string } | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setH(await fetchPublicHealth());
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to reach /health");
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto max-w-xl text-[13px]">
      <button type="button" onClick={() => void load()} className="mb-4 rounded-lg border border-border2 px-3 py-1.5 text-[12px] hover:bg-bg2">
        Refresh
      </button>
      {err ? <div className="text-error">{err}</div> : null}
      {h ? (
        <div className="rounded-[12px] border border-border bg-bg p-5">
          <dl className="space-y-2">
            <div>
              <dt className="text-[10px] uppercase text-subtle">Status</dt>
              <dd className="font-medium">{h.status ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase text-subtle">PostgreSQL</dt>
              <dd className="font-medium">{h.postgres ?? "—"}</dd>
            </div>
            <div>
              <dt className="text-[10px] uppercase text-subtle">API version</dt>
              <dd className="font-mono text-[12px]">{h.version ?? "—"}</dd>
            </div>
          </dl>
        </div>
      ) : null}
    </div>
  );
}
