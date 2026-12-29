"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getToken } from "@/lib/token";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
type Provider = { id: string; display_name: string; provider_type: string; base_url: string; enabled: boolean; has_credentials: boolean; scope_type: string };
type Model = { id: string; model_id: string; display_name: string; capabilities: string[]; enabled: boolean; manual: boolean };
type Route = { operation: string; provider_id: string; model_id: string; proxy_id?: string | null };
type RouteDraft = { providerID: string; modelID: string; proxyID: string };
type Proxy = { id: string; display_name: string; protocol: string; host: string; port: number; enabled: boolean; last_check_ok?: boolean | null; last_check_message?: string };

type ModelPickerProps = {
  models: Model[];
  value: string;
  disabled: boolean;
  onSelect: (modelID: string) => void;
};

function ModelPicker({ models, value, disabled, onSelect }: ModelPickerProps) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [highlightedIndex, setHighlightedIndex] = useState(0);
  const containerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const selectedModel = models.find((model) => model.id === value);
  const normalizedQuery = query.trim().toLowerCase();
  const filteredModels = normalizedQuery
    ? models.filter((model) => `${model.model_id} ${model.display_name}`.toLowerCase().includes(normalizedQuery))
    : models;

  useEffect(() => {
    function handleOutsideClick(event: MouseEvent) {
      if (containerRef.current && !containerRef.current.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("mousedown", handleOutsideClick);
    return () => document.removeEventListener("mousedown", handleOutsideClick);
  }, []);

  useEffect(() => {
    setHighlightedIndex(0);
  }, [query]);

  function openPicker() {
    if (disabled) return;
    setOpen(true);
    setQuery("");
    setHighlightedIndex(0);
    requestAnimationFrame(() => inputRef.current?.focus());
  }

  function selectModel(modelID: string) {
    onSelect(modelID);
    setQuery("");
    setOpen(false);
  }

  return <div ref={containerRef} className="relative min-w-0">
    <button type="button" className="flex w-full items-center justify-between gap-2 rounded border border-border2 bg-bg px-3 py-2 text-left text-xs disabled:cursor-not-allowed disabled:opacity-50" disabled={disabled} onClick={openPicker}>
      <span className={selectedModel ? "truncate text-text" : "truncate text-subtle"}>{selectedModel ? (selectedModel.display_name || selectedModel.model_id) : "Select model"}</span>
      <span className="shrink-0 text-subtle" aria-hidden>▾</span>
    </button>
    {open ? <div className="absolute z-20 mt-1 w-full min-w-[280px] overflow-hidden rounded border border-border2 bg-bg shadow-lg">
      <div className="border-b border-border2 p-2">
        <input ref={inputRef} type="search" value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); if (event.key === "ArrowDown") { event.preventDefault(); setHighlightedIndex((current) => Math.min(current + 1, Math.max(filteredModels.length - 1, 0))); } if (event.key === "ArrowUp") { event.preventDefault(); setHighlightedIndex((current) => Math.max(current - 1, 0)); } if (event.key === "Enter" && filteredModels[highlightedIndex]) { event.preventDefault(); selectModel(filteredModels[highlightedIndex].id); } }} placeholder="Search models..." className="w-full rounded border border-border2 bg-bg2 px-2 py-1.5 text-xs text-text outline-none" aria-label="Search models" />
      </div>
      <div className="max-h-64 overflow-y-auto py-1" role="listbox" aria-label="Available models">
        {filteredModels.length ? filteredModels.map((model, index) => <button type="button" key={model.id} className={`block w-full px-3 py-2 text-left text-xs hover:bg-bg2 ${index === highlightedIndex || model.id === value ? "bg-bg2 text-text" : "text-text"}`} onMouseEnter={() => setHighlightedIndex(index)} onClick={() => selectModel(model.id)} title={model.model_id}>{model.display_name || model.model_id}</button>) : <div className="px-3 py-3 text-xs text-subtle">No matching models</div>}
      </div>
    </div> : null}
  </div>;
}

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

const openRouterRecommendations: Record<string, string> = {
  extraction_sgr: "openai/gpt-4o-mini",
  gardener: "openai/gpt-4o-mini",
  synthesis_agent: "anthropic/claude-sonnet-5.6",
  audio_transcription: "openai/whisper-1",
  vision_ocr: "google/gemini-2.5-flash-lite",
  embeddings: "openai/text-embedding-3-small",
  search_indexing: "openai/text-embedding-3-small",
  reranking: "cohere/rerank-5-fast",
};

export function ProviderRegistryPanel({ scopeType = "user", scopeID, apiPrefix = "/llm" }: { scopeType?: "user" | "organization" | "platform"; scopeID?: string; apiPrefix?: string }) {
  const token = getToken() ?? "";
  const endpoint = useCallback((path: string) => `${apiPrefix}${path}`, [apiPrefix]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, Model[]>>({});
  const modelsCacheRef = useRef<Record<string, Model[]>>({});
  const loadSequence = useRef(0);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [draftRoutes, setDraftRoutes] = useState<Record<string, RouteDraft>>({});
  const providerLoadSequence = useRef<Record<string, number>>({});
  const [proxies, setProxies] = useState<Proxy[]>([]);
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message: string; latency_ms?: number; proxy_id?: string | null; provider?: string; model?: string; validation?: Record<string, string> }>>({});
  const [settingsReady, setSettingsReady] = useState(false);
  const suffix = `?scope_type=${scopeType}${scopeID ? `&scope_id=${encodeURIComponent(scopeID)}` : ""}`;

  const load = useCallback(async () => {
    if (!token) return;
    const sequence = ++loadSequence.current;
    try {
      const [p, r, proxyList] = await Promise.all([request<Provider[]>(token, `${endpoint("/providers")}${suffix}`), request<Route[]>(token, `${endpoint("/routes")}${suffix}`), request<Proxy[]>(token, `${endpoint("/proxies")}${suffix}`)]);
      if (sequence !== loadSequence.current) return;
      const nextProviders = Array.isArray(p) ? p : [];
      const nextRoutes = Array.isArray(r) ? r : [];
      setProviders(nextProviders); setRoutes(nextRoutes); setProxies(Array.isArray(proxyList) ? proxyList : []);
      const nextDrafts: Record<string, RouteDraft> = {};
      nextRoutes.forEach((route) => { nextDrafts[route.operation] = { providerID: route.provider_id, modelID: route.model_id, proxyID: route.proxy_id ?? "" }; });
      setDraftRoutes(nextDrafts);
      setSettingsReady(true);
    } catch (e) { if (sequence === loadSequence.current) setMessage(e instanceof Error ? e.message : "Could not load provider settings"); }
  }, [endpoint, suffix, token]);
  useEffect(() => { void load(); }, [load]);

  const loadProviderModels = useCallback(async (providerID: string): Promise<Model[]> => {
    if (modelsCacheRef.current[providerID]) return modelsCacheRef.current[providerID];
    const loaded = await request<Model[]>(token, `${endpoint(`/providers/${providerID}/models`)}`);
    const models = (Array.isArray(loaded) ? loaded : []).map((model) => ({ ...model, capabilities: Array.isArray(model.capabilities) ? model.capabilities : [] }));
    modelsCacheRef.current[providerID] = models;
    setModelsByProvider((current) => ({ ...current, [providerID]: models })); return models;
  }, [endpoint, token]);

  useEffect(() => {
    if (!routes.length) return;
    void Promise.all(routes.map((route) => loadProviderModels(route.provider_id).catch(() => [])));
  }, [loadProviderModels, routes]);

  async function selectProvider(operation: string, providerID: string): Promise<void> {
    const sequence = (providerLoadSequence.current[operation] ?? 0) + 1;
    providerLoadSequence.current[operation] = sequence;
    updateDraft(operation, { providerID, modelID: "", proxyID: "" });
    if (!providerID) return;
    try {
      const models = await loadProviderModels(providerID);
      if (providerLoadSequence.current[operation] !== sequence) return;
      const provider = providers.find((item) => item.id === providerID);
      const recommendation = provider?.provider_type === "openrouter" ? openRouterRecommendations[operation] : "";
      const recommendedModel = models.find((model) => model.enabled && model.model_id === recommendation);
      if (recommendedModel) updateDraft(operation, { modelID: recommendedModel.id });
    } catch { if (providerLoadSequence.current[operation] === sequence) setMessage("Could not load provider models"); }
  }

  function updateDraft(operation: string, patch: Partial<RouteDraft>) {
    setDraftRoutes((current) => ({ ...current, [operation]: { providerID: current[operation]?.providerID ?? "", modelID: current[operation]?.modelID ?? "", proxyID: current[operation]?.proxyID ?? "", ...patch } }));
  }

  async function testRoute(operation: string, providerID: string, modelID: string, proxyID: string) {
    if (!providerID || !modelID) return;
    setTesting(operation);
    try {
      const result = await request<{ ok: boolean; message: string; latency_ms?: number; proxy_id?: string | null; provider?: string; model?: string; validation?: Record<string, string> }>(token, endpoint("/routes/test"), { method: "POST", body: JSON.stringify({ scope_type: scopeType, scope_id: scopeID, operation, provider_id: providerID, model_id: modelID, proxy_id: proxyID || null }) });
      setTestResults((current) => ({ ...current, [operation]: result }));
      setMessage(result.message);
    } catch (e) {
      const result = { ok: false, message: e instanceof Error ? e.message : "Model test failed", proxy_id: proxyID || null };
      setTestResults((current) => ({ ...current, [operation]: result }));
      setMessage(result.message);
    } finally {
      setTesting(null);
    }
  }

  async function saveRoute(operation: string, providerID: string, modelID: string, proxyID: string) {
    if (!providerID || !modelID) return;
    setLoading(operation);
    try {
      await request(token, endpoint("/routes"), { method: "PUT", body: JSON.stringify({ scope_type: scopeType, scope_id: scopeID, operation, provider_id: providerID, model_id: modelID, proxy_id: proxyID || undefined }) });
      const savedRoute: Route = { operation, provider_id: providerID, model_id: modelID, proxy_id: proxyID || null };
      setRoutes((current) => [...current.filter((route) => route.operation !== operation), savedRoute]);
      setDraftRoutes((current) => ({ ...current, [operation]: { providerID, modelID, proxyID } }));
      setMessage(`${operation} routing saved.`);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not save routing"); }
    finally { setLoading(null); }
  }

  return <section className="min-w-0 rounded-xl border border-border bg-bg p-4 sm:p-5"><div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-medium text-text">Model routing</h2><p className="mt-1 text-xs text-subtle">Each operation has its own provider, model and proxy. Choose a model from the complete provider catalog or use the recommended model.</p></div>{message ? <span className="text-xs text-subtle">{message}</span> : null}</div><div className="mt-4 divide-y divide-border">{operations.map(([operation, label]) => { const capability = operation === "embeddings" || operation === "search_indexing" ? "embeddings" : operation === "audio_transcription" ? "audio_transcription" : operation === "vision_ocr" ? "vision" : operation === "reranking" ? "reranking" : "chat"; const route = routes.find((item) => item.operation === operation); const draft = draftRoutes[operation]; const providerID = draft?.providerID ?? route?.provider_id ?? ""; const selectedModelID = draft?.modelID ?? route?.model_id ?? ""; const proxyID = draft?.proxyID ?? route?.proxy_id ?? ""; const provider = providers.find((item) => item.id === providerID); const models = providerID ? (modelsByProvider[providerID] ?? []) : []; const compatible = models.filter((model) => model.enabled && model.capabilities.includes(capability)); const recommendation = provider?.provider_type === "openrouter" ? openRouterRecommendations[operation] : ""; const recommendedModel = compatible.find((model) => model.model_id === recommendation); return <div key={operation} className="grid min-w-0 gap-2 py-4 md:grid-cols-[minmax(160px,190px)_minmax(0,1fr)_minmax(0,1fr)_minmax(150px,180px)]"><div className="min-w-0 self-center text-sm text-text">{label}</div><select className="rounded border border-border2 bg-bg px-3 py-2 text-xs" value={providerID} disabled={!settingsReady} onChange={(e) => { void selectProvider(operation, e.target.value); }}><option value="">Select provider</option>{providers.filter((item) => item.enabled).map((item) => <option key={item.id} value={item.id}>{item.display_name}</option>)}</select><div className="min-w-0"><ModelPicker models={compatible} value={selectedModelID} disabled={!providerID || compatible.length === 0 || loading === operation} onSelect={(modelID) => updateDraft(operation, { modelID })} />{recommendation ? <div className="mt-1 flex flex-wrap items-center gap-2 text-[11px] text-subtle"><span>Recommended: <span className="font-mono">{recommendation}</span></span>{recommendedModel && selectedModelID !== recommendedModel.id ? <button type="button" className="text-blue-700 underline" onClick={() => updateDraft(operation, { modelID: recommendedModel.id })}>Use recommendation</button> : null}</div> : null}</div><select className="rounded border border-border2 bg-bg px-3 py-2 text-xs" value={proxyID} disabled={!providerID} onChange={(e) => updateDraft(operation, { proxyID: e.target.value })}><option value="">Direct connection</option>{proxies.filter((proxy) => proxy.enabled).map((proxy) => <option key={proxy.id} value={proxy.id}>{proxy.display_name}</option>)}</select><div className="text-[11px] text-subtle md:col-span-4">{providerID ? `Capability: ${capability} · ${compatible.length} compatible model${compatible.length === 1 ? "" : "s"}` : "Select a provider for this operation"}</div><div className="flex flex-wrap justify-end gap-2 md:col-span-4"><button type="button" className="rounded border border-border2 px-3 py-1.5 text-xs text-text disabled:opacity-50" disabled={!providerID || !selectedModelID || testing === operation} onClick={() => void testRoute(operation, providerID, selectedModelID, proxyID)}>{testing === operation ? "Testing…" : "Test model"}</button><button type="button" className="rounded bg-[#1a1a1a] px-3 py-1.5 text-xs text-white disabled:opacity-50" disabled={!providerID || !selectedModelID || loading === operation} onClick={() => void saveRoute(operation, providerID, selectedModelID, proxyID)}>{loading === operation ? "Saving…" : "Save routing"}</button></div>{testResults[operation] ? <div className={`text-[11px] md:col-span-4 ${testResults[operation].ok ? "text-green-700" : "text-red-700"}`}>{testResults[operation].ok ? "✓ " : "✗ "}{testResults[operation].message}{testResults[operation].latency_ms != null ? ` · ${testResults[operation].latency_ms} ms` : ""}{testResults[operation].proxy_id ? " · proxy enabled" : " · direct connection"}{testResults[operation].provider ? ` · ${testResults[operation].provider}` : ""}{testResults[operation].model ? ` / ${testResults[operation].model}` : ""}{testResults[operation].validation ? ` · ${Object.entries(testResults[operation].validation).filter(([, value]) => value && value !== "valid" && value !== "pending" && value !== "not configured").map(([key, value]) => `${key}: ${value}`).join("; ")}` : ""}</div> : null}</div>; })}</div></section>;
}
