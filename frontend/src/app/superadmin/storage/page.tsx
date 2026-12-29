"use client";

import { useCallback, useEffect, useState } from "react";

import {
  adminStorageS3CorsHints,
  adminStorageS3Get,
  adminStorageS3Patch,
  adminStorageS3Test,
  type AdminS3CorsHintsDTO,
  type AdminS3SettingsDTO,
} from "@/lib/admin-api";
import { getToken } from "@/lib/token";

export default function SuperadminStoragePage() {
  const token = getToken() ?? "";
  const [cfg, setCfg] = useState<AdminS3SettingsDTO | null>(null);
  const [cors, setCors] = useState<AdminS3CorsHintsDTO | null>(null);
  const [endpoint, setEndpoint] = useState("");
  const [bucket, setBucket] = useState("");
  const [region, setRegion] = useState("us-east-1");
  const [accessKeyId, setAccessKeyId] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [enabled, setEnabled] = useState(false);
  const [usePathStyle, setUsePathStyle] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [d, c] = await Promise.all([adminStorageS3Get(token), adminStorageS3CorsHints(token)]);
      setCfg(d);
      setCors(c);
      setEndpoint(d.endpoint ?? "");
      setBucket(d.bucket ?? "");
      setRegion(d.region || "us-east-1");
      setAccessKeyId(d.access_key_id ?? "");
      setEnabled(!!d.enabled);
      setUsePathStyle(d.use_path_style !== false);
      setSecretKey("");
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed to load");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!token) return;
    setSaving(true);
    setOk(null);
    setErr(null);
    try {
      const patch: Parameters<typeof adminStorageS3Patch>[1] = {
        enabled,
        endpoint: endpoint.trim(),
        bucket: bucket.trim(),
        region: region.trim(),
        access_key_id: accessKeyId.trim(),
        use_path_style: usePathStyle,
      };
      if (secretKey.trim() !== "") {
        patch.secret_access_key = secretKey.trim();
      }
      const next = await adminStorageS3Patch(token, patch);
      setCfg(next);
      setSecretKey("");
      setOk("Saved.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function testConn() {
    if (!token) return;
    setTesting(true);
    setOk(null);
    setErr(null);
    try {
      await adminStorageS3Test(token);
      setOk("Connection OK.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Test failed");
    } finally {
      setTesting(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1100px] text-[13px]">
      <p className="mb-4 text-muted">
        S3-compatible object storage for user-uploaded memory files (dashboard and API). When enabled, originals are stored in your bucket; WordPress files are unaffected.
      </p>
      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}
      {ok ? <div className="mb-3 rounded-lg border border-border bg-bg2 px-3 py-2 text-[#3b6d11]">{ok}</div> : null}

      <div className="rounded-[12px] border border-border bg-bg p-5">
        <h2 className="text-[15px] font-medium text-text">S3-compatible storage</h2>
        <p className="mt-1 text-[12px] text-subtle">
          Works with providers that expose an S3 API (path-style often required for non-AWS hosts).
        </p>

        <label className="mt-4 flex items-center gap-2">
          <input type="checkbox" checked={enabled} onChange={(e) => setEnabled(e.target.checked)} />
          <span>Enable storage for memory file uploads</span>
        </label>

        <label className="mt-4 block text-[11px] font-medium uppercase tracking-wider text-subtle">Endpoint (URL)</label>
        <input
          value={endpoint}
          onChange={(e) => setEndpoint(e.target.value)}
          placeholder="https://s3.example.com"
          className="mt-2 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] focus:outline-none"
        />

        <label className="mt-4 block text-[11px] font-medium uppercase tracking-wider text-subtle">Bucket</label>
        <input
          value={bucket}
          onChange={(e) => setBucket(e.target.value)}
          className="mt-2 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] focus:outline-none"
        />

        <label className="mt-4 block text-[11px] font-medium uppercase tracking-wider text-subtle">Region</label>
        <input
          value={region}
          onChange={(e) => setRegion(e.target.value)}
          className="mt-2 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] focus:outline-none"
        />

        <label className="mt-4 block text-[11px] font-medium uppercase tracking-wider text-subtle">Access Key ID</label>
        <input
          value={accessKeyId}
          onChange={(e) => setAccessKeyId(e.target.value)}
          className="mt-2 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] focus:outline-none"
        />

        <label className="mt-4 block text-[11px] font-medium uppercase tracking-wider text-subtle">
          Secret Access Key {cfg?.has_secret ? <span className="text-subtle normal-case">(leave empty to keep current)</span> : null}
        </label>
        <input
          type="password"
          value={secretKey}
          onChange={(e) => setSecretKey(e.target.value)}
          autoComplete="off"
          className="mt-2 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] focus:outline-none"
        />

        <label className="mt-4 flex items-center gap-2">
          <input type="checkbox" checked={usePathStyle} onChange={(e) => setUsePathStyle(e.target.checked)} />
          <span>Use path-style addressing (typical for MinIO and many S3-compatible hosts)</span>
        </label>

        <div className="mt-6 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={saving || !token}
            onClick={() => void save()}
            className="rounded-lg bg-[#1a1a1a] px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save"}
          </button>
          <button
            type="button"
            disabled={testing || !token}
            onClick={() => void testConn()}
            className="rounded-lg border border-border2 bg-bg px-4 py-2 text-[13px] font-medium text-text disabled:opacity-50"
          >
            {testing ? "Testing…" : "Test connection"}
          </button>
        </div>
      </div>

      <div className="mt-6 rounded-[12px] border border-border bg-bg p-5">
        <h3 className="text-[13px] font-medium text-text">CORS on the bucket</h3>
        <p className="mt-2 text-[12px] text-subtle">
          For direct browser uploads, allow origins used by the dashboard. Example origins: {cors?.allowed_origins?.join(", ") ?? "—"}
        </p>
        <textarea
          readOnly
          value={cors?.cors_xml ?? ""}
          spellCheck={false}
          className="mt-3 min-h-[220px] w-full rounded-lg border border-border2 bg-bg2 px-3 py-2 font-mono text-[11px] focus:outline-none"
        />
      </div>
    </div>
  );
}
