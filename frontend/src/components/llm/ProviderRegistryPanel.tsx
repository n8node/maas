"use client";

import { useCallback, useEffect, useState } from "react";
import { getToken } from "@/lib/token";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
type Provider = { id: string; display_name: string; provider_type: string; base_url: string; enabled: boolean; has_credentials: boolean; scope_type: string };
type Model = { id: string; model_id: string; display_name: string; capabilities: string[]; enabled: boolean; manual: boolean };
type Route = { operation: string; provider_id: string; model_id: string; proxy_id?: string | null };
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
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, Model[]>>({});
  const [routes, setRoutes] = useState<Route[]>([]);
  const [selectedProviders, setSelectedProviders] = useState<Record<string, string>>({});
  const [selectedModels, setSelectedModels] = useState<Record<string, string>>({});
  const [proxies, setProxies] = useState<Proxy[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const suffix = `?scope_type=${scopeType}${scopeID ? `&scope_id=${encodeURIComponent(scopeID)}` : ""}`;

  const load = useCallback(async () => {
    if (!token) return;
    try {
      const [p, r, proxyList] = await Promise.all([request<Provider[]>(token, `${endpoint("/providers")}${suffix}`), request<Route[]>(token, `${endpoint("/routes")}${suffix}`), request<Proxy[]>(token, `${endpoint("/proxies")}${suffix}`)]);
      setProviders(Array.isArray(p) ? p : []); setRoutes(Array.isArray(r) ? r : []); setProxies(Array.isArray(proxyList) ? proxyList : []);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not load provider settings"); }
  }, [endpoint, suffix, token]);
  useEffect(() => { void load(); }, [load]);

  async function loadProviderModels(providerID: string): Promise<Model[]> {
    if (modelsByProvider[providerID]) return modelsByProvider[providerID];
    const loaded = await request<Model[]>(token, `${endpoint(`/providers/${providerID}/models`)}`);
    const models = (Array.isArray(loaded) ? loaded : []).map((model) => ({ ...model, capabilities: Array.isArray(model.capabilities) ? model.capabilities : [] }));
    setModelsByProvider((current) => ({ ...current, [providerID]: models })); return models;
  }

  async function selectProvider(operation: string, providerID: string): Promise<void> {
    setSelectedProviders((current) => ({ ...current, [operation]: providerID }));
    if (!providerID) return;
    try { await loadProviderModels(providerID); } catch { setMessage("Could not load provider models"); }
  }

  async function saveRoute(operation: string, providerID: string, modelID: string, proxyID: string) {
    if (!providerID || !modelID) return;
    setLoading(operation);
    try { await request(token, endpoint("/routes"), { method: "PUT", body: JSON.stringify({ scope_type: scopeType, scope_id: scopeID, operation, provider_id: providerID, model_id: modelID, proxy_id: proxyID || undefined }) }); setMessage(`${operation} routing saved.`); await load(); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Could not save routing"); }
    finally { setLoading(null); }
  }

  return <section className="min-w-0 rounded-xl border border-border bg-bg p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-medium text-text">Model routing</h2><p className="mt-1 text-xs text-subtle">Each operation has its own provider, model and proxy. Providers without a compatible model are not offered.</p></div>{message ? <span className="text-xs text-subtle">{message}</span> : null}</div><div className="mt-4 divide-y divide-border">{operations.map(([operation, label]) => { const capability = operation === "embeddings" || operation === "search_indexing" ? "embeddings" : operation === "audio_transcription" ? "audio_transcription" : operation === "vision_ocr" ? "vision" : operation === "reranking" ? "reranking" : "chat"; const route = routes.find((item) => item.operation === operation); const providerID = selectedProviders[operation] ?? route?.provider_id ?? ""; const selectedModelID = selectedModels[operation] ?? route?.model_id ?? ""; const models = providerID ? (modelsByProvider[providerID] ?? []) : []; const compatible = models.filter((model) => model.enabled && (model.capabilities.length === 0 || model.capabilities.includes(capability))); const proxyID = route?.proxy_id ?? ""; return <div key={operation} className="grid min-w-0 gap-2 py-4 md:grid-cols-[minmax(160px,190px)_minmax(0,1fr)_minmax(0,1fr)_minmax(150px,180px)]"><div className="min-w-0 self-center text-sm text-text">{label}</div><select className="rounded border border-border2 bg-bg px-3 py-2 text-xs" value={providerID} onChange={(e) => { void selectProvider(operation, e.target.value); }}><option value="">Select provider</option>{providers.filter((item) => item.enabled).map((item) => <option key={item.id} value={item.id}>{item.display_name}</option>)}</select><select className="rounded border border-border2 bg-bg px-3 py-2 text-xs" value={selectedModelID} disabled={!providerID || compatible.length === 0 || loading === operation} onChange={(e) => { setSelectedModels((current) => ({ ...current, [operation]: e.target.value })); void saveRoute(operation, providerID, e.target.value, proxyID); }}><option value="">{providerID && compatible.length === 0 ? "No compatible model" : "Select model"}</option>{compatible.map((model) => <option key={model.id} value={model.id}>{model.display_name || model.model_id}</option>)}</select><select className="rounded border border-border2 bg-bg px-3 py-2 text-xs" value={proxyID} disabled={!providerID} onChange={(e) => { if (route?.model_id) void saveRoute(operation, providerID, route.model_id, e.target.value); }}><option value="">Direct connection</option>{proxies.filter((proxy) => proxy.enabled).map((proxy) => <option key={proxy.id} value={proxy.id}>{proxy.display_name}</option>)}</select><div className="text-[11px] text-subtle md:col-span-4">{providerID ? `Capability: ${capability} · ${compatible.length} compatible model${compatible.length === 1 ? "" : "s"}` : "Select a provider for this operation"}</div></div>; })}</div></section>;
}
