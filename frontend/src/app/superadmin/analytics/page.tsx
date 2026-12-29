"use client";

import { useCallback, useEffect, useState } from "react";

import { adminAnalyticsFunnel, type AdminFunnelDTO } from "@/lib/admin-api";
import { getToken } from "@/lib/token";

export default function SuperadminAnalyticsPage() {
  const token = getToken() ?? "";
  const [f, setF] = useState<AdminFunnelDTO | null>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setF(await adminAnalyticsFunnel(token));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const pct = (a: number, b: number) => (b <= 0 ? 0 : Math.round((a / b) * 100));

  return (
    <div className="mx-auto w-full max-w-[1100px] text-[13px]">
      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}
      {f ? (
        <div className="space-y-4">
          <div className="rounded-[12px] border border-border bg-bg p-5">
            <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Activation funnel</h2>
            <div className="mt-4 space-y-3">
              <Row label="Registered users" value={f.registered_users} max={f.registered_users} />
              <Row label="Created at least one instance" value={f.users_with_instance} max={f.registered_users} sub={`${pct(f.users_with_instance, f.registered_users)}% of registered`} />
              <Row label="Has usage events" value={f.users_with_usage} max={f.registered_users} sub={`${pct(f.users_with_usage, f.registered_users)}% of registered`} />
            </div>
          </div>
        </div>
      ) : (
        !err && <p className="text-muted">Loading…</p>
      )}
    </div>
  );
}

function Row({ label, value, max, sub }: { label: string; value: number; max: number; sub?: string }) {
  const w = max > 0 ? Math.min(100, Math.round((value / max) * 100)) : 0;
  return (
    <div>
      <div className="flex justify-between text-[13px]">
        <span className="text-ink">{label}</span>
        <span className="tabular-nums text-muted">{value.toLocaleString()}</span>
      </div>
      {sub ? <div className="text-[11px] text-subtle">{sub}</div> : null}
      <div className="mt-1 h-1.5 rounded bg-bg2">
        <div className="h-full rounded bg-[#185fa5]" style={{ width: `${w}%` }} />
      </div>
    </div>
  );
}
