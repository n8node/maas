"use client";

import { useCallback, useEffect, useState } from "react";

import { adminWorkersStatus } from "@/lib/admin-api";
import { getToken } from "@/lib/token";

export default function SuperadminWorkersPage() {
  const token = getToken() ?? "";
  const [data, setWorkers] = useState<unknown>(null);
  const [err, setErr] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setWorkers(await adminWorkersStatus(token));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Failed");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div className="mx-auto w-full max-w-[1100px] text-[13px]">
      <p className="mb-4 text-muted">
        Worker queue metrics are not fully exposed in this API build; the payload may be a placeholder.
      </p>
      {err ? <div className="mb-3 text-error">{err}</div> : null}
      <pre className="overflow-auto rounded-[12px] border border-border bg-bg p-4 font-mono text-[11px] leading-relaxed">
        {JSON.stringify(data, null, 2)}
      </pre>
    </div>
  );
}
