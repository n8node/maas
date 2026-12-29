"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";

import { adminPlatformGet, adminPlatformPatch, adminSelfEditLog, type SelfEditLogRow } from "@/lib/admin-api";
import { getToken } from "@/lib/token";

export default function SuperadminSecurityPage() {
  const token = getToken() ?? "";
  const [blockJson, setBlockJson] = useState("[]");
  const [selfEdit, setSelfEdit] = useState<SelfEditLogRow[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const plat = await adminPlatformGet(token);
      setBlockJson(JSON.stringify(plat.registration_blocklist ?? [], null, 2));
      setSelfEdit(await adminSelfEditLog(token, 30));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveBlocklist() {
    let parsed: unknown;
    try {
      parsed = JSON.parse(blockJson);
    } catch {
      setErr("Blocklist must be valid JSON (usually an array of email domains or patterns).");
      return;
    }
    if (!Array.isArray(parsed)) {
      setErr("registration_blocklist must be a JSON array.");
      return;
    }
    setSaving(true);
    setOk(null);
    setErr(null);
    try {
      await adminPlatformPatch(token, { registration_blocklist: parsed });
      setOk("Blocklist saved. Signup checks use this list on the server.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1280px] text-[13px]">
      <p className="mb-4 text-muted">
        Registration blocklist is enforced when creating new accounts (server-side). Self-edit tool actions are listed below for review.
      </p>
      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}
      {ok ? <div className="mb-3 rounded-lg border border-border bg-bg2 px-3 py-2 text-[#3b6d11]">{ok}</div> : null}

      <div className="rounded-[12px] border border-border bg-bg p-5">
        <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Registration blocklist (JSON array)</h2>
        <textarea
          value={blockJson}
          onChange={(e) => setBlockJson(e.target.value)}
          spellCheck={false}
          className="mt-3 min-h-[160px] w-full rounded-lg border border-border2 font-mono text-[12px]"
        />
        <button
          type="button"
          disabled={saving}
          onClick={() => void saveBlocklist()}
          className="mt-3 rounded-lg bg-ink px-4 py-2 text-[12px] text-bg disabled:opacity-50"
        >
          {saving ? "Saving…" : "Save blocklist"}
        </button>
      </div>

      <div className="mt-4 flex gap-4 text-[12px]">
        <Link href="/superadmin/audit-log" className="text-[#185fa5] underline">
          Admin audit log →
        </Link>
        <Link href="/superadmin/promos" className="text-[#185fa5] underline">
          Promocodes →
        </Link>
      </div>

      <div className="mt-6 rounded-[12px] border border-border bg-bg p-5">
        <h2 className="text-[11px] font-medium uppercase tracking-wider text-subtle">Recent self-edit actions</h2>
        <div className="mt-3 max-h-[280px] overflow-auto">
          <table className="w-full text-left text-[11px]">
            <thead>
              <tr className="border-b border-border text-subtle">
                <th className="py-2">Time</th>
                <th className="py-2">Action</th>
                <th className="py-2">Instance</th>
                <th className="py-2">Note</th>
              </tr>
            </thead>
            <tbody>
              {selfEdit.map((r) => (
                <tr key={r.id} className="border-b border-border/70">
                  <td className="py-1.5 text-muted">{r.created_at}</td>
                  <td className="py-1.5">{r.action}</td>
                  <td className="py-1.5 font-mono text-[10px]">{r.instance_id}</td>
                  <td className="max-w-[200px] truncate py-1.5 text-muted" title={r.rationale}>
                    {r.rationale}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {selfEdit.length === 0 ? <p className="text-muted">No rows.</p> : null}
        </div>
      </div>
    </div>
  );
}
