"use client";

import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import {
  adminImpersonate,
  adminUserDelete,
  adminUserGet,
  adminUserGrantTokens,
  adminUserPatchStatus,
  adminUserSetPassword,
  adminUserSetPlan,
  type AdminUserDetailDTO,
} from "@/lib/admin-api";
import { adminListPlans, type PlanDTO } from "@/lib/api";
import { formatKopecksAsRub, formatTokens } from "@/lib/format";
import { startImpersonationSession } from "@/lib/impersonation";
import { getToken } from "@/lib/token";

export default function SuperadminUserDetailPage() {
  const params = useParams();
  const router = useRouter();
  const id = String(params.id ?? "");
  const token = getToken() ?? "";

  const [data, setData] = useState<AdminUserDetailDTO | null>(null);
  const [plans, setPlans] = useState<PlanDTO[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token || !id) return;
    setErr(null);
    try {
      const [u, pl] = await Promise.all([adminUserGet(token, id), adminListPlans(token).catch(() => [])]);
      setData(u);
      setPlans(pl);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token, id]);

  useEffect(() => {
    void load();
  }, [load]);

  if (!id) return null;

  if (err && !data) {
    return (
      <div className="mx-auto w-full max-w-[1100px]">
        <Link href="/superadmin/users" className="text-[13px] text-[#185fa5] underline">
          ← Users
        </Link>
        <p className="mt-4 text-error">{err}</p>
      </div>
    );
  }

  if (!data) {
    return <p className="text-muted">Loading…</p>;
  }

  const planObj = data.billing?.plan as { name?: string; slug?: string } | undefined;

  return (
    <div className="mx-auto w-full max-w-[1280px] text-[13px]">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <Link href="/superadmin/users" className="text-[#185fa5] underline">
          ← Users
        </Link>
        <h1 className="text-[15px] font-medium text-ink">{data.email}</h1>
        <span
          className={
            data.status === "blocked"
              ? "rounded-md bg-error-bg px-2 py-px text-[11px] text-error"
              : "rounded-md bg-bg2 px-2 py-px text-[11px] text-muted"
          }
        >
          {data.status}
        </span>
        {data.role === "superadmin" ? (
          <span className="rounded-md bg-[#e6f1fb] px-2 py-px text-[11px] text-[#185fa5]">superadmin</span>
        ) : null}
      </div>

      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}

      <div className="grid gap-3 md:grid-cols-2">
        <div className="rounded-[12px] border border-border bg-bg p-4">
          <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Billing</h2>
          <p className="mt-2 text-muted">
            Tokens remaining:{" "}
            <span className="font-medium text-ink">{data.billing != null ? formatTokens(data.billing.tokens_remaining) : "—"}</span>
          </p>
          <p className="mt-1 text-muted">
            Plan:{" "}
            <span className="text-ink">
              {planObj?.name ?? "—"} {planObj?.slug ? `(${planObj.slug})` : ""}
            </span>
          </p>
        </div>

        <div className="rounded-[12px] border border-border bg-bg p-4">
          <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Quick actions</h2>
          <div className="mt-2 flex flex-wrap gap-2">
            <select
              disabled={data.role === "superadmin"}
              defaultValue=""
              onChange={(e) => {
                const slug = e.target.value;
                e.target.value = "";
                if (!slug || !token) return;
                adminUserSetPlan(token, id, slug).then(load).catch((e) => setErr(String(e)));
              }}
              className="rounded border border-border2 bg-bg py-1.5 pl-2 text-[12px]"
            >
              <option value="">Change plan…</option>
              {plans.map((p) => (
                <option key={p.id} value={p.slug}>
                  {p.slug}
                </option>
              ))}
            </select>
            <button
              type="button"
              className="rounded border border-border2 px-3 py-1.5 text-[12px] hover:bg-bg2"
              onClick={() => {
                adminUserPatchStatus(token, id, data.status === "blocked" ? "active" : "blocked")
                  .then(load)
                  .catch((e) => setErr(String(e)));
              }}
            >
              {data.status === "blocked" ? "Unblock" : "Block"}
            </button>
            <button
              type="button"
              disabled={data.role === "superadmin"}
              className="rounded bg-[#185fa5] px-3 py-1.5 text-[12px] text-white hover:opacity-90 disabled:opacity-50"
              onClick={() => {
                adminImpersonate(token, id)
                  .then((d) => {
                    startImpersonationSession(token, d.access_token, d.user_email);
                    router.push("/");
                  })
                  .catch((e) => setErr(String(e)));
              }}
            >
              Login as user
            </button>
            <button
              type="button"
              disabled={data.role === "superadmin"}
              className="rounded border border-error-border px-3 py-1.5 text-[12px] text-error hover:bg-error-bg disabled:opacity-50"
              onClick={() => {
                if (!confirm("Hard-delete this user?")) return;
                adminUserDelete(token, id)
                  .then(() => router.push("/superadmin/users"))
                  .catch((e) => setErr(String(e)));
              }}
            >
              Delete user
            </button>
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-[12px] border border-border bg-bg p-4">
        <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Usage breakdown (30d sample)</h2>
        <div className="mt-2 max-h-[200px] overflow-auto">
          <table className="w-full text-left text-[12px]">
            <thead>
              <tr className="border-b border-border text-subtle">
                <th className="py-2">Memory</th>
                <th className="py-2">Operation</th>
                <th className="py-2 text-right">Tokens</th>
              </tr>
            </thead>
            <tbody>
              {(data.usage_breakdown ?? []).map((r, i) => (
                <tr key={i} className="border-b border-border/70">
                  <td className="py-1.5">{r.memory_type}</td>
                  <td className="py-1.5 text-muted">{r.operation}</td>
                  <td className="py-1.5 text-right tabular-nums">{formatTokens(r.tokens)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {!data.usage_breakdown?.length ? <p className="text-muted">No rows.</p> : null}
        </div>
      </div>

      <div className="mt-3 rounded-[12px] border border-border bg-bg p-4">
        <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Recent payments</h2>
        <table className="mt-2 w-full text-left text-[12px]">
          <thead>
            <tr className="border-b border-border text-subtle">
              <th className="py-2">Date</th>
              <th className="py-2">Type</th>
              <th className="py-2">Amount</th>
              <th className="py-2">Status</th>
            </tr>
          </thead>
          <tbody>
            {(data.payments ?? []).map((p) => (
              <tr key={p.id} className="border-b border-border/70">
                <td className="py-1.5 text-muted">{new Date(p.created_at).toLocaleString()}</td>
                <td className="py-1.5">{p.type}</td>
                <td className="py-1.5 tabular-nums">{formatKopecksAsRub(p.amount_kopecks)}</td>
                <td className="py-1.5">{p.status}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {!data.payments?.length ? <p className="text-muted">No payments.</p> : null}
      </div>

      <div className="mt-3 rounded-[12px] border border-border bg-bg p-4">
        <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Grant tokens</h2>
        <GrantForm userId={id} token={token} onDone={load} onErr={setErr} />
      </div>

      <div className="mt-3 rounded-[12px] border border-border bg-bg p-4">
        <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Set password</h2>
        <PwdForm userId={id} token={token} onErr={setErr} />
      </div>
    </div>
  );
}

function GrantForm({ userId, token, onDone, onErr }: { userId: string; token: string; onDone: () => void; onErr: (s: string) => void }) {
  const [n, setN] = useState("100000");
  const [reason, setReason] = useState("");
  return (
    <div className="mt-2 flex flex-wrap items-end gap-2">
      <div>
        <label className="text-[10px] text-subtle">Tokens</label>
        <input value={n} onChange={(e) => setN(e.target.value)} className="mt-0.5 block rounded border border-border2 px-2 py-1.5" />
      </div>
      <div className="min-w-[200px] flex-1">
        <label className="text-[10px] text-subtle">Reason</label>
        <input value={reason} onChange={(e) => setReason(e.target.value)} className="mt-0.5 w-full rounded border border-border2 px-2 py-1.5" />
      </div>
      <button
        type="button"
        className="rounded bg-ink px-4 py-2 text-[12px] text-bg"
        onClick={() => {
          const t = Math.floor(Number(n));
          if (!reason.trim() || t <= 0) return;
          adminUserGrantTokens(token, userId, t, reason.trim())
            .then(onDone)
            .catch((e) => onErr(String(e)));
        }}
      >
        Grant
      </button>
    </div>
  );
}

function PwdForm({ userId, token, onErr }: { userId: string; token: string; onErr: (s: string) => void }) {
  const [pwd, setPwd] = useState("");
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      <input
        type="password"
        value={pwd}
        onChange={(e) => setPwd(e.target.value)}
        className="rounded border border-border2 px-2 py-1.5"
        placeholder="New password (8+ chars)"
      />
      <button
        type="button"
        className="rounded bg-ink px-4 py-2 text-[12px] text-bg"
        onClick={() => {
          adminUserSetPassword(token, userId, pwd)
            .then(() => setPwd(""))
            .catch((e) => onErr(String(e)));
        }}
      >
        Update
      </button>
    </div>
  );
}
