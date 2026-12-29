"use client";

import { useCallback, useEffect, useState } from "react";

import { adminListPayments, adminOverview, adminRecordManualPayment } from "@/lib/admin-api";
import { formatKopecksAsRub, formatRub } from "@/lib/format";
import { getToken } from "@/lib/token";
import type { PaymentDTO } from "@/lib/api";

type PayRow = PaymentDTO & { user_id: string };

export default function SuperadminRevenuePage() {
  const token = getToken() ?? "";
  const [mrr, setMrr] = useState<number | null>(null);
  const [paying, setPaying] = useState<number | null>(null);
  const [payments, setPayments] = useState<PayRow[]>([]);
  const [err, setErr] = useState<string | null>(null);

  const [uid, setUid] = useState("");
  const [amountRub, setAmountRub] = useState("0");
  const [notes, setNotes] = useState("");

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [o, pays] = await Promise.all([adminOverview(token), adminListPayments(token, 100)]);
      setMrr(o.mrr_usd);
      setPaying(o.paying_subscribers);
      setPayments(pays as PayRow[]);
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
      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}

      <div className="mb-4 grid gap-3 sm:grid-cols-2">
        <div className="rounded-[12px] border border-border bg-bg p-4">
          <div className="text-[10px] font-medium uppercase tracking-wider text-subtle">MRR (USD)</div>
          <div className="mt-1 text-2xl font-medium">{mrr != null ? formatRub(mrr) : "—"}</div>
        </div>
        <div className="rounded-[12px] border border-border bg-bg p-4">
          <div className="text-[10px] font-medium uppercase tracking-wider text-subtle">Paying subscribers</div>
          <div className="mt-1 text-2xl font-medium">{paying != null ? paying : "—"}</div>
        </div>
      </div>

      <div className="mb-6 rounded-[12px] border border-border bg-bg p-5">
        <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Record manual payment</h2>
        <p className="mt-1 text-[12px] text-muted">Creates a payment row (USD cents). Useful for offline invoicing.</p>
        <div className="mt-3 flex flex-wrap gap-3">
          <input
            value={uid}
            onChange={(e) => setUid(e.target.value)}
            placeholder="User UUID"
            className="min-w-[260px] flex-1 rounded-lg border border-border2 px-3 py-2 font-mono text-[12px]"
          />
          <input
            value={amountRub}
            onChange={(e) => setAmountRub(e.target.value)}
            placeholder="Amount USD"
            className="w-[120px] rounded-lg border border-border2 px-3 py-2"
          />
          <input
            value={notes}
            onChange={(e) => setNotes(e.target.value)}
            placeholder="Notes"
            className="min-w-[200px] flex-1 rounded-lg border border-border2 px-3 py-2"
          />
          <button
            type="button"
            className="rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-bg"
            onClick={() => {
              const usd = Number(amountRub.replace(",", "."));
              if (!uid.trim() || !Number.isFinite(usd)) return;
              const kopecks = Math.round(usd * 100);
              adminRecordManualPayment(token, { user_id: uid.trim(), amount_kopecks: kopecks, notes: notes.trim() || "manual" })
                .then(() => {
                  setUid("");
                  setAmountRub("0");
                  setNotes("");
                  return load();
                })
                .catch((e) => setErr(String(e)));
            }}
          >
            Record
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
        <div className="border-b border-border px-4 py-3 text-[12px] font-medium text-muted">Recent payments</div>
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="border-b border-border bg-bg2 text-[10px] uppercase text-subtle">
              <th className="px-4 py-2">User</th>
              <th className="px-4 py-2">Type</th>
              <th className="px-4 py-2">Amount</th>
              <th className="px-4 py-2">Status</th>
              <th className="px-4 py-2">Created</th>
            </tr>
          </thead>
          <tbody>
            {payments.map((p) => (
              <tr key={p.id} className="border-b border-border/80">
                <td className="px-4 py-2 font-mono text-[11px] text-muted">{p.user_id}</td>
                <td className="px-4 py-2">{p.type}</td>
                <td className="px-4 py-2 tabular-nums">{formatKopecksAsRub(p.amount_kopecks)}</td>
                <td className="px-4 py-2">{p.status}</td>
                <td className="px-4 py-2 text-muted">{new Date(p.created_at).toLocaleString()}</td>
              </tr>
            ))}
          </tbody>
        </table>
        {payments.length === 0 ? <p className="py-8 text-center text-muted">No payments.</p> : null}
      </div>
    </div>
  );
}
