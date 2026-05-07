"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import {
  adminImpersonate,
  adminUserDelete,
  adminUserGrantTokens,
  adminUserPatchStatus,
  adminUserSetPassword,
  adminUserSetPlan,
  adminUsersList,
  type AdminUserRowDTO,
} from "@/lib/admin-api";
import { adminListPlans, type PlanDTO } from "@/lib/api";
import { startImpersonationSession } from "@/lib/impersonation";
import { getToken } from "@/lib/token";
import { useRouter } from "next/navigation";

export default function SuperadminUsersPage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [rows, setRows] = useState<AdminUserRowDTO[]>([]);
  const [plans, setPlans] = useState<PlanDTO[]>([]);
  const [q, setQ] = useState("");
  const [statusFilter, setStatusFilter] = useState("");
  const [planFilter, setPlanFilter] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const [grantOpen, setGrantOpen] = useState<string | null>(null);
  const [grantTokens, setGrantTokens] = useState("100000");
  const [grantReason, setGrantReason] = useState("");

  const [pwdOpen, setPwdOpen] = useState<string | null>(null);
  const [pwdNew, setPwdNew] = useState("");

  const load = useCallback(async () => {
    if (!token) return;
    setErr(null);
    try {
      const [list, pl] = await Promise.all([
        adminUsersList(token, {
          q: q.trim() || undefined,
          status: statusFilter || undefined,
          plan: planFilter || undefined,
          limit: 100,
        }),
        adminListPlans(token).catch(() => []),
      ]);
      setRows(list);
      setPlans(pl);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load");
    }
  }, [token, q, statusFilter, planFilter]);

  useEffect(() => {
    const t = setTimeout(() => void load(), 280);
    return () => clearTimeout(t);
  }, [load]);

  async function run(id: string, fn: () => Promise<void>) {
    setBusyId(id);
    setErr(null);
    try {
      await fn();
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Action failed");
    } finally {
      setBusyId(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl text-[13px]">
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <div>
          <label className="block text-[10px] font-medium uppercase tracking-wider text-subtle">Search</label>
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Email or id"
            className="mt-1 h-9 w-[240px] rounded-lg border border-border2 bg-bg px-3 text-[13px] focus:border-muted focus:outline-none"
          />
        </div>
        <div>
          <label className="block text-[10px] font-medium uppercase tracking-wider text-subtle">Status</label>
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value)}
            className="mt-1 h-9 rounded-lg border border-border2 bg-bg px-2 text-[13px] focus:outline-none"
          >
            <option value="">Any</option>
            <option value="active">active</option>
            <option value="blocked">blocked</option>
          </select>
        </div>
        <div>
          <label className="block text-[10px] font-medium uppercase tracking-wider text-subtle">Plan slug</label>
          <input
            value={planFilter}
            onChange={(e) => setPlanFilter(e.target.value)}
            placeholder="e.g. pro"
            className="mt-1 h-9 w-[140px] rounded-lg border border-border2 bg-bg px-3 text-[13px] focus:outline-none"
          />
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="h-9 rounded-lg bg-ink px-4 text-[12px] font-medium text-bg hover:opacity-90"
        >
          Refresh
        </button>
      </div>

      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}

      <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
        <table className="w-full text-left">
          <thead>
            <tr className="border-b border-border bg-bg2 text-[10px] font-medium uppercase tracking-wider text-subtle">
              <th className="px-4 py-2.5">User</th>
              <th className="px-4 py-2.5">Plan</th>
              <th className="px-4 py-2.5">Status</th>
              <th className="px-4 py-2.5 text-right">Inst</th>
              <th className="px-4 py-2.5 text-right">Agents</th>
              <th className="px-4 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((u) => (
              <tr key={u.id} className="border-b border-border/90 last:border-b-0">
                <td className="px-4 py-2.5">
                  <Link href={`/superadmin/users/${u.id}`} className="font-medium text-[#185fa5] hover:underline">
                    {u.email}
                  </Link>
                  <div className="text-[10px] text-subtle">{u.id}</div>
                </td>
                <td className="px-4 py-2.5 text-muted">{u.plan_slug ?? "—"}</td>
                <td className="px-4 py-2.5">
                  <span
                    className={
                      u.status === "blocked"
                        ? "rounded-md bg-error-bg px-2 py-px text-[11px] text-error"
                        : "rounded-md bg-bg2 px-2 py-px text-[11px] text-muted"
                    }
                  >
                    {u.status}
                  </span>
                </td>
                <td className="px-4 py-2.5 text-right tabular-nums text-muted">{u.instance_count}</td>
                <td className="px-4 py-2.5 text-right tabular-nums text-muted">{u.agent_count}</td>
                <td className="px-4 py-2.5 text-right">
                  <div className="flex flex-wrap justify-end gap-1">
                    <select
                      disabled={busyId === u.id || u.role === "superadmin"}
                      defaultValue=""
                      onChange={(e) => {
                        const slug = e.target.value;
                        e.target.value = "";
                        if (!slug) return;
                        void run(u.id, () => adminUserSetPlan(token, u.id, slug));
                      }}
                      className="max-w-[120px] rounded border border-border2 bg-bg py-1 pl-2 pr-1 text-[11px] disabled:opacity-50"
                    >
                      <option value="">Plan…</option>
                      {plans.map((p) => (
                        <option key={p.id} value={p.slug}>
                          {p.slug}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      disabled={busyId === u.id}
                      onClick={() =>
                        void run(u.id, () =>
                          adminUserPatchStatus(token, u.id, u.status === "blocked" ? "active" : "blocked"),
                        )
                      }
                      className="rounded border border-border2 px-2 py-1 text-[11px] hover:bg-bg2 disabled:opacity-50"
                    >
                      {u.status === "blocked" ? "Unblock" : "Block"}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === u.id}
                      onClick={() => setGrantOpen(u.id)}
                      className="rounded border border-border2 px-2 py-1 text-[11px] hover:bg-bg2 disabled:opacity-50"
                    >
                      Grant
                    </button>
                    <button
                      type="button"
                      disabled={busyId === u.id}
                      onClick={() => setPwdOpen(u.id)}
                      className="rounded border border-border2 px-2 py-1 text-[11px] hover:bg-bg2 disabled:opacity-50"
                    >
                      Password
                    </button>
                    <button
                      type="button"
                      disabled={busyId === u.id || u.role === "superadmin"}
                      onClick={() => {
                        if (!confirm(`Delete user ${u.email}? This cannot be undone.`)) return;
                        void run(u.id, () => adminUserDelete(token, u.id));
                      }}
                      className="rounded border border-error-border px-2 py-1 text-[11px] text-error hover:bg-error-bg disabled:opacity-50"
                    >
                      Delete
                    </button>
                    <button
                      type="button"
                      disabled={busyId === u.id || u.role === "superadmin"}
                      onClick={() =>
                        void run(u.id, async () => {
                          const superTok = token;
                          const d = await adminImpersonate(superTok, u.id);
                          startImpersonationSession(superTok, d.access_token, d.user_email);
                          router.push("/");
                        })
                      }
                      className="rounded bg-[#185fa5] px-2 py-1 text-[11px] text-white hover:opacity-90 disabled:opacity-50"
                    >
                      Login as
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="px-4 py-8 text-center text-muted">No users match.</p> : null}
      </div>

      {grantOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal>
          <div className="w-full max-w-md rounded-[12px] border border-border bg-bg p-5 shadow-lg">
            <h2 className="text-[15px] font-medium text-ink">Grant tokens</h2>
            <p className="mt-1 text-[12px] text-muted">Creates a completed manual payment and a purchase bucket.</p>
            <label className="mt-3 block text-[10px] font-medium uppercase text-subtle">Tokens</label>
            <input
              value={grantTokens}
              onChange={(e) => setGrantTokens(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border2 px-3 py-2 text-[13px]"
            />
            <label className="mt-3 block text-[10px] font-medium uppercase text-subtle">Reason (audit)</label>
            <input
              value={grantReason}
              onChange={(e) => setGrantReason(e.target.value)}
              className="mt-1 w-full rounded-lg border border-border2 px-3 py-2 text-[13px]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="rounded-lg border border-border2 px-4 py-2 text-[12px]" onClick={() => setGrantOpen(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-bg"
                onClick={() => {
                  const n = Number(grantTokens);
                  if (!grantReason.trim() || !Number.isFinite(n) || n <= 0) return;
                  const id = grantOpen;
                  setGrantOpen(null);
                  void run(id, () => adminUserGrantTokens(token, id, Math.floor(n), grantReason.trim()));
                  setGrantReason("");
                }}
              >
                Grant
              </button>
            </div>
          </div>
        </div>
      ) : null}

      {pwdOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal>
          <div className="w-full max-w-md rounded-[12px] border border-border bg-bg p-5 shadow-lg">
            <h2 className="text-[15px] font-medium text-ink">Set password</h2>
            <p className="mt-1 text-[12px] text-muted">Minimum 8 characters. Logged in admin audit.</p>
            <input
              type="password"
              value={pwdNew}
              onChange={(e) => setPwdNew(e.target.value)}
              className="mt-3 w-full rounded-lg border border-border2 px-3 py-2 text-[13px]"
            />
            <div className="mt-4 flex justify-end gap-2">
              <button type="button" className="rounded-lg border border-border2 px-4 py-2 text-[12px]" onClick={() => setPwdOpen(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-bg"
                onClick={() => {
                  const id = pwdOpen;
                  setPwdOpen(null);
                  void run(id, () => adminUserSetPassword(token, id, pwdNew));
                  setPwdNew("");
                }}
              >
                Save
              </button>
            </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
