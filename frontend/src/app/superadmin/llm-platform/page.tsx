"use client";

import { useCallback, useEffect, useState } from "react";

import {
  adminPlatformLLMGet,
  adminPlatformLLMModels,
  adminPlatformLLMPatch,
  adminPlatformLLMTest,
  type AdminPlatformLLMDTO,
} from "@/lib/admin-api";
import { countDefined, resolveRecommendedPlatformModels } from "@/lib/llm-recommended-models";
import { getToken } from "@/lib/token";

type Draft = {
  enabled: boolean;
  provider: string;
  base_url: string;
  api_key: string;
  chat_model: string;
  embedding_model: string;
  extraction_model: string;
  gardener_triage_model: string;
  gardener_refactor_model: string;
  compilation_model: string;
  reflective_model: string;
  audio_model: string;
  vision_model: string;
};

function toDraft(d: AdminPlatformLLMDTO): Draft {
  return {
    enabled: !!d.enabled,
    provider: d.provider || "openrouter",
    base_url: d.base_url || "",
    api_key: "",
    chat_model: d.chat_model || "",
    embedding_model: d.embedding_model || "",
    extraction_model: d.extraction_model || "",
    gardener_triage_model: d.gardener_triage_model || "",
    gardener_refactor_model: d.gardener_refactor_model || "",
    compilation_model: d.compilation_model || "",
    reflective_model: d.reflective_model || "",
    audio_model: d.audio_model || "",
    vision_model: d.vision_model || "",
  };
}

export default function SuperadminLLMPlatformPage() {
  const token = getToken() ?? "";
  const [cfg, setCfg] = useState<AdminPlatformLLMDTO | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [modelOptions, setModelOptions] = useState<string[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [ok, setOk] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [loadingModels, setLoadingModels] = useState(false);
  const [testOk, setTestOk] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    setErr(null);
    const d = await adminPlatformLLMGet(token);
    setCfg(d);
    setDraft(toDraft(d));
    setTestOk(d.last_test_ok === true);
    setModelOptions([]);
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  async function save() {
    if (!token || !draft) return;
    setSaving(true);
    setOk(null);
    setErr(null);
    try {
      const patch: Parameters<typeof adminPlatformLLMPatch>[1] = {
        enabled: draft.enabled,
        provider: draft.provider.trim(),
        base_url: draft.base_url.trim(),
        chat_model: draft.chat_model.trim(),
        embedding_model: draft.embedding_model.trim(),
        extraction_model: draft.extraction_model.trim(),
        gardener_triage_model: draft.gardener_triage_model.trim(),
        gardener_refactor_model: draft.gardener_refactor_model.trim(),
        compilation_model: draft.compilation_model.trim(),
        reflective_model: draft.reflective_model.trim(),
        audio_model: draft.audio_model.trim(),
        vision_model: draft.vision_model.trim(),
      };
      if (draft.api_key.trim()) {
        patch.api_key = draft.api_key.trim();
      }
      const next = await adminPlatformLLMPatch(token, patch);
      setCfg(next);
      setDraft(toDraft(next));
      setOk("Saved.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function testConn() {
    if (!token || !draft) return;
    setTesting(true);
    setErr(null);
    setOk(null);
    try {
      const res = await adminPlatformLLMTest(token, {
        base_url: draft.base_url.trim() || undefined,
        api_key: draft.api_key.trim() || undefined,
      });
      setTestOk(res.ok);
      await load();
      setOk(res.ok ? `Connection OK (${res.latency_ms} ms).` : res.message);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Test failed");
      setTestOk(false);
    } finally {
      setTesting(false);
    }
  }

  async function refreshModels() {
    if (!token) return;
    setLoadingModels(true);
    setErr(null);
    try {
      const m = await adminPlatformLLMModels(token);
      setModelOptions(m);
      setOk(m.length ? `Loaded ${m.length} models.` : "No models returned.");
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load models");
    } finally {
      setLoadingModels(false);
    }
  }

  function applyRecommendedModels() {
    if (!draft) return;
    const rec = resolveRecommendedPlatformModels(modelOptions);
    const n = countDefined(rec);
    if (!n) {
      setErr("Load the model list first, or no recommended IDs matched your provider catalog.");
      return;
    }
    setErr(null);
    setDraft({ ...draft, ...rec });
    setOk(`Applied ${n} recommended model field(s) from the loaded list. Save models to persist.`);
  }

  const modelsUnlocked = testOk || cfg?.last_test_ok === true;
  const canPickModels = !!cfg?.has_api_key && modelsUnlocked;

  if (!draft || !cfg) {
    return (
      <div className="w-full max-w-[1100px] text-[13px]">
        <p className="text-muted">Loading…</p>
      </div>
    );
  }

  return (
    <div className="w-full max-w-[1280px] text-[13px]">
      <p className="mb-4 text-muted">
        Compatibility settings for the legacy platform default. New providers, models, proxies and operation routing are managed in <a className="underline" href="/superadmin/llm-providers">LLM Providers &amp; routing</a>. Existing platform traffic continues to use this gateway only when no explicit registry route is configured. When enabled, platform access routes here instead of{" "}
        <code className="rounded bg-bg2 px-1 py-px text-[12px]">OPENROUTER_API_KEY</code> in environment variables. Users in <strong>BYOK</strong> mode are unchanged.
      </p>
      {cfg.env_openrouter_key_present ? (
        <p className="mb-3 rounded-lg border border-border bg-bg2 px-3 py-2 text-[12px] text-subtle">
          An OpenRouter API key is still present in server environment. It is used as fallback when this feature is <strong>disabled</strong>.
        </p>
      ) : null}
      {err ? <div className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{err}</div> : null}
      {ok ? <div className="mb-3 rounded-lg border border-border bg-bg2 px-3 py-2 text-[#3b6d11]">{ok}</div> : null}

      <div className="rounded-[12px] border border-border bg-bg p-5">
        <h2 className="text-[15px] font-medium text-text">Platform LLM gateway</h2>
        <label className="mt-4 flex items-center gap-2 text-[13px]">
          <input type="checkbox" checked={draft.enabled} onChange={(e) => setDraft({ ...draft, enabled: e.target.checked })} />
          <span>Enable database-stored platform credentials</span>
        </label>

        <label className="mt-4 block text-[11px] font-medium uppercase tracking-wider text-subtle">Provider label</label>
        <input
          className="mt-1 w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[13px]"
          value={draft.provider}
          onChange={(e) => setDraft({ ...draft, provider: e.target.value })}
          placeholder="openrouter"
        />

        <label className="mt-4 block text-[11px] font-medium uppercase tracking-wider text-subtle">Base URL</label>
        <input
          className="mt-1 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px]"
          value={draft.base_url}
          onChange={(e) => setDraft({ ...draft, base_url: e.target.value })}
          placeholder="https://openrouter.ai/api/v1"
        />

        <label className="mt-4 block text-[11px] font-medium uppercase tracking-wider text-subtle">API key</label>
        <input
          className="mt-1 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px]"
          type="password"
          value={draft.api_key}
          onChange={(e) => setDraft({ ...draft, api_key: e.target.value })}
          placeholder={cfg.has_api_key ? "Leave blank to keep existing key" : "Required before enable"}
        />

        <div className="mt-4 flex flex-wrap gap-2">
          <button type="button" className="rounded-lg bg-[#1a1a1a] px-3 py-2 text-[12px] font-medium text-white" onClick={() => void save()} disabled={saving}>
            {saving ? "Saving…" : "Save credentials"}
          </button>
          <button
            type="button"
            className="rounded-lg border border-border2 bg-bg px-3 py-2 text-[12px] font-medium text-text"
            onClick={() => void testConn()}
            disabled={testing || (!cfg.has_api_key && !draft.api_key.trim())}
          >
            {testing ? "Testing…" : "Test connection"}
          </button>
        </div>
        <p className="mt-3 text-[11px] text-subtle">Save the key first, then run a successful connection test to unlock model selection.</p>
      </div>

      <div className={canPickModels ? "mt-4 rounded-[12px] border border-border bg-bg p-5" : "mt-4 rounded-[12px] border border-dashed border-border2 bg-bg2/60 p-5 opacity-70"}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-medium text-text">Models by role</h2>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[11px] font-medium"
              disabled={!canPickModels || loadingModels}
              onClick={() => void refreshModels()}
            >
              {loadingModels ? "Loading…" : "Refresh model list"}
            </button>
            <button
              type="button"
              className="rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[11px] font-medium"
              disabled={!canPickModels || modelOptions.length === 0}
              onClick={applyRecommendedModels}
              title="Fills roles from the loaded catalog: fast models for extraction & triage, capable models for gardener refactor, compilation, and reflective."
            >
              Apply recommended models
            </button>
          </div>
        </div>
        {!canPickModels ? (
          <p className="mt-2 text-[12px] text-subtle">Requires a saved API key and a successful connection test.</p>
        ) : (
          <p className="mt-3 rounded-lg border px-3 py-2 text-[11px] leading-snug" style={{ borderColor: "#c8d8f0", background: "#f0f4fb", color: "#1d3a6b" }}>
            <strong className="font-medium">Cost-aware defaults:</strong> use a <strong>faster, cheaper</strong> model for <strong>Gardener triage</strong> (Phase 0 runs often) and a <strong>capable</strong> model for <strong>Gardener refactor</strong> (Phase 1). The same split is available to tenants on <strong>Settings → LLM access</strong> when they use their own provider.
          </p>
        )}
        <datalist id="platform-llm-models">{modelOptions.map((m) => <option key={m} value={m} />)}</datalist>

        {(
          [
            ["Primary chat / default", "chat_model", "Used when no role-specific model is set."],
            ["Embeddings", "embedding_model", "Must match vector dimension (1536) for this deployment."],
            ["Extraction (SGR)", "extraction_model", "Wiki & graph concept extraction."],
            ["Gardener triage", "gardener_triage_model", "Phase 0 · prefer a low-cost model; runs frequently."],
            ["Gardener refactor", "gardener_refactor_model", "Phase 1 · capable model for merge/refine."],
            ["RAG / compilation synthesis", "compilation_model", "Passage-to-answer synthesis."],
            ["Reflective rewrite", "reflective_model", "Reaction summaries."],
            ["Audio transcription", "audio_model", "File ingest: mp3, wav, m4a, and other audio uploads."],
            ["Vision / documents", "vision_model", "File ingest: legacy .doc, scanned PDF, .ppt/.xls. Falls back to extraction_model, then chat_model."],
          ] as const
        ).map(([label, key, hint]) => (
          <div key={key} className="mt-4">
            <label className="block text-[11px] font-medium uppercase tracking-wider text-subtle">{label}</label>
            <p className="text-[11px] text-subtle">{hint}</p>
            <input
              list="platform-llm-models"
              className="mt-1 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] disabled:opacity-50"
              value={draft[key as keyof Draft] as string}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
              disabled={!canPickModels}
            />
          </div>
        ))}

        <button
          type="button"
          className="mt-6 rounded-lg bg-[#1a1a1a] px-3 py-2 text-[12px] font-medium text-white disabled:opacity-40"
          disabled={saving || !canPickModels}
          onClick={() => void save()}
        >
          Save models
        </button>
      </div>
    </div>
  );
}
