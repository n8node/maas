"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";

import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import {
  billingMeRequest,
  getUserLLMSettings,
  listAgents,
  listInstances,
  meRequest,
  patchUserLLMSettings,
  storedFilesOverviewRequest,
  type UserLLMSettingsDTO,
  type MeUser,
} from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function LLMSettingsPage() {
  const router = useRouter();
  const token = getToken() ?? "";

  const [user, setUser] = useState<MeUser | null>(null);
  const [instances, setInstances] = useState(0);
  const [agents, setAgents] = useState(0);
  const [filesCount, setFilesCount] = useState<number | null>(null);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [cfg, setCfg] = useState<UserLLMSettingsDTO | null>(null);

  const [mode, setMode] = useState<"platform" | "byok">("platform");
  const [baseURL, setBaseURL] = useState("");
  const [chatModel, setChatModel] = useState("");
  const [embeddingModel, setEmbeddingModel] = useState("");
  const [apiKey, setApiKey] = useState("");

  const load = useCallback(async () => {
    if (!token) return;
    setErr(null);
    try {
      const [st, inst, ag, bill, overview] = await Promise.all([
        getUserLLMSettings(token),
        listInstances(token).catch(() => []),
        listAgents(token).catch(() => []),
        billingMeRequest(token).catch(() => null),
        storedFilesOverviewRequest(token).catch(() => null),
      ]);
      setCfg(st);
      setMode(st.mode === "byok" ? "byok" : "platform");
      setBaseURL(st.base_url ?? "");
      setChatModel(st.chat_model ?? "");
      setEmbeddingModel(st.embedding_model ?? "");
      setApiKey("");
      setInstances(Array.isArray(inst) ? inst.length : 0);
      setAgents(Array.isArray(ag) ? ag.length : 0);
      setFilesCount(overview?.total_files ?? null);
      if (bill?.plan) setPlanLabel(`${bill.plan.name} plan`);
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
    if (!loading && !user && !getToken()) {
      router.replace("/login");
    }
  }, [loading, user, router]);

  async function onSave(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    setSaving(true);
    setErr(null);
    try {
      if (mode === "platform") {
        await patchUserLLMSettings(token, { mode: "platform" });
      } else {
        await patchUserLLMSettings(token, {
          mode: "byok",
          base_url: baseURL.trim(),
          chat_model: chatModel.trim(),
          embedding_model: embeddingModel.trim(),
          api_key: apiKey.trim() || undefined,
        });
      }
      await load();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  function logout() {
    clearToken();
    setUser(null);
    router.refresh();
  }

  if (!user) {
    return (
      <div className="min-h-screen bg-bg3 pl-[220px]">
        <div className="p-8 text-sm text-muted">{loading ? "Loading…" : "Redirecting…"}</div>
      </div>
    );
  }

  const secretsOk = cfg?.secrets_key_present ?? false;

  const isSuperadmin = user.role === "superadmin";

  return (
    <div className="min-h-screen bg-bg3 pl-[220px]">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instances}
        agentCount={agents}
        storedFilesCount={filesCount}
        isSuperadmin={isSuperadmin}
        onLogout={logout}
      />
      <main className="mx-auto max-w-[720px] px-7 py-8">
        <div className="mb-6 flex flex-wrap items-baseline justify-between gap-3">
          <div>
            <h1 className="text-[15px] font-medium text-ink">Language model (LLM) access</h1>
            <p className="mt-1 max-w-xl text-[13px] text-muted">
              Use the platform defaults or connect your own OpenAI-compatible endpoint. When you use your own access, usage is billed as{" "}
              <span className="font-medium text-ink">0</span> against your Mnemoniqa token balance (you pay your provider directly).
            </p>
          </div>
          <Link href="/" className="text-[12px] text-accent hover:underline">
            ← Overview
          </Link>
        </div>

        {!secretsOk ? (
          <div className="mb-6 space-y-2 rounded-lg border border-warn-border bg-warn-bg px-4 py-3 text-[12px] leading-relaxed text-warn-text">
            <p className="font-medium text-[#633806]">Personal LLM provider is almost ready — one server setting is missing</p>
            <p>
              Your own API key from another provider is supported. It must be stored encrypted in the database, so the{" "}
              <strong>Mnemoniqa server</strong> needs a one-time encryption secret:{" "}
              <code className="rounded bg-bg2 px-1 font-mono text-[11px]">USER_LLM_SECRETS_KEY</code>. That is <strong>not</strong> your provider&apos;s key — it is a random key only for this deployment (see{" "}
              <code className="rounded bg-bg2 px-1 font-mono text-[11px]">.env.example</code>
              ). Whoever runs this instance (you on a VPS or locally) adds it to <code className="rounded bg-bg2 px-1 font-mono text-[11px]">.env</code> and restarts the backend; then you can save your provider URL and key here.
            </p>
          </div>
        ) : null}

        {err ? (
          <div className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-[12px] text-error">{err}</div>
        ) : null}

        <form onSubmit={onSave} className="rounded-xl border border-border bg-bg p-5 shadow-sm">
          <div className="space-y-4">
            <div>
              <label className="block text-[10px] font-medium uppercase tracking-wide text-subtle">Mode</label>
              <select
                value={mode}
                onChange={(e) => setMode(e.target.value as "platform" | "byok")}
                className="mt-1.5 w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-[13px] text-ink outline-none focus:border-ink"
              >
                <option value="platform">Platform (shared LLM API access on the server)</option>
                <option value="byok" disabled={!secretsOk}>
                  Personal endpoint (your base URL + key)
                </option>
              </select>
            </div>

            {mode === "byok" ? (
              <>
                <div>
                  <label className="block text-[10px] font-medium uppercase tracking-wide text-subtle">Base URL</label>
                  <input
                    value={baseURL}
                    onChange={(e) => setBaseURL(e.target.value)}
                    placeholder="https://api.example.com/v1"
                    className="mt-1.5 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] text-ink outline-none focus:border-ink"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium uppercase tracking-wide text-subtle">Chat model id</label>
                  <input
                    value={chatModel}
                    onChange={(e) => setChatModel(e.target.value)}
                    placeholder="e.g. gpt-4o-mini"
                    className="mt-1.5 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] text-ink outline-none focus:border-ink"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium uppercase tracking-wide text-subtle">Embeddings model id</label>
                  <input
                    value={embeddingModel}
                    onChange={(e) => setEmbeddingModel(e.target.value)}
                    placeholder="Must output 1536 dimensions for RAG in this project"
                    className="mt-1.5 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] text-ink outline-none focus:border-ink"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-medium uppercase tracking-wide text-subtle">API key</label>
                  <input
                    type="password"
                    value={apiKey}
                    onChange={(e) => setApiKey(e.target.value)}
                    placeholder={cfg?.has_api_key ? "Leave blank to keep existing key" : "Required"}
                    autoComplete="off"
                    className="mt-1.5 w-full rounded-lg border border-border2 bg-bg px-3 py-2 font-mono text-[12px] text-ink outline-none focus:border-ink"
                  />
                  {cfg?.has_api_key ? (
                    <p className="mt-1 text-[11px] text-subtle">A key is already stored (encrypted).</p>
                  ) : null}
                </div>
              </>
            ) : null}
          </div>

          <div className="mt-6 flex items-center gap-3">
            <button
              type="submit"
              disabled={saving || (mode === "byok" && !secretsOk)}
              className="rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-white disabled:opacity-50"
            >
              {saving ? "Saving…" : "Save"}
            </button>
            {cfg?.updated_at ? (
              <span className="text-[11px] text-subtle">Last updated {cfg.updated_at || "—"}</span>
            ) : null}
          </div>
        </form>
      </main>
    </div>
  );
}
