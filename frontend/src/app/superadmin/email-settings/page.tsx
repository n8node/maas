"use client";

import { useCallback, useEffect, useState } from "react";
import { Check, Mail, Pencil, Plus, Server, Trash2, X } from "lucide-react";

import {
  adminEmailProviderDelete,
  adminEmailProvidersList,
  adminEmailProviderSave,
  adminEmailSendTest,
  adminEmailTestConnection,
  type AdminEmailProviderDTO,
  type AdminEmailProviderInput,
} from "@/lib/admin-api";
import { getToken } from "@/lib/token";

const emptyDraft = (): AdminEmailProviderInput => ({
  name: "", host: "", port: 587, username: "", password: "", auth_enabled: false, encryption: "starttls",
  from_name: "Mnemoniqa", from_email: "", reply_to_email: "", enabled: true, is_default: false,
});

export default function SuperadminEmailSettingsPage() {
  const token = getToken() ?? "";
  const [providers, setProviders] = useState<AdminEmailProviderDTO[]>([]);
  const [draft, setDraft] = useState<AdminEmailProviderInput | null>(null);
  const [editingID, setEditingID] = useState<string | null>(null);
  const [testEmail, setTestEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [loading, setLoading] = useState(true);

  const load = useCallback(async () => {
    if (!token) return;
    try {
      setProviders(await adminEmailProvidersList(token));
      setError(null);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load SMTP providers");
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { void load(); }, [load]);

  function edit(provider?: AdminEmailProviderDTO) {
    setError(null);
    setNotice(null);
    setEditingID(provider?.id ?? null);
    const port = provider?.port ?? 587;
    setDraft(provider ? {
      name: provider.name, host: provider.host, port, username: "", password: "", auth_enabled: provider.has_username,
      encryption: port === 465 ? "tls" : port === 587 ? "starttls" : provider.encryption, from_name: provider.from_name, from_email: provider.from_email,
      reply_to_email: provider.reply_to_email, enabled: provider.enabled, is_default: provider.is_default,
    } : emptyDraft());
  }

  function update<K extends keyof AdminEmailProviderInput>(key: K, value: AdminEmailProviderInput[K]) {
    setDraft((current) => current ? { ...current, [key]: value } : current);
  }

  async function save() {
    if (!draft || !token) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const payload = { ...draft };
      if (!payload.password?.trim()) delete payload.password;
      await adminEmailProviderSave(token, editingID, payload);
      setDraft(null); setNotice("SMTP provider saved."); await load();
    } catch (e) { setError(e instanceof Error ? e.message : "Could not save SMTP provider"); }
    finally { setBusy(false); }
  }

  async function testConnection(providerID: string | null) {
    if (!draft || !token) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await adminEmailTestConnection(token, providerID, draft);
      if (!result.ok) setError(result.message || "SMTP connection test failed.");
      else setNotice(result.message);
    } catch (e) { setError(e instanceof Error ? e.message : "SMTP connection test failed"); }
    finally { setBusy(false); }
  }

  async function sendTestEmail(providerID: string | null) {
    if (!draft || !token) return;
    setBusy(true); setError(null); setNotice(null);
    try {
      const result = await adminEmailSendTest(token, providerID, { ...draft, test_email: testEmail });
      if (!result.ok) setError(result.message || "Test email could not be sent.");
      else setNotice(result.message);
    } catch (e) { setError(e instanceof Error ? e.message : "Test email could not be sent"); }
    finally { setBusy(false); }
  }

  async function remove(provider: AdminEmailProviderDTO) {
    if (!token || !window.confirm(`Delete SMTP provider “${provider.name}”?`)) return;
    setBusy(true); setError(null); setNotice(null);
    try { await adminEmailProviderDelete(token, provider.id); setNotice("SMTP provider deleted."); await load(); }
    catch (e) { setError(e instanceof Error ? e.message : "Could not delete SMTP provider"); }
    finally { setBusy(false); }
  }

  return (
    <div className="mx-auto w-full max-w-[1500px] text-[13px]">
      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
        <div><h1 className="text-xl font-medium text-ink">Email settings</h1><p className="mt-1 text-sm text-muted">Configure SMTP providers for verification, organization invitations, and other application email.</p></div>
        {!draft ? <button type="button" onClick={() => edit()} className="inline-flex items-center gap-2 rounded-lg bg-ink px-3 py-2 text-xs font-medium text-bg"><Plus className="size-4"/>Add provider</button> : null}
      </div>
      <div className="mb-4 rounded-lg border border-border bg-bg2 px-4 py-3 text-xs leading-relaxed text-muted">
        The active default provider is used immediately without restarting the app. If no database provider is selected, existing SMTP environment settings remain available as a fallback.
      </div>
      {error ? <div role="alert" className="mb-3 rounded-lg border border-error-border bg-error-bg px-3 py-2 text-error">{error}</div> : null}
      {notice ? <div role="status" className="mb-3 rounded-lg border border-border bg-bg px-3 py-2 text-[#3b6d11]">{notice}</div> : null}

      {draft ? <section className="mb-5 rounded-xl border border-border bg-bg p-4 sm:p-5">
        <div className="mb-4 flex items-center justify-between"><h2 className="text-sm font-medium text-ink">{editingID ? "Edit SMTP provider" : "New SMTP provider"}</h2><button type="button" aria-label="Close" onClick={() => setDraft(null)}><X className="size-4"/></button></div>
        <div className="grid grid-cols-1 gap-x-4 gap-y-3 sm:grid-cols-2">
          <Field label="Provider name"><input value={draft.name} onChange={(e) => update("name", e.target.value)} placeholder="Primary mail server" className={inputClass}/></Field>
          <Field label="SMTP host"><input value={draft.host} onChange={(e) => update("host", e.target.value)} placeholder="smtp.example.com" className={inputClass}/></Field>
          <Field label="SMTP port"><input type="number" min={1} max={65535} value={draft.port} onChange={(e) => { const port = Number(e.target.value); update("port", port); if (port === 465) update("encryption", "tls"); else if (port === 587) update("encryption", "starttls"); }} className={inputClass}/></Field>
          <Field label="Encryption"><select value={draft.encryption} onChange={(e) => update("encryption", e.target.value as "tls" | "starttls")} className={inputClass}><option value="starttls">STARTTLS</option><option value="tls">TLS</option></select></Field>
          <div className="flex items-center gap-2 self-end pb-2"><input id="smtp-auth-enabled" type="checkbox" checked={draft.auth_enabled} onChange={(e) => update("auth_enabled", e.target.checked)}/><label htmlFor="smtp-auth-enabled" className="text-xs text-muted">Use SMTP authentication</label></div>
          {draft.auth_enabled ? <><Field label={`Username${editingID ? " (leave blank to keep current)" : ""}`}><input autoComplete="username" value={draft.username} onChange={(e) => update("username", e.target.value)} placeholder={editingID ? "Leave blank to keep current" : "SMTP username"} className={inputClass}/></Field>
          <Field label={`Password${editingID ? " (leave blank to keep current)" : ""}`}><input type="password" autoComplete="new-password" value={draft.password ?? ""} onChange={(e) => update("password", e.target.value)} placeholder={editingID ? "Leave blank to keep current" : "SMTP password"} className={inputClass}/></Field></> : <p className="self-end pb-2 text-xs text-muted">This server will connect without SMTP authentication.</p>}
          <Field label="From name"><input value={draft.from_name} onChange={(e) => update("from_name", e.target.value)} placeholder="Mnemoniqa" className={inputClass}/></Field>
          <Field label="From email"><input type="email" value={draft.from_email} onChange={(e) => update("from_email", e.target.value)} placeholder="no-reply@example.com" className={inputClass}/></Field>
          <Field label="Reply-to email (optional)"><input type="email" value={draft.reply_to_email ?? ""} onChange={(e) => update("reply_to_email", e.target.value)} placeholder="support@example.com" className={inputClass}/></Field>
          <div className="flex flex-wrap items-center gap-5 pt-5"><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={draft.enabled} onChange={(e) => update("enabled", e.target.checked)}/>Enabled</label><label className="flex items-center gap-2 text-xs"><input type="checkbox" checked={draft.is_default} onChange={(e) => { update("is_default", e.target.checked); if (e.target.checked) update("enabled", true); }}/>Default provider</label></div>
        </div>
        <div className="mt-5 flex flex-wrap gap-2"><button type="button" disabled={busy} onClick={() => void save()} className={primaryButton}>{busy ? "Saving…" : "Save provider"}</button><button type="button" disabled={busy} onClick={() => void testConnection(editingID)} className={secondaryButton}>{busy ? "Testing…" : "Test connection"}</button><button type="button" disabled={busy} onClick={() => void sendTestEmail(editingID)} className={secondaryButton}>{busy ? "Sending…" : "Send test email"}</button><input type="email" value={testEmail} onChange={(e) => setTestEmail(e.target.value)} placeholder="Test recipient email" className="min-w-[220px] flex-1 rounded-lg border border-border2 bg-bg px-3 py-2 text-xs"/></div>
        <p className="mt-3 text-[11px] text-subtle">Connection test checks SMTP negotiation and authentication only. Port 465 normally uses implicit TLS; port 587 normally uses STARTTLS. A connection timeout happens before credentials are checked and usually means outbound SMTP access is blocked from the application server. Test email sends a real message to the recipient you specify.</p>
      </section> : null}

      <section className="overflow-hidden rounded-xl border border-border bg-bg">
        <div className="border-b border-border px-4 py-3"><h2 className="text-sm font-medium text-ink">SMTP providers</h2></div>
        {loading ? <p className="p-6 text-center text-sm text-muted">Loading providers…</p> : providers.length === 0 ? <div className="p-8 text-center"><Server className="mx-auto size-7 text-subtle"/><p className="mt-2 text-sm font-medium text-ink">No SMTP providers configured</p><p className="mt-1 text-xs text-muted">Add a provider to enable email verification and organization invitations.</p><button type="button" onClick={() => edit()} className="mt-4 rounded-lg bg-ink px-3 py-2 text-xs font-medium text-bg">Add provider</button></div> : <div className="divide-y divide-border">
          {providers.map((provider) => <article key={provider.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex min-w-0 items-start gap-3"><div className="grid size-9 shrink-0 place-items-center rounded-lg bg-bg2"><Mail className="size-4 text-muted"/></div><div className="min-w-0"><div className="flex flex-wrap items-center gap-2"><h3 className="font-medium text-ink">{provider.name}</h3>{provider.is_default ? <span className="rounded-full bg-[#e6f1fb] px-2 py-0.5 text-[10px] font-medium text-[#185fa5]">Default</span> : null}<span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${provider.enabled ? "bg-success-bg text-success-text" : "bg-bg2 text-subtle"}`}>{provider.enabled ? "Enabled" : "Disabled"}</span></div><p className="mt-1 truncate text-xs text-muted">{provider.host}:{provider.port} · {provider.encryption.toUpperCase()} · {provider.from_email}</p><p className="mt-1 text-[11px] text-subtle">{provider.has_username ? "Authentication enabled" : "No authentication"} · {provider.has_password ? "Password saved" : "No password"}</p></div></div>
            <div className="flex shrink-0 gap-2"><button type="button" disabled={busy} onClick={() => edit(provider)} aria-label="Edit provider" className={iconButton}><Pencil className="size-3.5"/>Edit</button><button type="button" disabled={busy} onClick={() => void remove(provider)} aria-label="Delete provider" className={iconButton}><Trash2 className="size-3.5"/>Delete</button></div>
          </article>)}
        </div>}
      </section>
    </div>
  );
}

const inputClass = "mt-1 w-full rounded-lg border border-border2 bg-bg px-3 py-2 text-xs text-ink focus:outline-none focus:ring-2 focus:ring-border";
const primaryButton = "rounded-lg bg-ink px-3 py-2 text-xs font-medium text-bg disabled:opacity-50";
const secondaryButton = "rounded-lg border border-border2 bg-bg px-3 py-2 text-xs font-medium text-ink disabled:opacity-50";
const iconButton = "inline-flex items-center gap-1.5 rounded-lg border border-border2 px-2.5 py-1.5 text-[11px] text-muted disabled:opacity-50";

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return <label className="block text-[11px] font-medium text-subtle">{label}{children}</label>;
}