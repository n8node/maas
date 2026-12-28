"use client";

import { useCallback, useEffect, useState } from "react";
import { getToken } from "@/lib/token";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";

type Provider = { id: string; display_name: string; provider_type: string; base_url: string; enabled: boolean; has_credentials: boolean; scope_type: string };
type Model = { id: string; model_id: string; display_name: string; capabilities: string[]; embedding_dimensions?: number; enabled: boolean; manual: boolean };

async function json<T>(res: Response): Promise<T> {
  const body = (await res.json()) as { data?: T; error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? "Request failed");
  return body.data as T;
}

export default function SuperadminLLMProvidersPage() {
  const token = getToken() ?? "";
  const [providers, setProviders] = useState<Provider[]>([]);
  const [selected, setSelected] = useState<Provider | null>(null);
  const [models, setModels] = useState<Model[]>([]);
  const [displayName, setDisplayName] = useState("OpenRouter");
  const [providerType, setProviderType] = useState("openrouter");
  const [baseUrl, setBaseUrl] = useState("https://openrouter.ai/api/v1");
  const [apiKey, setApiKey] = useState("");
  const [modelID, setModelID] = useState("");
  const [capabilities, setCapabilities] = useState("chat");
  const [message, setMessage] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);

  const load = useCallback(async () => {
    if (!token) return;
    const res = await fetch(`${API_BASE}/admin/llm/providers?scope_type=platform`, { headers: { Authorization: `Bearer ${token}` } });
    setProviders(await json<Provider[]>(res));
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  async function createProvider() {
    setMessage(null);
    try {
      const res = await fetch(`${API_BASE}/admin/llm/providers`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ scope_type: "platform", display_name: displayName, provider_type: providerType, base_url: baseUrl, api_key: apiKey }) });
      await json<Provider>(res);
      setApiKey("");
      await load();
      setMessage("Provider saved. Credentials are stored encrypted and are not displayed again.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not save provider"); }
  }

  async function checkProxy(proxyID: string) {
    try {
      const res = await fetch(`${API_BASE}/admin/llm/proxies/${proxyID}/check`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      const result = await json<{ ok: boolean; message: string }>(res);
      setMessage(result.message);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Proxy check failed"); }
  }

  async function checkProvider(provider: Provider, fetchModels: boolean) {
    setChecking(true);
    try {
      const res = await fetch(`${API_BASE}/admin/llm/providers/${provider.id}/${fetchModels ? "fetch-models" : "check"}`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      const result = await json<{ ok: boolean; message: string; models?: string[] }>(res);
      setMessage(result.message);
      if (fetchModels && result.models) setModels(result.models.map((id) => ({ id, model_id: id, display_name: id, capabilities: [], enabled: true, manual: false })));
    } catch (e) { setMessage(e instanceof Error ? e.message : "Provider check failed"); } finally { setChecking(false); }
  }

  async function toggleModel(model: Model) {
    try {
      await fetch(`${API_BASE}/admin/llm/models/${model.id}`, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !model.enabled }) });
      if (selected) await loadModels(selected);
      setMessage(`${model.model_id} ${model.enabled ? "disabled" : "enabled"}.`);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not update model"); }
  }

  async function loadModels(provider: Provider) {
    setSelected(provider);
    setMessage(null);
    try {
      const res = await fetch(`${API_BASE}/admin/llm/providers/${provider.id}/models`, { headers: { Authorization: `Bearer ${token}` } });
      setModels(await json<Model[]>(res));
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not load models"); }
  }

  async function addManualModel() {
    if (!selected || !modelID.trim()) return;
    try {
      const res = await fetch(`${API_BASE}/admin/llm/providers/${selected.id}/models`, { method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ model_id: modelID.trim(), display_name: modelID.trim(), capabilities: capabilities.split(",").map((v) => v.trim()).filter(Boolean) }) });
      await json<Model>(res);
      setModelID("");
      await loadModels(selected);
      setMessage("Manual model saved.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not save model"); }
  }

  return <div className="mx-auto max-w-4xl text-[13px]">
    <h1 className="text-lg font-medium text-text">LLM Providers</h1>
    <p className="mt-2 text-subtle">Manage encrypted platform provider credentials, models and capabilities. Connection checks and provider-specific adapters remain server-side.</p>
    {message ? <div className="mt-3 rounded-lg border border-border bg-bg2 px-3 py-2 text-subtle">{message}</div> : null}
    <div className="mt-5 grid gap-4 md:grid-cols-[1fr_1fr]">
      <section className="rounded-xl border border-border bg-bg p-5">
        <h2 className="font-medium text-text">Add platform provider</h2>
        <input className="mt-3 w-full rounded border border-border2 bg-bg px-3 py-2" value={displayName} onChange={(e) => setDisplayName(e.target.value)} placeholder="Display name" />
        <select className="mt-2 w-full rounded border border-border2 bg-bg px-3 py-2" value={providerType} onChange={(e) => setProviderType(e.target.value)}><option value="openrouter">OpenRouter</option><option value="openai">OpenAI</option><option value="yandexgpt">YandexGPT</option><option value="gigachat">GigaChat</option><option value="kie_ai">Kie.ai</option><option value="openai_compatible">OpenAI-compatible</option><option value="ollama">Ollama</option></select>
        <input className="mt-2 w-full rounded border border-border2 bg-bg px-3 py-2 font-mono text-xs" value={baseUrl} onChange={(e) => setBaseUrl(e.target.value)} placeholder="Base URL" />
        <input className="mt-2 w-full rounded border border-border2 bg-bg px-3 py-2 font-mono text-xs" type="password" value={apiKey} onChange={(e) => setApiKey(e.target.value)} placeholder="API key" />
        <button className="mt-3 rounded bg-[#1a1a1a] px-3 py-2 text-white" onClick={() => void createProvider()}>Save provider</button>
      </section>
      <section className="rounded-xl border border-border bg-bg p-5">
        <h2 className="font-medium text-text">Providers</h2>
        <div className="mt-3 space-y-2">{providers.map((provider) => <div key={provider.id} className="rounded border border-border2 px-3 py-2"><button className="text-left" onClick={() => void loadModels(provider)}><span className="font-medium">{provider.display_name}</span><span className="ml-2 text-subtle">{provider.provider_type}</span><span className="ml-2 text-xs text-subtle">{provider.has_credentials ? "credentials saved" : "no credentials"}</span></button><div className="mt-2 flex gap-2"><button className="rounded border border-border2 px-2 py-1 text-xs" disabled={checking} onClick={() => void checkProvider(provider, false)}>Test connection</button><button className="rounded border border-border2 px-2 py-1 text-xs" disabled={checking} onClick={() => void checkProvider(provider, true)}>Fetch models</button></div></div>)}</div>
      </section>
    </div>
    {selected ? <section className="mt-4 rounded-xl border border-border bg-bg p-5"><h2 className="font-medium text-text">Models: {selected.display_name}</h2><div className="mt-3 space-y-2">{models.map((model) => <div key={model.id} className="flex items-center justify-between rounded border border-border2 px-3 py-2"><div><span className="font-mono">{model.model_id}</span><span className="ml-3 text-subtle">{model.capabilities.join(", ") || "capabilities not set"}</span>{model.manual ? <span className="ml-2 text-xs text-subtle">manual</span> : null}</div><button className="rounded border border-border2 px-2 py-1 text-xs" onClick={() => void toggleModel(model)}>{model.enabled ? "Disable" : "Enable"}</button></div>)}</div><div className="mt-4 grid gap-2 md:grid-cols-[1fr_1fr_auto]"><input className="rounded border border-border2 bg-bg px-3 py-2 font-mono text-xs" value={modelID} onChange={(e) => setModelID(e.target.value)} placeholder="Manual model ID" /><input className="rounded border border-border2 bg-bg px-3 py-2 text-xs" value={capabilities} onChange={(e) => setCapabilities(e.target.value)} placeholder="chat, embeddings" /><button className="rounded border border-border2 px-3 py-2" onClick={() => void addManualModel()}>Add model</button></div></section> : null}
  </div>;
}
