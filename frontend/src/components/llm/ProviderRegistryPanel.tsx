"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { getToken } from "@/lib/token";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
type Provider = { id: string; display_name: string; provider_type: string; base_url: string; enabled: boolean; has_credentials: boolean; scope_type: string; proxy_id?: string | null; last_check_ok?: boolean | null; last_check_message?: string; last_check_latency_ms?: number | null };
type Model = { id: string; model_id: string; display_name: string; capabilities: string[]; embedding_dimensions?: number | null; enabled: boolean; manual: boolean };
type Route = { operation: string; provider_id: string; model_id: string; proxy_id?: string | null };
type RouteDraft = { providerID: string; modelID: string; proxyID: string };
type Proxy = { id: string; display_name: string; protocol: string; host: string; port: number; enabled: boolean; proxy_urls?: string[]; active_url?: string | null; auto_failover?: boolean; last_check_ok?: boolean | null; last_check_message?: string; last_check_latency_ms?: number | null };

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

const capabilities = ["chat", "embeddings", "audio_transcription", "vision"] as const;
const supportedProviderTypes = [["openai", "OpenAI"], ["openrouter", "OpenRouter"], ["openai_compatible", "OpenAI-compatible"], ["ollama", "Ollama"], ["deepseek", "DeepSeek"]] as const;
const providerCapabilities: Record<string, readonly string[]> = {
  openai: capabilities,
  openrouter: capabilities,
  openai_compatible: capabilities,
  ollama: ["chat", "embeddings", "vision"],
  deepseek: ["chat"],
};
const operations = [
  ["extraction_sgr", "Extraction (SGR)", "chat"], ["gardener", "Gardener", "chat"], ["synthesis_agent", "Synthesis (Agent)", "chat"],
  ["audio_transcription", "Audio transcription", "audio_transcription"], ["vision_ocr", "Vision OCR", "vision"], ["embeddings", "Embeddings", "embeddings"],
] as const;

const openRouterRecommendations: Record<string, string> = {
  extraction_sgr: "openai/gpt-4o-mini",
  gardener: "openai/gpt-4o-mini",
  synthesis_agent: "anthropic/claude-sonnet-5.6",
  audio_transcription: "openai/whisper-1",
  vision_ocr: "google/gemini-2.5-flash-lite",
  embeddings: "openai/text-embedding-3-small",
};

export function ProviderRegistryPanel({ scopeType = "user", scopeID, apiPrefix = "/llm", personalProxyEnabled = false }: { scopeType?: "user" | "organization" | "platform"; scopeID?: string; apiPrefix?: string; personalProxyEnabled?: boolean }) {
  const token = getToken() ?? "";
  const canManageProxies = scopeType !== "user" || personalProxyEnabled;
  const endpoint = useCallback((path: string) => `${apiPrefix}${path}`, [apiPrefix]);
  const [providers, setProviders] = useState<Provider[]>([]);
  const providersRef = useRef<Provider[]>([]);
  providersRef.current = providers;
  const [modelsByProvider, setModelsByProvider] = useState<Record<string, Model[]>>({});
  const modelsCacheRef = useRef<Record<string, Model[]>>({});
  const loadSequence = useRef(0);
  const [routes, setRoutes] = useState<Route[]>([]);
  const [draftRoutes, setDraftRoutes] = useState<Record<string, RouteDraft>>({});
  const providerLoadSequence = useRef<Record<string, number>>({});
  const [proxies, setProxies] = useState<Proxy[]>([]);
  const [proxyCheckBusy, setProxyCheckBusy] = useState<Record<string, boolean>>({});
  const [proxyCheckStatus, setProxyCheckStatus] = useState<Record<string, { ok: boolean; message: string; latency_ms?: number }>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState<string | null>(null);
  const [testing, setTesting] = useState<string | null>(null);
  const [testResults, setTestResults] = useState<Record<string, { ok: boolean; message: string; latency_ms?: number; proxy_id?: string | null; provider?: string; model?: string; validation?: Record<string, string> }>>({});
  const [settingsReady, setSettingsReady] = useState(false);
  const [editingProvider, setEditingProvider] = useState<Provider | null>(null);
  const [providerName, setProviderName] = useState("");
  const [providerType, setProviderType] = useState("openai_compatible");
  const [baseURL, setBaseURL] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [providerEnabled, setProviderEnabled] = useState(true);
  const [providerAction, setProviderAction] = useState<string | null>(null);
  const [providerStatuses, setProviderStatuses] = useState<Record<string, { ok: boolean; message: string; latency_ms?: number; modelCount?: number }>>({});
  const providerActionSequence = useRef<Record<string, number>>({});
  const [modelsLoadingID, setModelsLoadingID] = useState<string | null>(null);
  const [selectedProviderID, setSelectedProviderID] = useState("");
  const [manualModelID, setManualModelID] = useState("");
  const [manualModelName, setManualModelName] = useState("");
  const [manualCapabilities, setManualCapabilities] = useState<string[]>([]);
  const [embeddingDimensions, setEmbeddingDimensions] = useState("");
  const [proxyName, setProxyName] = useState("");
  const [proxyURLs, setProxyURLs] = useState("");
  const [proxyActiveURL, setProxyActiveURL] = useState("");
  const [proxyAutoFailover, setProxyAutoFailover] = useState(true);
  const [editingProxyID, setEditingProxyID] = useState<string | null>(null);
  const [proxyEnabled, setProxyEnabled] = useState(true);
  const routeDraftSequence = useRef<Record<string, number>>({});
  const testSequence = useRef<Record<string, number>>({});
  const suffix = `?scope_type=${scopeType === "user" ? "user" : scopeType}${scopeType === "user" || !scopeID ? "" : `&scope_id=${encodeURIComponent(scopeID)}`}`;

  const load = useCallback(async () => {
    if (!token) return;
    setMessage(null);
    const sequence = ++loadSequence.current;
    setSettingsReady(false);
    operations.forEach(([operation]) => { routeDraftSequence.current[operation] = (routeDraftSequence.current[operation] ?? 0) + 1; testSequence.current[operation] = (testSequence.current[operation] ?? 0) + 1; });
    setProviders([]); setRoutes([]); setDraftRoutes({}); setProxies([]); setModelsByProvider({}); modelsCacheRef.current = {}; setTestResults({});
    try {
      const [p, r, proxyList] = await Promise.all([request<Provider[]>(token, `${endpoint("/providers")}${suffix}`), request<Route[]>(token, `${endpoint("/routes")}${suffix}`), request<Proxy[]>(token, `${endpoint("/proxies")}${suffix}`)]);
      if (sequence !== loadSequence.current) return;
      const nextProviders = Array.isArray(p) ? p : [];
      const nextRoutes = Array.isArray(r) ? r : [];
      setProviders(nextProviders); setRoutes(nextRoutes); setProxies(Array.isArray(proxyList) ? proxyList : []);
      const nextDrafts: Record<string, RouteDraft> = {};
      nextRoutes.forEach((route) => {
        const provider = nextProviders.find((item) => item.id === route.provider_id && item.enabled);
        nextDrafts[route.operation] = provider
          ? { providerID: route.provider_id, modelID: route.model_id, proxyID: route.proxy_id ?? "" }
          : { providerID: "", modelID: "", proxyID: "" };
      });
      setDraftRoutes(nextDrafts);
      setSettingsReady(true);
    } catch (e) { if (sequence === loadSequence.current) setMessage(e instanceof Error ? e.message : "Could not load provider settings"); }
  }, [endpoint, suffix, token]);
  useEffect(() => { void load(); }, [load]);

  const loadProviderModels = useCallback(async (providerID: string): Promise<Model[]> => {
    if (modelsCacheRef.current[providerID]) return modelsCacheRef.current[providerID];
    const loaded = await request<Model[]>(token, `${endpoint(`/providers/${providerID}/models`)}`);
    const provider = providersRef.current.find((item) => item.id === providerID);
    const supported = providerCapabilities[provider?.provider_type ?? ""] ?? ["chat"];
    const models = (Array.isArray(loaded) ? loaded : []).map((model) => ({ ...model, capabilities: Array.isArray(model.capabilities) ? model.capabilities.filter((capability) => capabilities.includes(capability as typeof capabilities[number]) && supported.includes(capability)) : [] }));
    modelsCacheRef.current[providerID] = models;
    setModelsByProvider((current) => ({ ...current, [providerID]: models })); return models;
  }, [endpoint, token]);

  useEffect(() => {
    if (!routes.length) return;
    void Promise.all(routes.map((route) => loadProviderModels(route.provider_id).catch(() => [])));
  }, [loadProviderModels, routes]);

  function resetProviderForm() { setEditingProvider(null); setProviderName(""); setProviderType("openai_compatible"); setBaseURL(""); setApiKey(""); setProviderEnabled(true); }

  function editProvider(provider: Provider) { setEditingProvider(provider); setProviderName(provider.display_name); setProviderType(provider.provider_type); setBaseURL(provider.base_url); setProviderEnabled(provider.enabled); setApiKey(""); setMessage(null); }

  async function setProviderProxy(provider: Provider, useProxy: boolean) {
    const proxyID = useProxy ? proxies.find((proxy) => proxy.enabled)?.id : undefined;
    if (useProxy && (!canManageProxies || !proxyID)) { setMessage("An enabled proxy and proxy entitlement are required for provider checks and model fetching."); return; }
    if (useProxy && (provider.scope_type !== scopeType || !proxies.some((proxy) => proxy.id === proxyID && proxy.enabled))) { setMessage("Choose an enabled proxy available in this provider scope."); return; }
    try {
      const updated = await request<Provider>(token, endpoint(`/providers/${provider.id}`), { method: "PATCH", body: JSON.stringify({ use_proxy: useProxy, ...(useProxy ? { proxy_id: proxyID } : {}) }) });
      setProviders((current) => current.map((item) => item.id === provider.id ? updated : item));
      setEditingProvider((current) => current?.id === provider.id ? updated : current);
      setMessage(useProxy ? "Proxy enabled for provider checks and model fetching." : "Direct connection enabled for provider checks and model fetching.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not update provider proxy"); }
  }

  async function saveProvider() {
    setMessage(null);
    if (!supportedProviderTypes.some(([value]) => value === providerType)) { setMessage("Choose a supported provider type before saving."); return; }
    const body = editingProvider
      ? { display_name: providerName.trim(), provider_type: providerType, base_url: baseURL.trim(), enabled: providerEnabled, api_key: apiKey.trim() || undefined }
      : { scope_type: scopeType, scope_id: scopeID, display_name: providerName.trim(), provider_type: providerType, base_url: baseURL.trim(), api_key: apiKey.trim() };
    try {
      await request<Provider>(token, endpoint(`/providers${editingProvider ? `/${editingProvider.id}` : ""}`), { method: editingProvider ? "PATCH" : "POST", body: JSON.stringify(body) });
      resetProviderForm(); modelsCacheRef.current = {}; setModelsByProvider({}); await load(); setMessage(editingProvider ? "Provider updated." : "Provider saved.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not save provider"); }
  }

  async function openModelCatalog(providerID: string) {
    setSelectedProviderID(providerID);
    setManualModelID(""); setManualModelName(""); setManualCapabilities([]); setEmbeddingDimensions("");
    setModelsLoadingID(providerID);
    try { await loadProviderModels(providerID); }
    catch (e) { setProviderStatuses((current) => ({ ...current, [providerID]: { ok: false, message: e instanceof Error ? e.message : "Could not load model catalog" } })); }
    finally { setModelsLoadingID((current) => current === providerID ? null : current); }
  }

  async function checkProvider(provider: Provider, fetchModels: boolean) {
    const sequence = (providerActionSequence.current[provider.id] ?? 0) + 1;
    providerActionSequence.current[provider.id] = sequence;
    const action = `${provider.id}:${fetchModels ? "catalog" : "check"}`;
    setProviderAction(action);
    setProviderStatuses((current) => { const next = { ...current }; delete next[provider.id]; return next; });
    try {
      const result = await request<{ ok: boolean; message: string; latency_ms?: number; models?: string[] }>(token, endpoint(`/providers/${provider.id}/${fetchModels ? "fetch-models" : "check"}`), { method: "POST" });
      let modelCount = result.models?.length;
      if (fetchModels && result.ok) {
        delete modelsCacheRef.current[provider.id];
        const loaded = await loadProviderModels(provider.id);
        modelCount = loaded.length;
      }
      if (providerActionSequence.current[provider.id] === sequence) setProviderStatuses((current) => ({ ...current, [provider.id]: { ok: result.ok, message: result.message || (result.ok ? "Connected" : "Check failed"), latency_ms: result.latency_ms, modelCount } }));
    } catch (e) {
      if (providerActionSequence.current[provider.id] === sequence) setProviderStatuses((current) => ({ ...current, [provider.id]: { ok: false, message: e instanceof Error ? e.message : (fetchModels ? "Could not fetch model catalog" : "Could not test provider connection") } }));
    } finally { if (providerActionSequence.current[provider.id] === sequence) setProviderAction(null); }
  }

  async function toggleProvider(provider: Provider) {
    try { await request(token, endpoint(`/providers/${provider.id}`), { method: "PATCH", body: JSON.stringify({ enabled: !provider.enabled }) }); await load(); setMessage(`${provider.display_name} ${provider.enabled ? "disabled" : "enabled"}.`); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Could not update provider"); }
  }

  async function deleteProvider(provider: Provider) {
    if (!window.confirm(`Delete provider “${provider.display_name}”?`)) return;
    try { await request(token, endpoint(`/providers/${provider.id}`), { method: "DELETE" }); if (selectedProviderID === provider.id) setSelectedProviderID(""); modelsCacheRef.current = {}; setModelsByProvider({}); await load(); setMessage("Provider deleted."); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Could not delete provider"); }
  }

  const selectedProvider = providers.find((provider) => provider.id === selectedProviderID);
  const allowedManualCapabilities = selectedProvider ? (providerCapabilities[selectedProvider.provider_type] ?? ["chat"]) : [];

  async function addManualModel() {
    if (!selectedProviderID || !manualModelID.trim() || manualCapabilities.length === 0 || manualCapabilities.some((capability) => !allowedManualCapabilities.includes(capability))) return;
    try {
      await request<Model>(token, endpoint(`/providers/${selectedProviderID}/models`), { method: "POST", body: JSON.stringify({ model_id: manualModelID.trim(), display_name: manualModelName.trim() || manualModelID.trim(), capabilities: manualCapabilities, embedding_dimensions: manualCapabilities.includes("embeddings") && embeddingDimensions ? Number(embeddingDimensions) : undefined }) });
      setManualModelID(""); setManualModelName(""); setManualCapabilities([]); setEmbeddingDimensions(""); delete modelsCacheRef.current[selectedProviderID]; await loadProviderModels(selectedProviderID); setMessage("Manual model saved.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not save model"); }
  }

  async function toggleModel(model: Model) {
    try { await request(token, endpoint(`/models/${model.id}`), { method: "PATCH", body: JSON.stringify({ enabled: !model.enabled }) }); delete modelsCacheRef.current[selectedProviderID]; await loadProviderModels(selectedProviderID); setMessage(`${model.model_id} ${model.enabled ? "disabled" : "enabled"}.`); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Could not update model"); }
  }

  function editProxy(proxy: Proxy) { setEditingProxyID(proxy.id); setProxyName(proxy.display_name); setProxyURLs(""); setProxyActiveURL(""); setProxyAutoFailover(proxy.auto_failover ?? true); setProxyEnabled(proxy.enabled); setMessage(null); }

  function resetProxyForm() { setEditingProxyID(null); setProxyName(""); setProxyURLs(""); setProxyActiveURL(""); setProxyAutoFailover(true); setProxyEnabled(true); }

  async function saveProxy() {
    const urls = proxyURLs.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    if (!editingProxyID && !urls.length) { setMessage("Enter at least one proxy URL."); return; }
    const body: Record<string, unknown> = { scope_type: scopeType, scope_id: scopeID, display_name: proxyName.trim() || "Personal proxy", protocol: "http", host: "", port: 8080, auto_failover: proxyAutoFailover, enabled: proxyEnabled };
    if (urls.length) { body.proxy_urls = urls; body.active_url = proxyActiveURL.trim() || urls[0]; }
    try { await request<Proxy>(token, endpoint(`/proxies${editingProxyID ? `/${editingProxyID}` : ""}`), { method: editingProxyID ? "PATCH" : "POST", body: JSON.stringify(body) }); resetProxyForm(); await load(); setMessage(editingProxyID ? "Proxy updated." : "Proxy created."); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Could not save proxy"); }
  }

  async function checkProxy(proxy: Proxy) {
    if (proxyCheckBusy[proxy.id]) return;
    setProxyCheckBusy((current) => ({ ...current, [proxy.id]: true }));
    setProxyCheckStatus((current) => { const next = { ...current }; delete next[proxy.id]; return next; });
    try {
      const result = await request<{ ok: boolean; message: string; latency_ms?: number }>(token, endpoint(`/proxies/${proxy.id}/check`), { method: "POST" });
      setProxyCheckStatus((current) => ({ ...current, [proxy.id]: result }));
      setProxies((current) => current.map((item) => item.id === proxy.id ? { ...item, last_check_ok: result.ok, last_check_message: result.message, last_check_latency_ms: result.latency_ms } : item));
    } catch (e) {
      setProxyCheckStatus((current) => ({ ...current, [proxy.id]: { ok: false, message: e instanceof Error ? e.message : "Proxy check failed" } }));
    } finally { setProxyCheckBusy((current) => ({ ...current, [proxy.id]: false })); }
  }

  async function toggleProxy(proxy: Proxy) { try { await request(token, endpoint(`/proxies/${proxy.id}`), { method: "PATCH", body: JSON.stringify({ enabled: !proxy.enabled }) }); await load(); setMessage(`Proxy ${proxy.enabled ? "disabled" : "enabled"}.`); } catch (e) { setMessage(e instanceof Error ? e.message : "Could not update proxy"); } }

  async function deleteProxy(proxy: Proxy) { if (!window.confirm(`Delete proxy “${proxy.display_name}”?`)) return; try { await request(token, endpoint(`/proxies/${proxy.id}`), { method: "DELETE" }); if (editingProxyID === proxy.id) resetProxyForm(); await load(); setMessage("Proxy deleted."); } catch (e) { setMessage(e instanceof Error ? e.message : "Could not delete proxy"); } }

  async function selectProvider(operation: string, providerID: string): Promise<void> {
    const sequence = (providerLoadSequence.current[operation] ?? 0) + 1;
    providerLoadSequence.current[operation] = sequence;
    updateDraft(operation, { providerID, modelID: "", proxyID: "" });
    const draftSequence = routeDraftSequence.current[operation];
    if (!providerID) return;
    try {
      const models = await loadProviderModels(providerID);
      if (providerLoadSequence.current[operation] !== sequence || routeDraftSequence.current[operation] !== draftSequence) return;
      const provider = providers.find((item) => item.id === providerID);
      const recommendation = provider?.provider_type === "openrouter" ? openRouterRecommendations[operation] : "";
      const requiredCapability = operations.find((item) => item[0] === operation)?.[2];
      const recommendedModel = models.find((model) => model.enabled && model.capabilities.includes(requiredCapability ?? "") && model.model_id === recommendation);
      if (recommendedModel) updateDraft(operation, { modelID: recommendedModel.id });
    } catch { if (providerLoadSequence.current[operation] === sequence) setMessage("Could not load provider models"); }
  }

  function updateDraft(operation: string, patch: Partial<RouteDraft>) {
    routeDraftSequence.current[operation] = (routeDraftSequence.current[operation] ?? 0) + 1;
    testSequence.current[operation] = (testSequence.current[operation] ?? 0) + 1;
    setDraftRoutes((current) => ({ ...current, [operation]: { providerID: current[operation]?.providerID ?? "", modelID: current[operation]?.modelID ?? "", proxyID: current[operation]?.proxyID ?? "", ...patch } }));
    setTestResults((current) => { const next = { ...current }; delete next[operation]; return next; });
  }

  async function testRoute(operation: string, providerID: string, modelID: string, proxyID: string) {
    const capability = operations.find((item) => item[0] === operation)?.[2];
    const model = (modelsByProvider[providerID] ?? []).find((item) => item.id === modelID);
    if (!providerID || !providers.some((item) => item.id === providerID && item.enabled) || !model?.enabled || !model.capabilities.includes(capability ?? "") || (proxyID && !canManageProxies)) return;
    const sequence = (testSequence.current[operation] ?? 0) + 1;
    testSequence.current[operation] = sequence;
    setTesting(operation);
    try {
      const result = await request<{ ok: boolean; message: string; latency_ms?: number; proxy_id?: string | null; provider?: string; model?: string; validation?: Record<string, string> }>(token, endpoint("/routes/test"), { method: "POST", body: JSON.stringify({ scope_type: scopeType, scope_id: scopeID, operation, provider_id: providerID, model_id: modelID, proxy_id: proxyID || null }) });
      if (testSequence.current[operation] !== sequence) return;
      if (result.ok) {
        if (testSequence.current[operation] !== sequence) return;
        const savedRoute: Route = { operation, provider_id: providerID, model_id: modelID, proxy_id: proxyID || null };
        setRoutes((current) => [...current.filter((route) => route.operation !== operation), savedRoute]);
        setDraftRoutes((current) => ({ ...current, [operation]: { providerID, modelID, proxyID } }));
        const selectedProxy = proxies.find((proxy) => proxy.id === proxyID);
        result.message = `Route tested and saved${selectedProxy ? ` via ${selectedProxy.display_name}` : " (direct)"}.`;
      }
      if (testSequence.current[operation] === sequence) { setTestResults((current) => ({ ...current, [operation]: result })); setMessage(result.message); }
    } catch (e) {
      const result = { ok: false, message: e instanceof Error ? e.message : "Model test failed", proxy_id: proxyID || null };
      if (testSequence.current[operation] === sequence) { setTestResults((current) => ({ ...current, [operation]: result })); setMessage(result.message); }
    } finally {
      if (testSequence.current[operation] === sequence) setTesting((current) => current === operation ? null : current);
    }
  }

  async function saveRoute(operation: string, providerID: string, modelID: string, proxyID: string) {
    const capability = operations.find((item) => item[0] === operation)?.[2];
    const model = (modelsByProvider[providerID] ?? []).find((item) => item.id === modelID);
    if (!providerID || !providers.some((item) => item.id === providerID && item.enabled) || !model?.enabled || !model.capabilities.includes(capability ?? "") || (proxyID && !canManageProxies)) return;
    const sequence = routeDraftSequence.current[operation];
    setLoading(operation);
    try {
      await request(token, endpoint("/routes"), { method: "PUT", body: JSON.stringify({ scope_type: scopeType, scope_id: scopeID, operation, provider_id: providerID, model_id: modelID, proxy_id: proxyID || undefined }) });
      if (routeDraftSequence.current[operation] !== sequence) return;
      const savedRoute: Route = { operation, provider_id: providerID, model_id: modelID, proxy_id: proxyID || null };
      setRoutes((current) => [...current.filter((route) => route.operation !== operation), savedRoute]);
      setDraftRoutes((current) => ({ ...current, [operation]: { providerID, modelID, proxyID } }));
      setMessage(`${operation} routing saved.`);
    } catch (e) { if (routeDraftSequence.current[operation] === sequence) setMessage(e instanceof Error ? e.message : "Could not save routing"); }
    finally { if (routeDraftSequence.current[operation] === sequence) setLoading((current) => current === operation ? null : current); }
  }

  return (
    <section className="min-w-0 rounded-xl border border-border bg-bg p-4 sm:p-5">
      <div className="flex flex-wrap items-center justify-between gap-3"><div><h2 className="font-medium text-text">Your provider registry &amp; routing</h2><p className="mt-1 text-xs text-subtle">Requests use your configured routes only. Missing routes do not fall back to platform access.</p></div>{message ? <span role="status" className="text-xs text-subtle">{message}</span> : null}</div>
      <section className="mt-4 rounded-lg border border-border2 p-3">
        <h3 className="font-medium text-text">Providers</h3><p className="mt-1 text-xs text-subtle">Credentials are encrypted and are not shown again.</p>
        <div className="mt-3 grid gap-2 md:grid-cols-2"><input className="w-full rounded border border-border2 bg-bg px-3 py-2 text-xs" aria-label="Provider name" placeholder="Provider name" value={providerName} onChange={(event) => setProviderName(event.target.value)} /><select className="w-full rounded border border-border2 bg-bg px-3 py-2 text-xs" aria-label="Provider type" value={supportedProviderTypes.some(([value]) => value === providerType) ? providerType : ""} onChange={(event) => setProviderType(event.target.value)}><option value="" disabled>Select a supported provider type</option>{supportedProviderTypes.map(([value, label]) => <option key={value} value={value}>{label}</option>)}</select><input className="w-full rounded border border-border2 bg-bg px-3 py-2 font-mono text-xs" aria-label="Provider base URL" placeholder="Base URL" value={baseURL} onChange={(event) => setBaseURL(event.target.value)} /><input className="w-full rounded border border-border2 bg-bg px-3 py-2 font-mono text-xs" aria-label="Provider API key" type="password" placeholder={editingProvider ? "Leave blank to keep saved key" : "API key"} value={apiKey} onChange={(event) => setApiKey(event.target.value)} />{editingProvider ? <label className="flex items-center gap-2 text-xs text-text"><input type="checkbox" checked={providerEnabled} onChange={(event) => setProviderEnabled(event.target.checked)} />Enabled</label> : null}</div>
        <div className="mt-3 flex gap-2"><button type="button" className="rounded bg-[#1a1a1a] px-3 py-2 text-xs text-white disabled:opacity-50" disabled={!providerName.trim() || !baseURL.trim() || !supportedProviderTypes.some(([value]) => value === providerType) || (!editingProvider && !apiKey.trim())} onClick={() => void saveProvider()}>{editingProvider ? "Save provider changes" : "Add provider"}</button>{editingProvider ? <button type="button" className="rounded border border-border2 px-3 py-2 text-xs" onClick={resetProviderForm}>Cancel</button> : null}</div>
        {providers.length === 0 ? <p className="mt-3 rounded border border-dashed border-border2 px-3 py-4 text-xs text-subtle">No providers yet. Add a provider above before selecting or saving routes.</p> : null}
        <div className="mt-3 grid gap-2 md:grid-cols-2">{providers.map((provider) => { const status = providerStatuses[provider.id]; const checking = providerAction?.startsWith(`${provider.id}:`) === true; return <div key={provider.id} className="rounded border border-border2 p-3"><div className="flex items-center justify-between gap-2"><div className="min-w-0"><strong className="text-xs text-text">{provider.display_name}</strong><div className="truncate font-mono text-[10px] text-subtle">{provider.provider_type} · {provider.base_url} · {provider.has_credentials ? "credentials saved" : "credentials missing"}</div></div><span className={provider.enabled ? "text-xs text-green-700" : "text-xs text-subtle"}>{provider.enabled ? "Enabled" : "Disabled"}</span></div><div className="mt-2 flex flex-wrap items-center gap-2"><label className="flex items-center gap-1.5 text-[11px] text-subtle" title={canManageProxies ? "Use the selected proxy for provider checks and model catalog fetching" : "Personal proxy management is not included in your plan"}><input type="checkbox" checked={Boolean(provider.proxy_id)} disabled={(!canManageProxies && !provider.proxy_id) || providerAction !== null || (!provider.proxy_id && !proxies.some((proxy) => proxy.enabled))} onChange={(event) => void setProviderProxy(provider, event.target.checked)} />Use proxy for checks and model fetching</label>{provider.proxy_id ? <span className="text-[10px] text-subtle">{proxies.find((proxy) => proxy.id === provider.proxy_id)?.display_name ?? "Proxy assigned"}</span> : null}<button type="button" className="rounded border border-border2 px-2 py-1 text-[11px] disabled:opacity-50" disabled={providerAction !== null || !provider.has_credentials} title={!provider.has_credentials ? "Save provider credentials first" : "Test provider credentials and endpoint"} onClick={() => void checkProvider(provider, false)}>{providerAction === `${provider.id}:check` ? "Testing…" : "Test connection"}</button><button type="button" className="rounded border border-border2 px-2 py-1 text-[11px] disabled:opacity-50" disabled={providerAction !== null || !provider.has_credentials} title={!provider.has_credentials ? "Save provider credentials first" : "Fetch and update the provider model catalog"} onClick={() => void checkProvider(provider, true)}>{providerAction === `${provider.id}:catalog` ? "Fetching…" : "Fetch model catalog"}</button><button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" disabled={modelsLoadingID === provider.id} onClick={() => void openModelCatalog(provider.id)}>{modelsLoadingID === provider.id ? "Loading models…" : "Models"}</button><button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={() => editProvider(provider)}>Edit</button><button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={() => void toggleProvider(provider)}>{provider.enabled ? "Disable" : "Enable"}</button><button type="button" className="rounded border border-red-200 px-2 py-1 text-[11px] text-red-700" onClick={() => void deleteProvider(provider)}>Delete</button></div><p role="status" aria-live="polite" className={`mt-2 text-[11px] ${status ? status.ok ? "text-green-700" : "text-red-700" : provider.last_check_ok === false ? "text-red-700" : provider.last_check_ok ? "text-green-700" : "text-subtle"}`}>{checking ? providerAction === `${provider.id}:catalog` ? "Fetching model catalog…" : "Testing connection…" : status ? `${status.ok ? "Success" : "Failed"}: ${status.message}${status.latency_ms != null ? ` · ${status.latency_ms} ms` : ""}${status.modelCount != null ? ` · ${status.modelCount} models loaded` : ""}` : provider.last_check_message ?? "Not checked yet"}</p></div>; })}</div>
        {selectedProviderID ? <div className="mt-3 rounded border border-border2 bg-bg2/30 p-3"><div className="flex items-center justify-between"><h4 className="text-xs font-medium text-text">Model catalog · {providers.find((provider) => provider.id === selectedProviderID)?.display_name}</h4><button type="button" className="text-xs text-subtle underline" onClick={() => setSelectedProviderID("")}>Close</button></div>
          <div className="mt-3 grid gap-2 md:grid-cols-2"><input className="w-full rounded border border-border2 bg-bg px-3 py-2 text-xs" aria-label="Model ID" placeholder="Model ID" value={manualModelID} onChange={(event) => setManualModelID(event.target.value)} /><input className="w-full rounded border border-border2 bg-bg px-3 py-2 text-xs" aria-label="Model display name" placeholder="Display name (optional)" value={manualModelName} onChange={(event) => setManualModelName(event.target.value)} /></div>
          <div className="mt-2 flex flex-wrap gap-3 text-[11px]">{capabilities.filter((capability) => allowedManualCapabilities.includes(capability)).map((capability) => <label key={capability} className="flex items-center gap-1 text-text"><input type="checkbox" checked={manualCapabilities.includes(capability)} onChange={(event) => setManualCapabilities((current) => event.target.checked ? [...current, capability] : current.filter((item) => item !== capability))} />{capability}</label>)}</div>
          {manualCapabilities.includes("embeddings") ? <input className="mt-2 w-40 rounded border border-border2 bg-bg px-3 py-2 text-xs" aria-label="Embedding dimensions" type="number" min="1" placeholder="Embedding dimensions" value={embeddingDimensions} onChange={(event) => setEmbeddingDimensions(event.target.value)} /> : null}
          <button type="button" className="mt-2 rounded bg-[#1a1a1a] px-3 py-2 text-xs text-white disabled:opacity-50" disabled={!manualModelID.trim() || !manualCapabilities.length || (Boolean(embeddingDimensions) && Number(embeddingDimensions) < 1)} onClick={() => void addManualModel()}>Add manual model</button>
          {modelsLoadingID === selectedProviderID ? <p className="mt-3 text-xs text-subtle">Loading model catalog…</p> : null}{!modelsLoadingID && (modelsByProvider[selectedProviderID] ?? []).length === 0 ? <p className="mt-3 text-xs text-subtle">No catalog models loaded yet. Fetch the provider catalog or add a manual model.</p> : null}<div className="mt-3 divide-y divide-border">{(modelsByProvider[selectedProviderID] ?? []).map((model) => <div key={model.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-xs"><div><span className="font-mono text-text">{model.model_id}</span><span className="ml-2 text-subtle">{model.display_name}{model.manual ? " · manual" : " · catalog"}</span><div className="text-[10px] text-subtle">{model.capabilities.length ? model.capabilities.join(" · ") : "No supported capabilities — blocked from routing"}{model.embedding_dimensions ? ` · ${model.embedding_dimensions} dimensions` : ""}</div></div><button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={() => void toggleModel(model)}>{model.enabled ? "Disable" : "Enable"}</button></div>)}</div>
        </div> : null}
      </section>
      <section className="mt-3 rounded-lg border border-border2 p-3"><div className="flex items-center justify-between gap-2"><div><h3 className="font-medium text-text">Personal proxies</h3><p className="mt-1 text-xs text-subtle">Proxy controls follow your current plan entitlement.</p></div><span className={`rounded px-2 py-1 text-[10px] ${personalProxyEnabled ? "bg-green-50 text-green-700" : "bg-bg2 text-subtle"}`}>{personalProxyEnabled ? "Included in plan" : "Not included in plan"}</span></div>
        {canManageProxies ? <><div className="mt-3 grid gap-2 md:grid-cols-2"><input className="rounded border border-border2 bg-bg px-3 py-2 text-xs" aria-label="Proxy pool name" placeholder="Proxy pool name" value={proxyName} onChange={(event) => setProxyName(event.target.value)} /><div><textarea className="w-full rounded border border-border2 bg-bg px-3 py-2 font-mono text-xs" aria-label="Proxy URLs" placeholder={editingProxyID ? "Enter replacement URLs (one per line)" : "Proxy URLs (one per line)"} value={proxyURLs} onChange={(event) => setProxyURLs(event.target.value)} />{editingProxyID ? <p className="mt-1 text-[10px] text-subtle">Write-only: saved proxy URLs are not returned by the API. Leave blank to keep the existing pool; enter URLs to replace it.</p> : null}</div><select className="rounded border border-border2 bg-bg px-3 py-2 text-xs" aria-label="Active proxy URL" value={proxyActiveURL} onChange={(event) => setProxyActiveURL(event.target.value)}><option value="">Use first URL</option>{proxyURLs.split(/\r?\n/).map((url) => url.trim()).filter(Boolean).map((url) => <option key={url} value={url}>{url}</option>)}</select><label className="flex items-center gap-2 text-xs text-text"><input type="checkbox" checked={proxyAutoFailover} onChange={(event) => setProxyAutoFailover(event.target.checked)} />Automatic failover</label>{editingProxyID ? <label className="flex items-center gap-2 text-xs text-text"><input type="checkbox" checked={proxyEnabled} onChange={(event) => setProxyEnabled(event.target.checked)} />Enabled</label> : null}</div><div className="mt-2 flex gap-2"><button type="button" className="rounded bg-[#1a1a1a] px-3 py-2 text-xs text-white disabled:opacity-50" disabled={!proxyURLs.trim() && !editingProxyID} onClick={() => void saveProxy()}>{editingProxyID ? "Save proxy" : "Add proxy"}</button>{editingProxyID ? <button type="button" className="rounded border border-border2 px-3 py-2 text-xs" onClick={resetProxyForm}>Cancel</button> : null}</div><div className="mt-3 grid gap-2 md:grid-cols-2">{proxies.map((proxy) => <div key={proxy.id} className="rounded border border-border2 p-3"><div className="flex items-center justify-between text-xs"><strong className="text-text">{proxy.display_name}</strong><span className={proxy.enabled ? "text-green-700" : "text-subtle"}>{proxy.enabled ? "Enabled" : "Disabled"}</span></div><div className={`mt-1 text-[10px] ${proxyCheckStatus[proxy.id] ? proxyCheckStatus[proxy.id].ok ? "text-green-700" : "text-red-700" : "text-subtle"}`}>{proxyCheckBusy[proxy.id] ? "Checking proxy health…" : proxyCheckStatus[proxy.id] ? `${proxyCheckStatus[proxy.id].message}${proxyCheckStatus[proxy.id].latency_ms != null ? ` · ${proxyCheckStatus[proxy.id].latency_ms} ms` : ""}` : proxy.last_check_message ?? (proxy.last_check_ok == null ? "Not checked yet" : `${proxy.last_check_ok ? "Available" : "Check failed"}${proxy.last_check_latency_ms != null ? ` · ${proxy.last_check_latency_ms} ms` : ""}`)}</div><div className="mt-2 flex flex-wrap gap-2"><button type="button" disabled={proxyCheckBusy[proxy.id]} className="rounded border border-border2 px-2 py-1 text-[11px] disabled:opacity-50" onClick={() => void checkProxy(proxy)}>{proxyCheckBusy[proxy.id] ? "Checking…" : "Check health"}</button><button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={() => editProxy(proxy)}>Edit</button><button type="button" className="rounded border border-border2 px-2 py-1 text-[11px]" onClick={() => void toggleProxy(proxy)}>{proxy.enabled ? "Disable" : "Enable"}</button><button type="button" className="rounded border border-red-200 px-2 py-1 text-[11px] text-red-700" onClick={() => void deleteProxy(proxy)}>Delete</button></div></div>)}</div></> : <p className="mt-3 text-xs text-subtle">Your current plan does not include personal proxy management. Existing assignments may still appear in route selections.</p>}
      </section>
      <section className="mt-3 rounded-lg border border-border2 p-3"><h3 className="font-medium text-text">Model routing</h3><p className="mt-1 text-xs text-subtle">Choose an enabled provider, a model with the required capability and an optional proxy.</p>{settingsReady && providers.filter((item) => item.enabled).length === 0 ? <p className="mt-3 rounded border border-dashed border-border2 px-3 py-4 text-xs text-subtle">Add and enable a provider above to configure routes. Routing cannot be tested or saved until an enabled provider and compatible model are available.</p> : null}<div className="mt-2 divide-y divide-border">{operations.map(([operation, label, capability]) => { const route = routes.find((item) => item.operation === operation); const draft = draftRoutes[operation]; const providerID = draft?.providerID ?? route?.provider_id ?? ""; const selectedModelID = draft?.modelID ?? route?.model_id ?? ""; const proxyID = draft?.proxyID ?? route?.proxy_id ?? ""; const provider = providers.find((item) => item.id === providerID); const models = providerID ? (modelsByProvider[providerID] ?? []) : []; const compatible = models.filter((model) => model.enabled && model.capabilities.includes(capability)); const recommendation = provider?.provider_type === "openrouter" ? openRouterRecommendations[operation] : ""; const recommended = compatible.find((model) => model.model_id === recommendation); return <div key={operation} className="grid min-w-0 gap-2 py-4 md:grid-cols-[minmax(150px,190px)_minmax(0,1fr)_minmax(0,1fr)_minmax(130px,180px)]"><div className="self-center text-sm text-text">{label}</div><select className="rounded border border-border2 bg-bg px-3 py-2 text-xs" value={providerID} disabled={!settingsReady || loading === operation || providers.filter((item) => item.enabled).length === 0} onChange={(event) => void selectProvider(operation, event.target.value)}><option value="">Select provider</option>{providers.filter((item) => item.enabled).map((item) => <option key={item.id} value={item.id}>{item.display_name}</option>)}</select><div className="min-w-0"><ModelPicker models={compatible} value={selectedModelID} disabled={!providerID || !compatible.length || loading === operation} onSelect={(id) => updateDraft(operation, { modelID: id })} />{recommendation ? <div className="mt-1 text-[11px] text-subtle">Recommended: {recommendation}{recommended && selectedModelID !== recommended.id ? <button type="button" className="ml-2 text-blue-700 underline" onClick={() => updateDraft(operation, { modelID: recommended.id })}>Use</button> : null}</div> : null}</div><select className="rounded border border-border2 bg-bg px-3 py-2 text-xs disabled:opacity-50" value={proxyID} disabled={!providerID || !canManageProxies || loading === operation || testing === operation} onChange={(event) => updateDraft(operation, { proxyID: event.target.value })}><option value="">Direct connection</option>{proxies.filter((proxy) => proxy.enabled).map((proxy) => <option key={proxy.id} value={proxy.id}>{proxy.display_name}</option>)}</select><div className="text-[11px] text-subtle md:col-span-4">{providerID ? `Capability: ${capability} · ${compatible.length} compatible model${compatible.length === 1 ? "" : "s"}${proxyID && !canManageProxies ? " · This route uses a proxy not included in your plan; change to direct connection or upgrade before testing or saving." : ""}` : "Select a provider for this operation"}</div><div className="flex justify-end gap-2 md:col-span-4"><button type="button" className="rounded border border-border2 px-3 py-1.5 text-xs disabled:opacity-50" disabled={!providers.some((item) => item.id === providerID && item.enabled) || !compatible.some((model) => model.id === selectedModelID) || (Boolean(proxyID) && !canManageProxies) || testing === operation} onClick={() => void testRoute(operation, providerID, selectedModelID, proxyID)}>{testing === operation ? "Testing…" : "Test model"}</button><button type="button" className="rounded bg-[#1a1a1a] px-3 py-1.5 text-xs text-white disabled:opacity-50" disabled={!providers.some((item) => item.id === providerID && item.enabled) || !compatible.some((model) => model.id === selectedModelID) || (Boolean(proxyID) && !canManageProxies) || loading === operation} onClick={() => void saveRoute(operation, providerID, selectedModelID, proxyID)}>{loading === operation ? "Saving…" : "Save routing"}</button></div>{testResults[operation] ? <div className={`text-[11px] md:col-span-4 ${testResults[operation].ok ? "text-green-700" : "text-red-700"}`}>{testResults[operation].ok ? "✓ " : "✗ "}{testResults[operation].message}{testResults[operation].latency_ms != null ? ` · ${testResults[operation].latency_ms} ms` : ""}</div> : null}</div>; })}</div></section>
    </section>
  );
}
