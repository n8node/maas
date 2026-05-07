"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useCallback, useEffect, useState } from "react";

import { adminAlerts, adminOverview, type AdminAlertDTO, type AdminOverviewDTO } from "@/lib/admin-api";
import { formatRub, formatTokens } from "@/lib/format";
import { getToken } from "@/lib/token";

function KpiCard(props: {
  accentClass: string;
  label: string;
  value: string;
  delta: ReactNode;
  sub?: string;
  barWidth?: number;
  barColor?: string;
}) {
  const { accentClass, label, value, delta, sub, barWidth = 0, barColor = "#185fa5" } = props;
  return (
    <div
      className={`relative overflow-hidden rounded-[12px] border border-border bg-bg px-4 py-3.5 before:absolute before:left-0 before:right-0 before:top-0 before:h-[3px] ${accentClass}`}
    >
      <div className="text-[10px] font-medium uppercase tracking-[0.07em] text-subtle">{label}</div>
      <div className="mt-1.5 text-2xl font-medium tracking-tight text-ink">{value}</div>
      <div className="mt-1 flex items-center gap-1 text-[11px] text-subtle">{delta}</div>
      {sub ? <div className="mt-1.5 text-[10px] text-subtle">{sub}</div> : null}
      <div className="mt-2 h-1 rounded-sm bg-bg2">
        <div className="h-full rounded-sm" style={{ width: `${barWidth}%`, backgroundColor: barColor }} />
      </div>
    </div>
  );
}

export default function SuperadminDashboardPage() {
  const token = getToken() ?? "";
  const [ov, setOv] = useState<AdminOverviewDTO | null>(null);
  const [alerts, setAlerts] = useState<AdminAlertDTO[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    setErr(null);
    try {
      const [o, a] = await Promise.all([adminOverview(token), adminAlerts(token)]);
      setOv(o);
      setAlerts(a);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Load failed");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  const mrrVal = ov ? formatRub(ov.mrr_rub) : "—";
  const payers = ov ? String(ov.paying_subscribers) : "—";
  const users = ov ? String(ov.users_total) : "—";
  const tok30 = ov ? formatTokens(Number(ov.usage_tokens_30d)) : "—";

  return (
    <div className="mx-auto max-w-6xl">
      {err ? (
        <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-[13px] text-error">{err}</div>
      ) : null}

      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          accentClass="before:bg-[#185fa5]"
          label="MRR (RUB)"
          value={mrrVal}
          delta={<span>Paying subscriptions (monthly price sum)</span>}
          barWidth={ov && ov.mrr_rub > 0 ? Math.min(100, 20 + (ov.mrr_rub % 60)) : 8}
        />
        <KpiCard
          accentClass="before:bg-[#3b6d11]"
          label="Paying subscribers"
          value={payers}
          delta={<span className="text-[#3b6d11]">Users on a paid plan</span>}
          barWidth={12}
          barColor="#3b6d11"
        />
        <KpiCard
          accentClass="before:bg-[#854f0b]"
          label="Registered users"
          value={users}
          delta={<span>All accounts</span>}
          sub={`Instances: ${ov?.instances_total ?? "—"} · Agents: ${ov?.agents_total ?? "—"}`}
          barWidth={15}
          barColor="#854f0b"
        />
        <KpiCard
          accentClass="before:bg-[#534ab7]"
          label="Tokens (30d)"
          value={tok30}
          delta={<span>{ov ? `${ov.usage_events_30d.toLocaleString()} usage events` : "—"}</span>}
          sub="Aggregate from usage_events"
          barWidth={20}
          barColor="#534ab7"
        />
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="flex items-center gap-2 text-[12px] font-medium text-muted">Usage by memory type (30d)</span>
            <Link
              href="/superadmin/llm-costs"
              className="rounded border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2"
            >
              Details
            </Link>
          </div>
          <div className="max-h-[200px] overflow-auto px-4 py-3 text-[13px]">
            {ov && Object.keys(ov.usage_by_memory_type).length ? (
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b border-border text-[10px] font-medium uppercase tracking-wider text-subtle">
                    <th className="pb-2">Type</th>
                    <th className="pb-2 text-right">Tokens</th>
                  </tr>
                </thead>
                <tbody>
                  {Object.entries(ov.usage_by_memory_type)
                    .sort((a, b) => b[1] - a[1])
                    .map(([k, v]) => (
                      <tr key={k} className="border-b border-border/80">
                        <td className="py-2 text-ink">{k || "(empty)"}</td>
                        <td className="py-2 text-right tabular-nums text-muted">{formatTokens(Number(v))}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            ) : (
              <p className="text-muted">No usage in the last 30 days.</p>
            )}
          </div>
        </div>

        <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-[12px] font-medium text-muted">
              Active alerts{" "}
              <span className="rounded-full bg-error-bg px-1.5 py-px text-[10px] font-medium text-error">
                {alerts.length}
              </span>
            </span>
            <Link href="/superadmin/alerts" className="rounded border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2">
              View all
            </Link>
          </div>
          <div className="max-h-[220px] overflow-auto px-4 py-3 text-[13px]">
            {alerts.length === 0 ? (
              <p className="text-center text-muted">No threshold alerts right now.</p>
            ) : (
              <ul className="space-y-2">
                {alerts.slice(0, 8).map((a, i) => (
                  <li key={`${a.user_id}-${a.type}-${i}`} className="rounded-lg border border-border bg-bg2 px-3 py-2 text-[12px]">
                    <span className="font-medium text-ink">{a.message ?? a.type}</span>
                    {a.user_email ? <span className="ml-2 text-subtle">{a.user_email}</span> : null}
                  </li>
                ))}
              </ul>
            )}
          </div>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-[12px] font-medium text-muted">Operations</span>
            <Link href="/superadmin/users" className="rounded border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2">
              Users →
            </Link>
          </div>
          <div className="flex flex-col gap-2 px-4 py-4 text-[13px]">
            <Link href="/superadmin/tokens" className="text-[#185fa5] underline">
              Export usage CSV (90 days)
            </Link>
            <Link href="/superadmin/audit-log" className="text-[#185fa5] underline">
              Admin audit log
            </Link>
          </div>
        </div>

        <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-[12px] font-medium text-muted">LLM usage summary</span>
            <Link href="/superadmin/analytics" className="rounded border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2">
              Funnel →
            </Link>
          </div>
          <p className="px-4 py-6 text-[13px] text-muted">
            Token totals above reflect platform usage. Per-model cost breakdown requires additional billing integration.
          </p>
        </div>
      </div>
    </div>
  );
}
