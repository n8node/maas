"use client";

import { useCallback, useEffect, useState } from "react";

import { adminGetGraphIngestSystemPrompt, adminPatchGraphIngestSystemPrompt } from "@/lib/api";
import { getToken } from "@/lib/token";

export default function SuperadminSystemPromptPage() {
  const token = getToken() ?? "";
  const [graphPrompt, setGraphPrompt] = useState("");
  const [defaultGraphPrompt, setDefaultGraphPrompt] = useState("");
  const [listErr, setListErr] = useState<string | null>(null);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    setListErr(null);
    try {
      const d = await adminGetGraphIngestSystemPrompt(token);
      setGraphPrompt(d.system_prompt);
      setDefaultGraphPrompt(d.default_system_prompt);
    } catch (e) {
      setListErr(e instanceof Error ? e.message : "Failed to load graph ingest prompt");
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!token) return;
    setSaveErr(null);
    setSaving(true);
    try {
      const next = await adminPatchGraphIngestSystemPrompt(token, graphPrompt);
      setGraphPrompt(next);
    } catch (e) {
      setSaveErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1280px]">
      <h1 className="text-[15px] font-medium text-ink">System prompts</h1>
      <p className="mt-1 text-[13px] text-muted">
        Graph memory — platform default ingest instructions for the language model (stored server-side). Superadmins edit the
        default here; users see the same text read-only on each graph instance and may optionally attach a per-instance
        custom prompt in instance Settings.
      </p>

      <div className="mt-6 rounded-[12px] border border-border bg-bg p-5">
        <h2 className="text-[13px] font-medium text-ink">Graph ingest (platform default)</h2>
        <p className="mt-1 text-xs text-muted">Applies to all graph instances that do not override with a custom prompt.</p>
        {listErr ? <div className="mt-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-xs text-error">{listErr}</div> : null}
        {saveErr ? <div className="mt-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-xs text-error">{saveErr}</div> : null}
        <textarea
          className="mt-3 min-h-[280px] w-full resize-y rounded-lg border border-border2 bg-bg px-3 py-2.5 font-mono text-[12px] leading-relaxed text-ink placeholder:text-muted focus:border-muted focus:outline-none"
          spellCheck={false}
          value={graphPrompt}
          onChange={(e) => setGraphPrompt(e.target.value)}
          aria-label="Graph ingest system prompt"
        />
        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={saving || !graphPrompt.trim()}
            onClick={() => void save()}
            className="rounded-lg bg-ink px-4 py-2 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-50"
          >
            {saving ? "Saving…" : "Save prompt"}
          </button>
          <button
            type="button"
            disabled={!defaultGraphPrompt}
            onClick={() => {
              setSaveErr(null);
              setGraphPrompt(defaultGraphPrompt);
            }}
            className="rounded-lg border border-border2 bg-bg px-4 py-2 text-xs text-muted hover:bg-bg2 disabled:opacity-50"
          >
            Reset to default text
          </button>
        </div>
      </div>
    </div>
  );
}
