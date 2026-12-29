"use client";

import { useCallback, useEffect, useState } from "react";
import { getToken } from "@/lib/token";
import { ProviderRegistryPanel } from "@/components/llm/ProviderRegistryPanel";

const API_BASE = process.env.NEXT_PUBLIC_API_URL ?? "/api/v1";
const proxyMessages = {
  saved: "Proxy settings updated.",
  created: "Proxy created.",
  enabled: "Proxy enabled.",
  disabled: "Proxy disabled.",
  deleted: "Proxy deleted.",
  saveError: "Could not save proxy",
  statusError: "Could not change proxy status",
  deleteError: "Could not delete proxy",
};

type Provider = { id: string; display_name: string; provider_type: string; base_url: string; enabled: boolean; has_credentials: boolean; scope_type: string; proxy_id?: string | null; last_check_ok?: boolean | null; last_check_message?: string; last_check_latency_ms?: number | null; last_checked_at?: string | null };
type Model = { id: string; model_id: string; display_name: string; capabilities: string[]; embedding_dimensions?: number; enabled: boolean; manual: boolean };
type Proxy = {
  id: string;
  display_name: string;
  protocol?: string;
  host?: string;
  port?: number;
  enabled: boolean;
  proxy_urls?: string[];
  active_url?: string | null;
  auto_failover?: boolean;
  last_check_ok?: boolean | null;
  last_check_message?: string;
  last_check_latency_ms?: number | null;
  last_checked_at?: string | null;
};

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
  const [deleting, setDeleting] = useState<string | null>(null);
  const [providerStatus, setProviderStatus] = useState<Record<string, { ok: boolean; message: string; latency_ms: number }>>({});
  const [proxies, setProxies] = useState<Proxy[]>([]);
  const [proxyName, setProxyName] = useState("");
  const [proxyURLs, setProxyURLs] = useState("");
  const [proxyActiveURL, setProxyActiveURL] = useState("");
  const [proxyAutoFailover, setProxyAutoFailover] = useState(true);
  const [editingProxyID, setEditingProxyID] = useState<string | null>(null);
  const [proxyEnabled, setProxyEnabled] = useState(true);
  const [proxyStatus, setProxyStatus] = useState<Record<string, { ok: boolean; message: string; latency_ms?: number }>>({});

  const load = useCallback(async () => {
    if (!token) return;
    const [providerRes, proxyRes] = await Promise.all([fetch(`${API_BASE}/admin/llm/providers?scope_type=platform`, { headers: { Authorization: `Bearer ${token}` } }), fetch(`${API_BASE}/admin/llm/proxies?scope_type=platform`, { headers: { Authorization: `Bearer ${token}` } })]);
    const loadedProviders = await json<Provider[]>(providerRes);
    const loadedProxies = await json<Proxy[]>(proxyRes);
    setProviders(Array.isArray(loadedProviders) ? loadedProviders : []);
    setProxies(Array.isArray(loadedProxies) ? loadedProxies : []);
  }, [token]);
  useEffect(() => { void load(); }, [load]);

  function resetProxyForm() {
    setEditingProxyID(null); setProxyName(""); setProxyURLs(""); setProxyActiveURL(""); setProxyAutoFailover(true); setProxyEnabled(true);
  }

  function editProxy(proxy: Proxy) {
    setEditingProxyID(proxy.id); setProxyName(proxy.display_name); setProxyURLs((proxy.proxy_urls ?? []).join("\n") || (proxy.host ? `${proxy.protocol ?? "http"}://${proxy.host}:${proxy.port ?? 8080}` : "")); setProxyActiveURL(proxy.active_url ?? ""); setProxyAutoFailover(proxy.auto_failover ?? true); setProxyEnabled(proxy.enabled); setMessage(null);
  }

  async function saveProxy() {
    const urls = proxyURLs.split(/\r?\n/).map((value) => value.trim()).filter(Boolean);
    const activeURL = proxyActiveURL.trim() || urls[0] || "";
    const payload = { scope_type: "platform", display_name: proxyName.trim() || "Proxy pool", protocol: "http", host: "", port: 8080, proxy_urls: urls, active_url: activeURL, auto_failover: proxyAutoFailover, enabled: proxyEnabled };
    const wasEditing = Boolean(editingProxyID);
    try {
      const res = await fetch(`${API_BASE}/admin/llm/proxies${editingProxyID ? `/${editingProxyID}` : ""}`, { method: editingProxyID ? "PATCH" : "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify(payload) });
      await json<Proxy>(res); resetProxyForm(); await load(); setMessage(wasEditing ? proxyMessages.saved : proxyMessages.created);
    } catch (e) { setMessage(e instanceof Error ? e.message : proxyMessages.saveError); }
  }

  async function toggleProxy(proxy: Proxy) {
    try {
      const res = await fetch(`${API_BASE}/admin/llm/proxies/${proxy.id}`, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ enabled: !proxy.enabled }) });
      await json<Proxy>(res); await load(); setMessage(!proxy.enabled ? proxyMessages.enabled : proxyMessages.disabled);
    } catch (e) { setMessage(e instanceof Error ? e.message : proxyMessages.statusError); }
  }

  async function deleteProxy(proxy: Proxy) {
    if (!window.confirm(`Delete proxy “${proxy.display_name}”?`)) return;
    try { const res = await fetch(`${API_BASE}/admin/llm/proxies/${proxy.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }); await json<{ deleted: boolean }>(res); if (editingProxyID === proxy.id) resetProxyForm(); await load(); setMessage(proxyMessages.deleted); }
    catch (e) { setMessage(e instanceof Error ? e.message : proxyMessages.deleteError); }
  }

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
      setProxyStatus((current) => ({ ...current, [proxyID]: result }));
      await load();
      setMessage(result.message);
    } catch (e) { setMessage(e instanceof Error ? e.message : "Proxy check failed"); }
  }

  async function setProviderProxy(provider: Provider, useProxy: boolean) {
    if (useProxy && !proxies.some((proxy) => proxy.enabled)) {
      setMessage("An active proxy is required to use a proxy for provider checks.");
      return;
    }
    try {
      const proxyID = useProxy ? proxies.find((proxy) => proxy.enabled)?.id ?? null : null;
      const res = await fetch(`${API_BASE}/admin/llm/providers/${provider.id}`, { method: "PATCH", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, body: JSON.stringify({ use_proxy: useProxy, proxy_id: proxyID }) });
      await json<Provider>(res);
      await load();
      setMessage(useProxy ? "Proxy enabled for provider checks and model fetching." : "Direct connection enabled for provider checks and model fetching.");
    } catch (e) { setMessage(e instanceof Error ? e.message : "Could not update provider proxy"); }
  }

  async function checkProvider(provider: Provider, fetchModels: boolean) {
    setChecking(true);
    try {
      const res = await fetch(`${API_BASE}/admin/llm/providers/${provider.id}/${fetchModels ? "fetch-models" : "check"}`, { method: "POST", headers: { Authorization: `Bearer ${token}` } });
      const result = await json<{ ok: boolean; message: string; latency_ms: number; models?: string[] }>(res);
      setProviderStatus((current) => ({ ...current, [provider.id]: { ok: result.ok, message: result.message, latency_ms: result.latency_ms ?? 0 } }));
      setMessage(result.message);
      if (fetchModels && result.models) setModels(result.models.map((id) => ({ id, model_id: id, display_name: id, capabilities: [], enabled: true, manual: false })));
    } catch (e) { setMessage(e instanceof Error ? e.message : "Provider check failed"); } finally { setChecking(false); }
  }

  async function deleteProvider(provider: Provider) {
    if (!window.confirm(`Delete provider “${provider.display_name}”? Models and routes referencing it may block deletion.`)) return;
    setDeleting(provider.id); setMessage(null);
    try { const res = await fetch(`${API_BASE}/admin/llm/providers/${provider.id}`, { method: "DELETE", headers: { Authorization: `Bearer ${token}` } }); await json<{ deleted: boolean }>(res); if (selected?.id === provider.id) { setSelected(null); setModels([]); } await load(); setMessage("Provider deleted."); }
    catch (e) { setMessage(e instanceof Error ? e.message : "Could not delete provider"); } finally { setDeleting(null); }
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
      const loaded = await json<Model[]>(res);
      setModels((Array.isArray(loaded) ? loaded : []).map((model) => ({ ...model, capabilities: Array.isArray(model.capabilities) ? model.capabilities : [] })));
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

  return <div className="w-full max-w-[1600px] text-[13px]">
    <h1 className="text-lg font-medium text-text">LLM Providers &amp; routing</h1>
    <p className="mt-2 text-subtle">Single control center for platform providers, models, proxies and routing. The former platform gateway is preserved as the compatibility default; new routes override it only when explicitly configured.</p>
    <div className="mt-3 rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs text-blue-900">Configure providers here, then assign models in <strong>Model routing</strong> under user LLM settings. The legacy gateway remains available only for existing compatibility settings.</div>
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
      <section className="rounded-xl border border-border bg-bg p-5 md:col-span-2">
        <div className="flex items-center justify-between gap-3"><div><h2 className="font-medium text-text">Proxies</h2><p className="mt-1 text-xs text-subtle">Manage proxies for LLM request routing.</p></div><span className="rounded-full bg-bg2 px-2 py-1 text-xs text-subtle">{proxies.length} configured</span></div>
        <div className="mt-4 rounded-lg border border-border2 bg-bg2/30 p-4">
          <h3 className="font-medium text-text">{editingProxyID ? "Edit proxy" : "Add proxy"}</h3>
          <div className="mt-3 grid gap-3">
            <label className="text-xs text-subtle">Pool name <span className="text-subtle/70">(optional)</span><input className="mt-1 w-full rounded border border-border2 bg-bg px-3 py-2 text-sm text-text" value={proxyName} onChange={(e) => setProxyName(e.target.value)} placeholder="For example, Primary proxy pool" /></label>
            <label className="text-xs text-subtle">Proxy URLs <span className="text-subtle/70">(one per line; format http://[user:password@]host:port)</span><textarea className="mt-1 min-h-28 w-full rounded border border-border2 bg-bg px-3 py-2 font-mono text-xs text-text" value={proxyURLs} onChange={(e) => { const value = e.target.value; setProxyURLs(value); const urls = value.split(/\r?\n/).map((v) => v.trim()).filter(Boolean); if (!urls.includes(proxyActiveURL)) setProxyActiveURL(urls[0] ?? ""); }} placeholder={'http://user:password@host:3128\nhttp://another-host:8080'} /></label>
            <label className="text-xs text-subtle">Active URL<select className="mt-1 w-full rounded border border-border2 bg-bg px-3 py-2 text-sm text-text" value={proxyActiveURL} onChange={(e) => setProxyActiveURL(e.target.value)}><option value="">Automatically use the first URL</option>{proxyURLs.split(/\r?\n/).map((v) => v.trim()).filter(Boolean).map((url) => <option key={url} value={url}>{url}</option>)}</select></label>
            <div className="flex items-end gap-4 pb-2"><label className="flex items-center gap-2 text-xs text-subtle"><input type="checkbox" checked={proxyAutoFailover} onChange={(e) => setProxyAutoFailover(e.target.checked)} />Automatic failover</label><label className="flex items-center gap-2 text-xs text-subtle"><input type="checkbox" checked={proxyEnabled} onChange={(e) => setProxyEnabled(e.target.checked)} />Enabled</label></div>
          </div>
          <div className="mt-4 flex gap-2"><button className="rounded bg-[#1a1a1a] px-3 py-2 text-xs text-white" onClick={() => void saveProxy()}>{editingProxyID ? "Save changes" : "Create proxy"}</button>{editingProxyID ? <button className="rounded border border-border2 px-3 py-2 text-xs" onClick={resetProxyForm}>Cancel</button> : null}</div>
        </div>
        <div className="mt-4 grid gap-3 md:grid-cols-2">{proxies.map((proxy) => { const checked = proxyStatus[proxy.id]; const ok = checked?.ok ?? proxy.last_check_ok; const statusClass = ok === true ? "bg-green-500" : ok === false ? "bg-red-500" : "bg-gray-300"; const checkMessage = checked?.message ?? proxy.last_check_message; const latency = checked?.latency_ms ?? proxy.last_check_latency_ms; return <div key={proxy.id} className="rounded-lg border border-border2 p-4"><div className="flex items-start justify-between gap-3"><div className="min-w-0"><div className="flex items-center gap-2"><span className={`h-2.5 w-2.5 shrink-0 rounded-full ${statusClass}`} /><span className="font-medium text-text">{proxy.display_name}</span><span className={`rounded px-1.5 py-0.5 text-[10px] ${proxy.enabled ? "bg-green-50 text-green-700" : "bg-bg2 text-subtle"}`}>{proxy.enabled ? "Enabled" : "Disabled"}</span></div><div className="mt-2 truncate font-mono text-xs text-subtle">{(proxy.proxy_urls ?? []).length > 0 ? `${(proxy.proxy_urls ?? []).length} URL · rotation ${proxy.auto_failover === false ? "off" : "on"}` : `${proxy.protocol ?? "http"}://${proxy.host ?? ""}:${proxy.port ?? ""}`}</div>{checkMessage ? <div className={`mt-2 text-xs ${ok ? "text-green-700" : "text-red-700"}`}>{checkMessage}{latency != null ? ` · ${latency} ms` : ""}</div> : <div className="mt-2 text-xs text-subtle">Not checked yet</div>}</div></div><div className="mt-3 flex flex-wrap gap-2"><button className="rounded border border-border2 px-2 py-1 text-xs" onClick={() => void checkProxy(proxy.id)}>Check</button><button className="rounded border border-border2 px-2 py-1 text-xs" onClick={() => void toggleProxy(proxy)}>{proxy.enabled ? "Disable" : "Enable"}</button><button className="rounded border border-border2 px-2 py-1 text-xs" onClick={() => editProxy(proxy)}>Edit</button><button className="rounded border border-red-200 px-2 py-1 text-xs text-red-600" onClick={() => void deleteProxy(proxy)}>Delete</button></div></div>; })}</div>
      </section>
      <section className="rounded-xl border border-border bg-bg p-5">
        <h2 className="font-medium text-text">Providers</h2>
        <div className="mt-3 space-y-3">{providers.map((provider) => { const status = providerStatus[provider.id]; const ok = status?.ok ?? provider.last_check_ok; const usingProxy = Boolean(provider.proxy_id); return <div key={provider.id} className="rounded-xl border border-border2 bg-bg p-3"><div className="flex items-start justify-between gap-3"><div className="min-w-0 text-left"><div className="flex items-center gap-2"><span className="font-medium text-text">{provider.display_name}</span><span className="rounded bg-bg2 px-1.5 py-0.5 text-[10px] text-subtle">{provider.provider_type}</span><span className={`h-2.5 w-2.5 rounded-full ${ok === true ? "bg-green-500" : ok === false ? "bg-red-500" : "bg-gray-300"}`} title={ok === true ? "Connection successful" : ok === false ? "Connection failed" : "Not checked"} /></div><div className="mt-1 text-xs text-subtle">{provider.base_url} · {provider.has_credentials ? "credentials saved" : "credentials missing"}</div></div><button className="rounded border border-red-200 px-2 py-1 text-xs text-red-600 hover:bg-red-50 disabled:opacity-50" disabled={deleting === provider.id} onClick={() => void deleteProvider(provider)}>Delete</button></div><div className="mt-2 flex flex-wrap items-center gap-3"><label className="flex items-center gap-2 text-xs text-text"><input type="checkbox" checked={usingProxy} onChange={(e) => void setProviderProxy(provider, e.target.checked)} />Use proxy for checks and model fetching</label><button className="rounded border border-border2 px-2 py-1 text-xs" disabled={checking} onClick={() => void checkProvider(provider, false)}>Test connection</button><button className="rounded border border-border2 px-2 py-1 text-xs" disabled={checking} onClick={() => void checkProvider(provider, true)}>Fetch models</button><button className="rounded bg-[#1a1a1a] px-2 py-1 text-xs text-white" onClick={() => void loadModels(provider)}>Manage models &amp; routing</button>{status ? <span className={status.ok ? "text-xs text-green-700" : "text-xs text-red-700"}>{status.ok ? "Connected" : "Failed"} · {status.message}{status.latency_ms ? ` · ${status.latency_ms} ms` : ""}</span> : provider.last_check_message ? <span className={provider.last_check_ok ? "text-xs text-green-700" : "text-xs text-red-700"}>{provider.last_check_message}</span> : <span className="text-xs text-subtle">Not checked yet</span>}</div></div>; })}</div>
      </section>
    </div>
    <div className="mt-4"><ProviderRegistryPanel scopeType="platform" apiPrefix="/admin/llm" /></div>
  </div>;
}
