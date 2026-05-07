import Link from "next/link";
import type { ReactNode } from "react";

function KpiCard(props: {
  accentClass: string;
  label: string;
  value: string;
  delta: ReactNode;
  sub?: string;
  barWidth?: number;
  barColor?: string;
}) {
  const { accentClass, label, value, delta, sub, barWidth = 0, barColor = "#2563eb" } = props;
  return (
    <div className={`relative overflow-hidden rounded-[12px] border border-border bg-bg px-4 py-3.5 before:absolute before:left-0 before:right-0 before:top-0 before:h-[3px] ${accentClass}`}>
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
  return (
    <div className="mx-auto max-w-6xl">
      <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-4">
        <KpiCard
          accentClass="before:bg-[#2563eb]"
          label="MRR"
          value="—"
          delta={<span>Connect billing analytics API</span>}
          barWidth={8}
        />
        <KpiCard
          accentClass="before:bg-[#16a34a]"
          label="Active users"
          value="—"
          delta={<span className="text-[#16a34a]">Live counts after admin users endpoint</span>}
          barWidth={12}
          barColor="#16a34a"
        />
        <KpiCard
          accentClass="before:bg-[#d97706]"
          label="Churn rate"
          value="—"
          delta={<span>Target: under 3%</span>}
          sub="Needs subscription history + cohorts"
          barWidth={15}
          barColor="#d97706"
        />
        <KpiCard
          accentClass="before:bg-[#2563eb]"
          label="LLM margin"
          value="—"
          delta={<span>usage_log cost vs. plan revenue</span>}
          sub="OpenRouter spend vs. tokens billed"
          barWidth={20}
        />
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="flex items-center gap-2 text-[12px] font-medium text-muted">
              MRR — last 12 months
            </span>
            <button type="button" disabled className="rounded border border-border2 bg-transparent px-2.5 py-1 text-[11px] text-muted opacity-50">
              Export CSV
            </button>
          </div>
          <div className="flex h-[120px] items-end gap-1 px-4 pb-2 pt-3">
            {["Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec", "Jan", "Feb", "Mar", "Apr", "May"].map((_, i) => (
              <div
                key={i}
                className="min-w-1 flex-1 rounded-t-sm bg-[#3b82f6]/85"
                style={{ height: `${18 + ((i * 7) % 65)}%` }}
              />
            ))}
          </div>
          <div className="flex justify-between px-4 pb-3 text-[9px] text-subtle">
            <span>Jun</span>
            <span>May</span>
          </div>
        </div>

        <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-[12px] font-medium text-muted">
              Active alerts{" "}
              <span className="rounded-full bg-error-bg px-1.5 py-px text-[10px] font-medium text-error">0</span>
            </span>
            <Link href="/superadmin/alerts" className="rounded border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2">
              View all
            </Link>
          </div>
          <p className="px-4 py-6 text-center text-[13px] text-muted">No alerts yet — wire threshold &amp; worker jobs.</p>
        </div>
      </div>

      <div className="mt-3 grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-[12px] font-medium text-muted">Recent signups</span>
            <Link href="/superadmin/users" className="rounded border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2">
              All users →
            </Link>
          </div>
          <p className="px-4 py-8 text-center text-[13px] text-muted">User list &amp; search — next backend milestone.</p>
        </div>

        <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
          <div className="flex items-center justify-between border-b border-border px-4 py-3">
            <span className="text-[12px] font-medium text-muted">LLM costs</span>
            <Link href="/superadmin/llm-costs" className="rounded border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2">
              Details →
            </Link>
          </div>
          <p className="px-4 py-8 text-center text-[13px] text-muted">Model &amp; operation breakdown from usage_log.</p>
        </div>
      </div>
    </div>
  );
}
