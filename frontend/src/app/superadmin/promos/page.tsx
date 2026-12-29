"use client";

import { useCallback, useEffect, useState } from "react";

import { adminPromocodeCreate, adminPromocodeSetActive, adminPromocodesList, type AdminPromoDTO } from "@/lib/admin-api";
import { getToken } from "@/lib/token";

export default function SuperadminPromosPage() {
  const token = getToken() ?? "";
  const [rows, setRows] = useState<AdminPromoDTO[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [dtype, setDtype] = useState("percent");
  const [dval, setDval] = useState("10");
  const [maxUses, setMaxUses] = useState("");
  const [validUntil, setValidUntil] = useState("");

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setRows(await adminPromocodesList(token));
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

      <div className="mb-6 rounded-[12px] border border-border bg-bg p-5">
        <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Create promo</h2>
        <div className="mt-3 flex flex-wrap gap-3">
          <input value={code} onChange={(e) => setCode(e.target.value)} placeholder="Code" className="rounded border border-border2 px-3 py-2" />
          <select value={dtype} onChange={(e) => setDtype(e.target.value)} className="rounded border border-border2 px-2 py-2">
            <option value="percent">percent</option>
            <option value="bonus_tokens">bonus_tokens</option>
          </select>
          <input value={dval} onChange={(e) => setDval(e.target.value)} placeholder="Value" className="w-24 rounded border border-border2 px-3 py-2" />
          <input value={maxUses} onChange={(e) => setMaxUses(e.target.value)} placeholder="Max uses (optional)" className="rounded border border-border2 px-3 py-2" />
          <input
            value={validUntil}
            onChange={(e) => setValidUntil(e.target.value)}
            placeholder="valid_until RFC3339 (optional)"
            className="min-w-[240px] flex-1 rounded border border-border2 px-3 py-2 font-mono text-[11px]"
          />
          <button
            type="button"
            className="rounded-lg bg-ink px-4 py-2 text-[12px] text-bg"
            onClick={() => {
              const v = Number(dval);
              if (!code.trim() || !Number.isFinite(v)) return;
              const mu = maxUses.trim() ? parseInt(maxUses, 10) : undefined;
              const vu = validUntil.trim() ? validUntil.trim() : null;
              adminPromocodeCreate(token, {
                code: code.trim(),
                discount_type: dtype,
                discount_value: Math.floor(v),
                max_uses: mu != null && Number.isFinite(mu) ? mu : null,
                valid_until: vu,
                applies_to: "all",
              })
                .then(() => {
                  setCode("");
                  setMaxUses("");
                  setValidUntil("");
                  return load();
                })
                .catch((e) => setErr(String(e)));
            }}
          >
            Create
          </button>
        </div>
      </div>

      <div className="overflow-hidden rounded-[12px] border border-border bg-bg">
        <table className="w-full text-left text-[12px]">
          <thead>
            <tr className="border-b border-border bg-bg2 text-[10px] uppercase text-subtle">
              <th className="px-4 py-2">Code</th>
              <th className="px-4 py-2">Type</th>
              <th className="px-4 py-2">Value</th>
              <th className="px-4 py-2">Uses</th>
              <th className="px-4 py-2">Active</th>
              <th className="px-4 py-2">Until</th>
              <th className="px-4 py-2"></th>
            </tr>
          </thead>
          <tbody>
            {rows.map((p) => (
              <tr key={p.id} className="border-b border-border/80">
                <td className="px-4 py-2 font-medium">{p.code}</td>
                <td className="px-4 py-2">{p.discount_type}</td>
                <td className="px-4 py-2">{p.discount_value}</td>
                <td className="px-4 py-2">
                  {p.current_uses}
                  {p.max_uses != null ? ` / ${p.max_uses}` : ""}
                </td>
                <td className="px-4 py-2">{p.is_active ? "yes" : "no"}</td>
                <td className="px-4 py-2 text-muted">{p.valid_until ? new Date(p.valid_until).toLocaleString() : "—"}</td>
                <td className="px-4 py-2 text-right">
                  <button
                    type="button"
                    className="rounded border border-border2 px-2 py-1 text-[11px] hover:bg-bg2"
                    onClick={() => adminPromocodeSetActive(token, p.id, !p.is_active).then(load).catch((e) => setErr(String(e)))}
                  >
                    {p.is_active ? "Deactivate" : "Activate"}
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {rows.length === 0 ? <p className="py-8 text-center text-muted">No promocodes.</p> : null}
      </div>
    </div>
  );
}
