"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import clsx from "clsx";
import { HelpCircle } from "lucide-react";

import { PageHelpDrawer } from "@/components/dashboard/PageHelpDrawer";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import {
  billingMeRequest,
  getUserLLMSettings,
  listAgents,
  listInstances,
  listUserLLMModels,
  meRequest,
  resolvePageHelp,
  patchUserLLMSettings,
  storedFilesOverviewRequest,
  testUserLLMSettingsConnection,
  type BillingMeData,
  type UserLLMSettingsDTO,
  type MeUser,
} from "@/lib/api";
import { countDefined, resolveRecommendedUserBYOKModels } from "@/lib/llm-recommended-models";
import { clearToken, getToken } from "@/lib/token";
import { ProviderRegistryPanel } from "@/components/llm/ProviderRegistryPanel";

type DraftSettings = {
  mode: "platform" | "byok";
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
  fallback_to_platform: boolean;
  alert_on_provider_error: boolean;
};

type DraftModelKey =
  | "extraction_model"
  | "gardener_triage_model"
  | "gardener_refactor_model"
  | "compilation_model"
  | "reflective_model"
  | "chat_model"
  | "embedding_model"
  | "audio_model"
  | "vision_model";

function toDraft(cfg: UserLLMSettingsDTO): DraftSettings {
  return {
    mode: cfg.mode === "byok" ? "byok" : "platform",
    provider: cfg.provider || "OpenAI-compatible",
    base_url: cfg.base_url || "",
    api_key: "",
    chat_model: cfg.chat_model || "",
    embedding_model: cfg.embedding_model || "",
    extraction_model: cfg.extraction_model || cfg.chat_model || "",
    gardener_triage_model: cfg.gardener_triage_model || "",
    gardener_refactor_model: cfg.gardener_refactor_model || cfg.gardener_model || cfg.chat_model || "",
    compilation_model: cfg.compilation_model || cfg.chat_model || "",
    reflective_model: cfg.reflective_model || cfg.chat_model || "",
    audio_model: cfg.audio_model || "",
    vision_model: cfg.vision_model || "",
    fallback_to_platform: cfg.fallback_to_platform !== false,
    alert_on_provider_error: cfg.alert_on_provider_error !== false,
  };
}

/** Server stays on platform until BYOK is saved; keep in-progress BYOK draft when refetching (e.g. after connection test). */
function mergeDraftWithServer(prev: DraftSettings | null, st: UserLLMSettingsDTO): DraftSettings {
  const base = toDraft(st);
  if (prev?.mode === "byok" && base.mode === "platform") {
    return {
      ...base,
      mode: "byok",
      provider: prev.provider,
      base_url: prev.base_url,
      api_key: prev.api_key,
      chat_model: prev.chat_model || base.chat_model,
      embedding_model: prev.embedding_model || base.embedding_model,
      extraction_model: prev.extraction_model || base.extraction_model,
      gardener_triage_model: prev.gardener_triage_model || base.gardener_triage_model,
      gardener_refactor_model: prev.gardener_refactor_model || base.gardener_refactor_model,
      compilation_model: prev.compilation_model || base.compilation_model,
      reflective_model: prev.reflective_model || base.reflective_model,
      audio_model: prev.audio_model || base.audio_model,
      vision_model: prev.vision_model || base.vision_model,
      fallback_to_platform: prev.fallback_to_platform,
      alert_on_provider_error: prev.alert_on_provider_error,
    };
  }
  return base;
}

function n(nr: number): string {
  return new Intl.NumberFormat("en-US").format(Math.max(0, Math.round(nr)));
}

export default function LLMSettingsPage() {
  const router = useRouter();
  const pathname = usePathname();
  const token = getToken() ?? "";

  const [user, setUser] = useState<MeUser | null>(null);
  const [instances, setInstances] = useState(0);
  const [agents, setAgents] = useState(0);
  const [filesCount, setFilesCount] = useState<number | null>(null);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [saveOk, setSaveOk] = useState(false);
  const [billing, setBilling] = useState<BillingMeData | null>(null);
  const [cfg, setCfg] = useState<UserLLMSettingsDTO | null>(null);
  const [draft, setDraft] = useState<DraftSettings | null>(null);
  const [showKey, setShowKey] = useState(false);
  const [testing, setTesting] = useState(false);
  const [testResult, setTestResult] = useState<{ ok: boolean; latency_ms: number; message: string } | null>(null);
  const [providerModels, setProviderModels] = useState<string[]>([]);
  const [patchHint, setPatchHint] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasHelpForPage, setHasHelpForPage] = useState(false);

  const load = useCallback(async (opts?: { trustServer?: boolean }) => {
    if (!token) return;
    setErr(null);
    if (!opts?.trustServer) {
      setPatchHint(null);
    }
    try {
      const [st, inst, ag, bill, overview] = await Promise.all([
        getUserLLMSettings(token),
        listInstances(token).catch(() => []),
        listAgents(token).catch(() => []),
        billingMeRequest(token).catch(() => null),
        storedFilesOverviewRequest(token).catch(() => null),
      ]);
      setCfg(st);
      if (opts?.trustServer) {
        setDraft(toDraft(st));
      } else {
        setDraft((prev) => mergeDraftWithServer(prev, st));
      }
      setShowKey(false);
      setInstances(Array.isArray(inst) ? inst.length : 0);
      setAgents(Array.isArray(ag) ? ag.length : 0);
      setFilesCount(overview?.total_files ?? null);
      setBilling(bill);
      if (bill?.plan) {
        setPlanLabel(`${bill.plan.name} plan`);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load settings");
    }
  }, [token]);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      return;
    }
    meRequest(token)
      .then(setUser)
      .catch(() => {
        clearToken();
        setUser(null);
      })
      .finally(() => setLoading(false));
  }, [token]);

  useEffect(() => {
    if (user && token) void load();
  }, [user, token, load]);

  useEffect(() => {
    if (!token || draft?.mode !== "byok") return;
    if (cfg?.last_test_ok !== true) return;
    if (!cfg?.has_api_key) return;
    void listUserLLMModels(token)
      .then(setProviderModels)
      .catch(() => setProviderModels([]));
  }, [token, draft?.mode, cfg?.last_test_ok, cfg?.has_api_key]);

  useEffect(() => {
    if (!loading && !user && !getToken()) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  useEffect(() => {
    if (!token || !pathname) return;
    let canceled = false;
    resolvePageHelp(token, pathname)
      .then((d) => {
        if (!canceled) setHasHelpForPage(d.found === true);
      })
      .catch(() => {
        if (!canceled) setHasHelpForPage(false);
      });
    return () => {
      canceled = true;
    };
  }, [token, pathname]);

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !draft) return;
    setSaving(true);
    setSaveOk(false);
    setErr(null);
    try {
      if (draft.mode === "platform") {
        await patchUserLLMSettings(token, { mode: "platform" });
      } else {
        await patchUserLLMSettings(token, {
          mode: "byok",
          provider: draft.provider.trim(),
          base_url: draft.base_url.trim(),
          chat_model: draft.chat_model.trim() || "openai/gpt-4o-mini",
          embedding_model: draft.embedding_model.trim() || "openai/text-embedding-3-small",
          extraction_model: draft.extraction_model.trim(),
          gardener_triage_model: draft.gardener_triage_model.trim(),
          gardener_refactor_model: draft.gardener_refactor_model.trim(),
          compilation_model: draft.compilation_model.trim(),
          reflective_model: draft.reflective_model.trim(),
          audio_model: draft.audio_model.trim(),
          vision_model: draft.vision_model.trim(),
          fallback_to_platform: draft.fallback_to_platform,
          alert_on_provider_error: draft.alert_on_provider_error,
          api_key: draft.api_key.trim() || undefined,
        });
      }
      await load({ trustServer: true });
      setSaveOk(true);
      setTimeout(() => setSaveOk(false), 1600);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  function applyRecommendedBYOKModels() {
    if (!draft || draft.mode !== "byok") return;
    const rec = resolveRecommendedUserBYOKModels(providerModels);
    const n = countDefined(rec);
    if (!n) {
      setErr("Load models (successful connection test) first, or no recommended IDs matched your provider catalog.");
      return;
    }
    setErr(null);
    setDraft({ ...draft, ...rec });
    setSaveOk(false);
    setPatchHint(`Applied ${n} recommended model field(s). Save settings to persist.`);
  }

  async function testConnection() {
    if (!token || !draft) return;
    setTesting(true);
    setErr(null);
    setTestResult(null);
    try {
      const res = await testUserLLMSettingsConnection(token, {
        base_url: draft.base_url.trim(),
        api_key: draft.api_key.trim() || undefined,
      });
      setTestResult({ ok: res.ok, latency_ms: res.latency_ms, message: res.message });
      if (res.ok && draft.mode === "byok") {
        try {
          setProviderModels(await listUserLLMModels(token));
        } catch {
          setProviderModels([]);
        }
      }
      await load();
    } catch (e) {
      setTestResult({
        ok: false,
        latency_ms: 0,
        message: e instanceof Error ? e.message : "Connection test failed",
      });
    } finally {
      setTesting(false);
    }
  }

  function discardChanges() {
    if (!cfg) return;
    setDraft(toDraft(cfg));
    setShowKey(false);
    setErr(null);
    setSaveOk(false);
    setTestResult(null);
    setPatchHint(null);
  }

  function logout() {
    clearToken();
    setUser(null);
    router.refresh();
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-bg3">
        <div className="p-8 text-sm text-muted">{loading ? "Loading…" : "Redirecting…"}</div>
      </div>
    );
  }

  if (!draft) {
    return (
      <div className="min-h-screen bg-bg3">
        <div className="p-8 text-sm text-muted">Loading…</div>
      </div>
    );
  }

  const secretsOk = cfg?.secrets_key_present ?? false;
  const isSuperadmin = user.role === "superadmin";
  const canUseOwnProvider = secretsOk;
  const mode = draft.mode;
  const modelsUnlocked = cfg?.last_test_ok === true || testResult?.ok === true;
  const llmRows = billing?.usage_breakdown_recent?.rows ?? [];
  const roleTokens = (() => {
    const out = {
      extraction: 0,
      gardener: 0,
      synthesis: 0,
      audio: 0,
      vision: 0,
      embeddings: 0,
      other: 0,
    };
    for (const row of llmRows) {
      const op = `${row.operation || ""}`.toLowerCase();
      const t = row.tokens || 0;
      if (op.includes("embed")) {
        out.embeddings += t;
      } else if (op.includes("extract")) {
        out.extraction += t;
      } else if (op.includes("garden")) {
        out.gardener += t;
      } else if (op.includes("audio") || op.includes("transcrib")) {
        out.audio += t;
      } else if (op.includes("vision") || op.includes("ocr")) {
        out.vision += t;
      } else if (op.includes("synth")) {
        out.synthesis += t;
      } else {
        out.other += t;
      }
    }
    return out;
  })();
  const llmTotal =
    roleTokens.extraction +
    roleTokens.gardener +
    roleTokens.synthesis +
    roleTokens.audio +
    roleTokens.vision +
    roleTokens.other;
  const embTotal = roleTokens.embeddings;
  const totalUsed = llmTotal + embTotal;
  const planMonthly = billing?.plan?.monthly_tokens ?? 0;
  const progressPct = planMonthly > 0 ? Math.min(100, Math.round((totalUsed / planMonthly) * 100)) : 0;
  const dirty = (() => {
    if (!cfg) return false;
    const base = toDraft(cfg);
    return JSON.stringify({ ...draft, api_key: draft.api_key ? "__set__" : "" }) !== JSON.stringify({ ...base, api_key: "" });
  })();

  return (
    <div className="llm-page min-h-screen bg-bg3">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instances}
        agentCount={agents}
        storedFilesCount={filesCount}
        isSuperadmin={isSuperadmin}
        onLogout={logout}
      />
      <div className="main">
        <div className="topbar">
          <div className="breadcrumb">
            <span>Dashboard</span><span className="sep">›</span><span>Settings</span><span className="sep">›</span><span className="cur">LLM Access</span>
          </div>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-xs inline-flex items-center gap-1.5" onClick={() => setHelpOpen(true)}>
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              <span>What is this?</span>
              {hasHelpForPage ? <span className="h-2 w-2 rounded-full bg-[#639922]" aria-hidden /> : null}
            </button>
            <div className="token-pill">
              <span>Tokens</span>
              <div className="token-bar"><div className="token-fill" style={{ width: `${progressPct}%` }} /></div>
              <span>{progressPct}%</span>
            </div>
          </div>
        </div>
        <form className="page-layout" onSubmit={onSave}>
          <div className="content">
            <h1 className="page-title">Language model (LLM) access</h1>
            <p className="page-desc">
              Choose how Mnemoniqa accesses language models. Use the platform&apos;s shared access or connect your own OpenAI-compatible provider — then LLM calls are billed directly to your provider and cost <strong>0 tokens</strong> from your Mnemoniqa balance.
            </p>

            {err ? <div className="status-row sr-err">{err}</div> : null}
            {!secretsOk ? (
              <div className="info-box ib-amber">
                Storing your provider API key is unavailable on this deployment. Ask your administrator to verify server configuration for secure credential storage.
              </div>
            ) : null}
            <div className="mode-cards">
              <button
                type="button"
                className={clsx("mode-card", mode === "platform" && "active")}
                onClick={() => {
                  setTestResult(null);
                  setDraft((d) => (d ? { ...d, mode: "platform" } : d));
                }}
              >
                <div className="mode-check">{mode === "platform" ? "✓" : ""}</div>
                <div className="mode-title">Platform access</div>
                <div className="mode-desc">Managed endpoint and defaults from Mnemoniqa.</div>
                <div className="mode-badge green">Default · Included in plan</div>
              </button>
              <button
                type="button"
                disabled={!canUseOwnProvider}
                className={clsx("mode-card", mode === "byok" && "active", !canUseOwnProvider && "disabled")}
                onClick={() => setDraft((d) => (d ? { ...d, mode: "byok" } : d))}
              >
                <div className="mode-check">{mode === "byok" ? "✓" : ""}</div>
                <div className="mode-title">Your own provider</div>
                <div className="mode-desc">OpenAI-compatible endpoint. LLM cost is paid directly to your provider.</div>
                <div className="mode-badge blue">0 platform tokens · your endpoint</div>
              </button>
            </div>

            <ProviderRegistryPanel />
            {mode === "platform" ? (
              <>
                <div className="info-box ib-green">Platform access is active. All LLM calls route through server-managed access.</div>
                <div className="section">
                  <div className="section-head"><div className="title">Current status</div></div>
                  <div className="section-body">
                    <div className="conn-card">
                      <div className="dot ok" />
                      <div className="conn-info">
                        <div className="name">Platform LLM gateway</div>
                        <div className="url">server-configured</div>
                        <div className="meta">Healthy connection</div>
                      </div>
                      <div className="badge ok">Connected</div>
                    </div>
                  </div>
                </div>
                <div className="section">
                  <div className="section-head"><div className="title">Token usage this month</div></div>
                  <div className="section-body usage-grid">
                    <div className="usage-card">
                      <div className="u-title">LLM operations</div>
                      <div className="u-row"><span>Extraction (SGR)</span><span>{n(roleTokens.extraction)}</span></div>
                      <div className="u-row"><span>Gardener</span><span>{n(roleTokens.gardener)}</span></div>
                      <div className="u-row"><span>Synthesis (Agent)</span><span>{n(roleTokens.synthesis)}</span></div>
                      <div className="u-row"><span>Audio transcription</span><span>{n(roleTokens.audio)}</span></div>
                      <div className="u-row"><span>Vision OCR</span><span>{n(roleTokens.vision)}</span></div>
                      <div className="u-row"><span>Search, indexing &amp; storage (estimated)</span><span>{n(roleTokens.other)}</span></div>
                      <div className="u-row total"><span>Total</span><span>{n(llmTotal)}</span></div>
                    </div>
                    <div className="usage-card">
                      <div className="u-title">Embeddings</div>
                      <div className="u-row"><span>Embedding tokens</span><span>{n(embTotal)}</span></div>
                      <div className="u-row total"><span>Total</span><span>{n(embTotal)}</span></div>
                      <div className="bar"><div className="bar-fill" style={{ width: `${progressPct}%` }} /></div>
                      <div className="meta">{n(totalUsed)} used · of {n(planMonthly)} plan</div>
                    </div>
                  </div>
                </div>
                <div className="section">
                  <div className="section-head"><div className="title">Default models</div><span className="muted">Platform gateway</span></div>
                  <div className="section-body">
                    <p className="text-[12px] text-muted leading-relaxed">
                      Model IDs for platform-managed access are set by the operator (database-backed gateway or server environment). They are not edited on this page.
                    </p>
                    {isSuperadmin ? (
                      <p className="mt-2 text-[12px]">
                        <Link className="text-[#185fa5] underline" href="/superadmin/llm-platform">
                          Open superadmin LLM gateway settings
                        </Link>
                      </p>
                    ) : null}
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="info-box ib-amber"><strong>0 token LLM billing mode:</strong> requests use your provider; platform token balance is not consumed for LLM operations.</div>
                <div className="section">
                  <div className="section-head">
                    <div className="title">Endpoint</div>
                    <span className={clsx("badge", testResult?.ok ? "ok" : "idle")}>{testResult?.ok ? "Connected" : "Not connected"}</span>
                  </div>
                  <div className="section-body">
                    <div className="fr">
                      <label>Base URL</label>
                      <input className="fi mono" value={draft.base_url} onChange={(e) => setDraft({ ...draft, base_url: e.target.value })} placeholder="https://api.openai.com/v1" />
                    </div>
                    <div className="fr">
                      <label>API Key</label>
                      <div className="fi-wrap">
                        <input
                          className="fi mono"
                          type={showKey ? "text" : "password"}
                          value={draft.api_key}
                          onChange={(e) => setDraft({ ...draft, api_key: e.target.value })}
                          placeholder={cfg?.has_api_key ? "Leave blank to keep existing key" : "sk-..."}
                        />
                        <button type="button" className="btn-xs in" onClick={() => setShowKey((v) => !v)}>{showKey ? "Hide" : "Show"}</button>
                      </div>
                    </div>
                    <div className="fr">
                      <label>Provider name</label>
                      <input className="fi" value={draft.provider} onChange={(e) => setDraft({ ...draft, provider: e.target.value })} placeholder="OpenAI-compatible" />
                    </div>
                    <div className="conn-card">
                      <div className={clsx("dot", testing ? "checking" : testResult?.ok ? "ok" : "idle")} />
                      <div className="conn-info">
                        <div className="name">{draft.provider || "Provider"}</div>
                        <div className="url">{draft.base_url || "not configured"}</div>
                        <div className="meta">
                          {testing ? "Testing connection…" : testResult ? `${testResult.message}${testResult.latency_ms ? ` · ${testResult.latency_ms} ms` : ""}` : cfg?.last_test_at ? `Last checked ${cfg.last_test_at}` : "Not tested yet"}
                        </div>
                      </div>
                      <button type="button" className="btn-xs" onClick={() => void testConnection()} disabled={testing}>
                        {testing ? "Testing…" : "Test connection"}
                      </button>
                    </div>
                    <p className="mt-3 text-[11px] leading-snug text-muted">
                      After a successful connection test, save to store your key and keep <strong>Your own provider</strong> selected. Until you save, the server still stores the previous mode.
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button type="submit" className="btn primary" disabled={saving || !dirty || !canUseOwnProvider}>
                        {saving ? "Saving…" : saveOk ? "Saved ✓" : "Save provider settings"}
                      </button>
                    </div>
                  </div>
                </div>
                <div className="section">
                  <div className="section-head">
                    <div className="title">Model mapping</div>
                    {modelsUnlocked ? (
                      <button
                        type="button"
                        className="btn-xs"
                        disabled={providerModels.length === 0}
                        onClick={applyRecommendedBYOKModels}
                        title="Fills mappings from your provider list: low-cost models for extraction and gardener triage, capable models for gardener refactor, compilation, and reflective, plus chat, embeddings, audio, and vision when available."
                      >
                        Apply recommended models
                      </button>
                    ) : null}
                  </div>
                  {!modelsUnlocked ? (
                    <p className="section-body border-b border-border text-[12px] text-amber-800">
                      Run <strong>Test connection</strong> successfully to unlock model fields. Chat and embedding models default to common placeholders until you tune them.
                    </p>
                  ) : null}
                  {patchHint ? (
                    <p className="section-body border-b border-border py-2 text-[12px] text-[#3b6d11]">{patchHint}</p>
                  ) : null}
                  {modelsUnlocked ? (
                    <div className="section-body border-b border-border py-3 text-[12px] leading-snug" style={{ background: "#f0f4fb", borderColor: "#c8d8f0", color: "#1d3a6b" }}>
                      <strong className="font-medium">Save on gardener usage.</strong> Wiki memory runs <em>triage</em> often (cheap batch proposals) and <em>refactor</em> only when needed (higher-quality edits). Use a smaller, faster model for <strong>Gardener triage</strong> and keep a stronger model for <strong>Gardener refactor</strong>—same pattern as the platform gateway. If triage is left empty, your chat model is used as a fallback.
                    </div>
                  ) : null}
                  <datalist id="user-byok-models">{providerModels.map((m) => <option key={m} value={m} />)}</datalist>
                  <div className="section-body table">
                    {([
                      ["Extraction (SGR)", "fast model · lower cost", "extraction_model"],
                      ["Gardener triage", "Phase 0 · batch proposals · pick the cheapest that works", "gardener_triage_model"],
                      ["Gardener refactor", "Phase 1 · merge/refine · use a capable model", "gardener_refactor_model"],
                      ["Compilation", "smart synthesis", "compilation_model"],
                      ["Reflective", "smart analysis", "reflective_model"],
                      ["Synthesis", "assistant / chat", "chat_model"],
                      ["Embeddings", "vector search", "embedding_model"],
                      ["Audio transcription", "optional", "audio_model"],
                      ["Vision OCR", "optional", "vision_model"],
                    ] as Array<[string, string, DraftModelKey]>).map(([role, hint, key]) => (
                      <div className="row input" key={key}>
                        <div className="role">{role}<span>{hint}</span></div>
                        <input
                          list="user-byok-models"
                          className="model-input"
                          value={draft[key]}
                          disabled={!modelsUnlocked}
                          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
                          placeholder="model-id"
                        />
                        <div className="rtype">Mapped</div>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="section">
                  <div className="section-head"><div className="title">Fallback behaviour</div></div>
                  <div className="section-body">
                    <div className="toggle-row">
                      <div><div className="t-label">Fall back to platform on error</div><div className="t-desc">Retry via platform access if provider fails.</div></div>
                      <button type="button" className={clsx("tgl", draft.fallback_to_platform ? "on" : "off")} onClick={() => setDraft({ ...draft, fallback_to_platform: !draft.fallback_to_platform })} />
                    </div>
                    <div className="toggle-row">
                      <div><div className="t-label">Alert on provider errors</div><div className="t-desc">Enable notification on repeated provider failures.</div></div>
                      <button type="button" className={clsx("tgl", draft.alert_on_provider_error ? "on" : "off")} onClick={() => setDraft({ ...draft, alert_on_provider_error: !draft.alert_on_provider_error })} />
                    </div>
                  </div>
                </div>
              </>
            )}
          </div>
          <div className="save-bar">
            <button type="button" className="btn ghost" onClick={discardChanges} disabled={!dirty || saving}>Discard changes</button>
            <button type="submit" className={clsx("btn primary", saveOk && "ok")} disabled={saving || !dirty || (mode === "byok" && !canUseOwnProvider)}>
              {saving ? "Saving…" : saveOk ? "Saved ✓" : "Save settings"}
            </button>
          </div>
        </form>
      </div>
      <style jsx>{`
        .main{margin-left:220px;min-height:100vh;display:flex;flex-direction:column}
        .topbar{height:52px;background:#fff;border-bottom:1px solid #e8e7e3;padding:0 24px;display:flex;align-items:center;justify-content:space-between}
        .breadcrumb{font-size:12px;color:#888780;display:flex;gap:6px;align-items:center}.breadcrumb .cur{color:#1a1a1a;font-weight:500}.breadcrumb .sep{color:#d3d1c7}
        .token-pill{display:flex;align-items:center;gap:6px;font-size:11px;background:#f8f8f7;border:1px solid #e8e7e3;border-radius:999px;padding:4px 9px;color:#5f5e5a}
        .token-bar{width:44px;height:3px;background:#d3d1c7;border-radius:2px;overflow:hidden}.token-fill{height:100%;background:#1a1a1a}
        .page-layout{display:flex;flex:1}
        .content{flex:1;max-width:760px;padding:28px 24px 90px}
        .page-title{font-size:18px;font-weight:500;margin-bottom:4px}.page-desc{font-size:13px;color:#888780;line-height:1.5;margin-bottom:18px}
        .mode-cards{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:12px 0 18px}
        .mode-card{position:relative;border:1.5px solid #e8e7e3;border-radius:12px;background:#fff;padding:16px;text-align:left}
        .mode-card.active{border-color:#1a1a1a}.mode-card.disabled{opacity:.45}
        .mode-check{position:absolute;right:14px;top:14px;width:18px;height:18px;border-radius:50%;border:1px solid #d3d1c7;display:flex;align-items:center;justify-content:center;font-size:11px}
        .mode-card.active .mode-check{background:#1a1a1a;color:#fff;border-color:#1a1a1a}
        .mode-title{font-size:13px;font-weight:500;margin-bottom:4px}.mode-desc{font-size:12px;color:#888780;line-height:1.45}
        .mode-badge{display:inline-block;margin-top:8px;font-size:10px;padding:2px 7px;border-radius:4px}.mode-badge.green{background:#eaf3de;color:#3b6d11}.mode-badge.blue{background:#e6f1fb;color:#185fa5}
        .info-box{padding:10px 13px;border-radius:8px;border:1px solid #c8d8f0;background:#f0f4fb;color:#1d3a6b;font-size:12px;line-height:1.5;margin-bottom:14px}
        .ib-amber{background:#fffbeb;border-color:#fde68a;color:#92400e}.ib-green{background:#f0fdf4;border-color:#bbf7d0;color:#14532d}
        .section{background:#fff;border:1px solid #e8e7e3;border-radius:12px;margin-bottom:14px;overflow:hidden}
        .section-head{padding:14px 16px;border-bottom:1px solid #e8e7e3;display:flex;align-items:center;justify-content:space-between}.section-head .title{font-size:12px;font-weight:500;text-transform:uppercase;color:#5f5e5a;letter-spacing:.05em}.muted{font-size:11px;color:#888780}
        .section-body{padding:16px}.usage-grid{display:grid;grid-template-columns:1fr 1fr;gap:10px}
        .usage-card{border:1px solid #e8e7e3;border-radius:8px;padding:12px 14px}.u-title{font-size:10px;text-transform:uppercase;color:#888780;letter-spacing:.06em;margin-bottom:8px}
        .u-row{display:flex;justify-content:space-between;font-size:12px;padding:3px 0;color:#5f5e5a}.u-row span:last-child{font-family:monospace;color:#1a1a1a}
        .u-row.total{margin-top:6px;padding-top:6px;border-top:1px solid #e8e7e3;font-weight:600}
        .bar{height:3px;background:#f3f2ef;border-radius:2px;margin-top:8px;overflow:hidden}.bar-fill{height:100%;background:#1a1a1a}.meta{font-size:10px;color:#888780;margin-top:4px}
        .conn-card{display:flex;align-items:center;gap:12px;padding:12px 14px;border:1px solid #e8e7e3;border-radius:8px;background:#fff}
        .dot{width:8px;height:8px;border-radius:50%}.dot.ok{background:#639922}.dot.idle{background:#888780}.dot.checking{background:#ba7517;animation:blink 1s infinite}
        @keyframes blink{0%,100%{opacity:1}50%{opacity:.3}}
        .conn-info{flex:1;min-width:0}.name{font-size:13px;font-weight:500}.url{font-size:11px;color:#888780;font-family:monospace;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.conn-info .meta{font-size:10px;color:#888780}
        .badge{font-size:11px;border:1px solid #e8e7e3;border-radius:6px;padding:5px 12px;background:#f8f8f7;color:#888780}.badge.ok{background:#eaf3de;border-color:#c0dd97;color:#3b6d11}.badge.idle{background:#f8f8f7}
        .fr{margin-bottom:14px}.fr:last-child{margin-bottom:0}.fr label{display:block;font-size:12px;color:#5f5e5a;margin-bottom:5px}
        .fi{width:100%;height:34px;border:1px solid #d3d1c7;border-radius:8px;padding:0 11px;font-size:13px;background:#fff}.fi:focus{outline:none;border-color:#888}
        .mono{font-family:monospace;font-size:12px}.fi-wrap{position:relative}.fi-wrap .in{position:absolute;right:8px;top:50%;transform:translateY(-50%)}
        .table .row{display:grid;grid-template-columns:180px 1fr 100px;gap:10px;align-items:center;padding:10px 0;border-bottom:1px solid #e8e7e3}
        .table .row:last-child{border-bottom:none}.role{font-size:12px;color:#5f5e5a}.role span{display:block;font-size:10px;color:#888780}
        .model{font-family:monospace;font-size:12px}.rtype{text-align:right;font-size:10px;color:#888780}
        .model-input{height:30px;border:1px solid #d3d1c7;border-radius:6px;padding:0 9px;font-size:12px}
        .toggle-row{display:flex;justify-content:space-between;gap:16px;padding:12px 0;border-bottom:1px solid #e8e7e3}.toggle-row:last-child{border-bottom:none}
        .t-label{font-size:13px;font-weight:500}.t-desc{font-size:11px;color:#888780}
        .tgl{width:32px;height:18px;border-radius:9px;position:relative;background:#d3d1c7}
        .tgl:after{content:'';position:absolute;width:12px;height:12px;border-radius:50%;background:#fff;top:3px;left:3px;transition:left .15s}.tgl.on{background:#1a1a1a}.tgl.on:after{left:17px}
        .save-bar{position:fixed;left:220px;right:0;bottom:0;background:#fff;border-top:1px solid #e8e7e3;padding:14px 24px;display:flex;justify-content:flex-end;gap:8px;z-index:20}
        .btn{border-radius:8px;padding:7px 14px;font-size:13px;font-weight:500;border:1px solid transparent}
        .btn.ghost{border-color:#d3d1c7;background:transparent;color:#5f5e5a}.btn.primary{background:#1a1a1a;color:#fff}.btn.primary.ok{background:#3b6d11}
        .btn-xs{padding:4px 10px;border:1px solid #d3d1c7;border-radius:5px;background:transparent;font-size:11px;color:#5f5e5a}
        .status-row{display:flex;align-items:center;gap:8px;padding:10px 12px;border-radius:8px;font-size:12px;margin-bottom:10px}
        .sr-err{background:#fef2f2;border:1px solid #fecaca;color:#a32d2d}
      `}</style>
      <PageHelpDrawer open={helpOpen} path={pathname ?? "/settings/llm"} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
