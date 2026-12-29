"use client";

import { useCallback, useEffect, useState } from "react";

import { adminPlatformGet, adminPlatformPatch } from "@/lib/admin-api";
import { getToken } from "@/lib/token";

export default function SuperadminFlagsPage() {
  const token = getToken() ?? "";
  const [flagsJson, setFlagsJson] = useState("{}");
  const [maintenance, setMaintenance] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const d = await adminPlatformGet(token);
      setFlagsJson(JSON.stringify(d.feature_flags ?? {}, null, 2));
      setMaintenance(typeof d.maintenance_message === "string" ? d.maintenance_message : "");
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!token) return;
    let flags: unknown;
    try {
      flags = JSON.parse(flagsJson);
    } catch {
      setErr("Feature flags must be valid JSON");
      return;
    }
    setSaving(true);
    setOk(null);
    setErr(null);
    try {
      await adminPlatformPatch(token, { feature_flags: flags, maintenance_message: maintenance });
      setOk("Saved.");
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] text-[13px]">
      <p className="mb-4 text-muted">
        Feature flags and maintenance message are stored in platform settings. Enforcement in product APIs can be extended server-side.
      </p>
      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}
      {ok ? <div className="mb-3 rounded-lg border border-border bg-bg2 px-3 py-2 text-[#3b6d11]">{ok}</div> : null}

      <div className="rounded-[12px] border border-border bg-bg p-5">
        <label className="text-[11px] font-medium uppercase tracking-wider text-subtle">Feature flags (JSON object)</label>
        <textarea
          value={flagsJson}
          onChange={(e) => setFlagsJson(e.target.value)}
          spellCheck={false}
          className="mt-2 min-h-[200px] w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] focus:outline-none"
        />
      </div>

      <div className="mt-4 rounded-[12px] border border-border bg-bg p-5">
        <label className="text-[11px] font-medium uppercase tracking-wider text-subtle">Maintenance message</label>
        <textarea
          value={maintenance}
          onChange={(e) => setMaintenance(e.target.value)}
          placeholder="Optional banner text for operators"
          className="mt-2 min-h-[80px] w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[13px] focus:outline-none"
        />
      </div>

      <button
        type="button"
        disabled={saving}
        onClick={() => void save()}
        className="mt-4 rounded-lg bg-ink px-5 py-2 text-[13px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
      >
        {saving ? "Saving…" : "Save"}
      </button>
    </div>
  );
}
