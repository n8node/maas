"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";

import { adminImpersonate } from "@/lib/admin-api";
import { startImpersonationSession } from "@/lib/impersonation";
import { getToken } from "@/lib/token";

export default function SuperadminImpersonatePage() {
  const router = useRouter();
  const token = getToken() ?? "";
  const [userId, setUserId] = useState("");
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  return (
    <div className="mx-auto max-w-xl text-[13px]">
      <p className="mb-4 text-muted">
        Exchange your superadmin session for a short-lived token for the target user. Your superadmin token is stored locally until you end
        the session from the banner. The action is written to the admin audit log.
      </p>
      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}
      <div className="rounded-[12px] border border-border bg-bg p-5">
        <label className="text-[10px] font-medium uppercase text-subtle">Target user UUID</label>
        <input
          value={userId}
          onChange={(e) => setUserId(e.target.value)}
          className="mt-1 w-full rounded-lg border border-border2 px-3 py-2 font-mono text-[12px]"
          placeholder="xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx"
        />
        <button
          type="button"
          disabled={busy || !userId.trim()}
          className="mt-4 rounded-lg bg-[#185fa5] px-5 py-2 text-[13px] font-medium text-white hover:opacity-90 disabled:opacity-50"
          onClick={() => {
            setBusy(true);
            setErr(null);
            adminImpersonate(token, userId.trim())
              .then((d) => {
                startImpersonationSession(token, d.access_token, d.user_email);
                router.push("/");
              })
              .catch((e) => setErr(e instanceof Error ? e.message : "Failed"))
              .finally(() => setBusy(false));
          }}
        >
          {busy ? "Starting…" : "Open dashboard as this user"}
        </button>
      </div>
      <p className="mt-4 text-[12px] text-muted">
        Tip: you can also use <strong>Login as</strong> from the Users table.
      </p>
    </div>
  );
}
