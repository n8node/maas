"use client";

import { useCallback, useEffect, useState } from "react";
import { getToken } from "@/lib/token";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
type Provider = { id: string; display_name: string; provider_type: string; base_url: string; enabled: boolean; has_credentials: boolean; scope_type: string };
type Model = { id: string; model_id: string; display_name: string; capabilities: string[]; enabled: boolean; manual: boolean };
type Route = { operation: string; provider_id: string; model_id: string };
type Proxy = { id: string; display_name: string; protocol: string; host: string; port: number; enabled: boolean; last_check_ok?: boolean | null; last_check_message?: string };

async function request<T>(token: string, path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, { ...init, headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json", ...(init?.headers ?? {}) } });
  const body = (await res.json()) as { data?: T; error?: { message?: string } };
  if (!res.ok) throw new Error(body.error?.message ?? "Request failed");
  return body.data as T;
}

const operations = [
  ["extraction_sgr", "Extraction (SGR)"], ["gardener", "Gardener"], ["synthesis_agent", "Synthesis (Agent)"],
  ["audio_transcription", "Audio transcription"], ["vision_ocr", "Vision OCR"], ["embeddings", "Embeddings"],
  ["search_indexing", "Search, indexing & storage"], ["reranking", "Reranking"],
] as const;

export function ProviderRegistryPanel({ scopeType = "user", scopeID, apiPrefix = "/llm" }: { scopeType?: "user" | "organization" | "platform"; scopeID?: string; apiPrefix?: string }) {
  const token = getToken() ?? "";
  const endpoint = useCallback((path: string) => `${apiPrefix}${path}`, [apiPrefix]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [models, setModels] = useState<Model[]>([]);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [selectedProvider, setSelectedProvider] = useState("");
  const [message, setMessage] = useState<string | null>(null);
  const [proxies, setProxies] = useState<Proxy[]>([]);
  const [proxyID, setProxyID] = useState("");
  const [selectedModels, setSelectedModels] = useState<Record<string, string>>({});
  const load = useCallback(async () => {
    if (!token) return;
    const suffix = `?scope_type=${scopeType}${scopeID ? `&scope_id=${encodeURIComponent(scopeID)}` : ""}`;
    try {
      const [p, r, proxyList] = await Promise.all([request<Provider[]>(token, `${endpoint("/providers")}${suffix}`), request<Route[]>(token, `${endpoint("/routes")}${suffix}`), request<Proxy[]>(token, `${endpoint("/proxies")}${suffix}`)]);
      const safeProviders = Array.isArray(p) ? p : [];
      const safeRoutes = Array.isArray(r) ? r : [];
      const safeProxies = Array.isArray(proxyList) ? proxyList : [];
      setProviders(safeProviders); setRoutes(safeRoutes); setProxies(safeProxies);
      if (safeProxies[0]) setProxyID((current) => current || safeProxies[0].id);
      if (safeProviders[0]) {
        setSelectedProvider((current) => current || safeProviders[0].id);
        const loaded = await request<Model[]>(token, `${endpoint(`/providers/${safeProviders[0].id}/models`)}`);
        setModels((Array.isArray(loaded) ? loaded : []).map((model) => ({ ...model, capabilities: Array.isArray(model.capabilities) ? model.capabilities : [] })));
      }
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not load provider settings"); }
  }, [scopeID, scopeType, token]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => {
    if (!selectedProvider || !token) return;
    void request<Model[]>(token, `${endpoint(`/providers/${selectedProvider}/models`)}`)
      .then((loaded) => setModels((Array.isArray(loaded) ? loaded : []).map((model) => ({ ...model, capabilities: Array.isArray(model.capabilities) ? model.capabilities : [] }))))
      .catch(() => setModels([]));
  }, [endpoint, selectedProvider, token]);

  async function saveRoute(operation: string, modelID: string) {
    const provider = providers.find((item) => item.id === selectedProvider);
    if (!provider || !modelID) return;
    try { await request(token, endpoint("/routes"), { method: "PUT", body: JSON.stringify({ scope_type: scopeType, scope_id: scopeID, operation, provider_id: provider.id, model_id: modelID, proxy_id: proxyID || undefined }) }); setSelectedModels((current) => ({ ...current, [operation]: modelID })); setMessage(`${operation} routing saved.`); await load(); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Could not save routing"); }
  }

  return <section className="rounded-xl border border-border bg-bg p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-medium text-text">Model routing</h2><p className="mt-1 text-xs text-subtle">Choose a provider and select a model directly in each operation field. The available options come from the provider catalog.</p></div>{message ? <span className="text-xs text-subtle">{message}</span> : null}</div><div className="mt-4 grid gap-2 md:grid-cols-2"><label className="text-xs text-subtle">Provider<select className="mt-1 w-full rounded border border-border2 bg-bg px-3 py-2 text-xs" value={selectedProvider} onChange={(e) => setSelectedProvider(e.target.value)}><option value="">Select provider</option>{providers.filter((p) => p.enabled).map((provider) => <option key={provider.id} value={provider.id}>{provider.display_name} ({provider.provider_type})</option>)}</select></label><label className="text-xs text-subtle">Proxy<select className="mt-1 w-full rounded border border-border2 bg-bg px-3 py-2 text-xs" value={proxyID} onChange={(e) => setProxyID(e.target.value)}><option value="">Direct connection</option>{proxies.filter((proxy) => proxy.enabled).map((proxy) => <option key={proxy.id} value={proxy.id}>{proxy.display_name} ({proxy.protocol}://{proxy.host}:{proxy.port})</option>)}</select></label></div><div className="mt-4 divide-y divide-border">{operations.map(([operation, label]) => { const route = routes.find((item) => item.operation === operation); const selectedModelID = selectedModels[operation] ?? route?.model_id ?? ""; const capability = operation === "embeddings" || operation === "search_indexing" ? "embeddings" : operation === "audio_transcription" ? "audio_transcription" : operation === "vision_ocr" ? "vision" : operation === "reranking" ? "reranking" : "chat"; const compatible = models.filter((model) => model.enabled && (model.capabilities.length === 0 || model.capabilities.includes(capability))); return <div key={operation} className="flex flex-wrap items-center gap-3 py-3"><div className="w-48 text-sm text-text">{label}</div><select className="min-w-64 flex-1 rounded border border-border2 bg-bg px-3 py-2 text-xs" value={selectedModelID} disabled={!selectedProvider || compatible.length === 0} onChange={(e) => { setSelectedModels((current) => ({ ...current, [operation]: e.target.value })); void saveRoute(operation, e.target.value); }}><option value="">Not configured</option>{compatible.map((model) => <option key={model.id} value={model.id}>{model.display_name || model.model_id}</option>)}</select></div>; })}</div></section>;
}
