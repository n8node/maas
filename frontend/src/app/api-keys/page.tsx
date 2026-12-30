"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useState } from "react";
import { HelpCircle } from "lucide-react";

import { PageHelpDrawer } from "@/components/dashboard/PageHelpDrawer";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { billingMeRequest, listAgents, listInstances, createApiKey, deleteApiKey, listApiKeys, meRequest, renameApiKey, resolvePageHelp, type ApiKeyDTO, type MeUser } from "@/lib/api";
import { clearToken, getToken } from "@/lib/token";

export default function ApiKeysPage() {
  const router = useRouter();
  const pathname = usePathname();
  const organizationMatch = pathname?.match(/^\/organizations\/([^/]+)\/api-keys\/?$/);
  let organizationID: string | null = null;
  try {
    organizationID = organizationMatch?.[1] ? decodeURIComponent(organizationMatch[1]) : null;
  } catch {
    organizationID = null;
  }
  const token = getToken() ?? "";

  const [user, setUser] = useState<MeUser | null>(null);
  const [keys, setKeys] = useState<ApiKeyDTO[]>([]);
  const [instances, setInstances] = useState(0);
  const [agents, setAgents] = useState(0);
  const [planLabel, setPlanLabel] = useState("Free plan");
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState<string | null>(null);
  const [nameDraft, setNameDraft] = useState("");
  const [selectedPermissions, setSelectedPermissions] = useState<string[]>(["*"]);
  const [editingPermissions, setEditingPermissions] = useState<string[]>([]);
  const [editingID, setEditingID] = useState<string | null>(null);
  const [editingName, setEditingName] = useState("");
  const [newSecret, setNewSecret] = useState<string | null>(null);
  const [creating, setCreating] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [hasHelpForPage, setHasHelpForPage] = useState(false);

  const loadKeys = useCallback(async () => {
    if (!token) return;
    setErr(null);
    try {
      const [k, inst, ag, bill] = await Promise.all([
        listApiKeys(token, organizationID),
        organizationID ? listInstances(token).catch(() => []) : Promise.resolve([]),
        organizationID ? listAgents(token).catch(() => []) : Promise.resolve([]),
        organizationID ? billingMeRequest(token).catch(() => null) : Promise.resolve(null),
      ]);
      setKeys(k);
      setInstances(Array.isArray(inst) ? inst.length : 0);
      setAgents(Array.isArray(ag) ? ag.length : 0);
      if (bill?.plan) setPlanLabel(`${bill.plan.name} plan`);
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Could not load keys");
    }
  }, [token, organizationID]);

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
  }, [token, organizationID]);

  useEffect(() => {
    if (user && token) void loadKeys();
  }, [user, token, loadKeys]);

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

  async function onCreate(e: React.FormEvent) {
    e.preventDefault();
    if (!token || !nameDraft.trim()) return;
    setCreating(true);
    setErr(null);
    try {
      const k = await createApiKey(token, nameDraft.trim(), organizationID, organizationID ? selectedPermissions : undefined);
      setNewSecret(k.key);
      setNameDraft("");
      await loadKeys();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Create failed");
    } finally {
      setCreating(false);
    }
  }

  async function onRename(id: string) {
    if (!token || !editingName.trim()) return;
    setErr(null);
    try {
      await renameApiKey(token, id, editingName.trim(), organizationID);
      setEditingID(null);
      setEditingName("");
      await loadKeys();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Update failed");
    }
  }

  async function onSavePermissions(id: string) {
    if (!token || !organizationID) return;
    setErr(null);
    try {
      await renameApiKey(token, id, undefined, organizationID, editingPermissions);
      await loadKeys();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Permission update failed");
    }
  }

  async function onDelete(id: string) {
    if (!token || !window.confirm("Revoke this API key? Integrations using it will stop.")) return;
    setErr(null);
    try {
      await deleteApiKey(token, id, organizationID);
      await loadKeys();
    } catch (e) {
      setErr(e instanceof Error ? e.message : "Revoke failed");
    }
  }

  function logout() {
    clearToken();
    setUser(null);
    router.refresh();
  }

  if (loading || !user) {
    return (
      <main className="flex min-h-screen items-center justify-center bg-bg3">
        <p className="text-sm text-muted">Loading…</p>
      </main>
    );
  }

  const isSuperadmin = user.role === "superadmin";

  return (
    <div className="min-h-screen bg-bg3 pl-[220px]">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={instances}
        agentCount={agents}
        isSuperadmin={isSuperadmin}
        onLogout={logout}
      />

      <div className="min-h-screen">
        <header className="sticky top-0 z-10 flex h-[52px] items-center justify-between border-b border-border bg-bg px-7">
          <span className="text-[15px] font-medium text-ink">API keys</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setHelpOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[12px] font-medium text-ink hover:bg-bg2"
            >
              <HelpCircle className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              What is this?
              {hasHelpForPage ? <span className="h-2 w-2 rounded-full bg-[#639922]" aria-hidden /> : null}
            </button>
            <Link href="/" className="text-[12px] font-medium text-accent hover:underline">
              Overview
            </Link>
          </div>
        </header>

        <div className="max-w-3xl px-7 py-7 text-[13px]">
          <p className="text-[13px] text-muted">
            {organizationID ? "Organization API keys grant access only to this organization’s resources. " : null}
            Use Mnemoniqa programmatically via <code className="rounded bg-bg2 px-1 font-mono text-[12px]">X-API-Key: mnq_*</code>{" "}
            on the REST API (<code className="font-mono text-[12px]">/api/v1</code>).
            {" "}
            <Link href="/docs" className="font-medium text-accent hover:underline">
              API docs
            </Link>
            {" "}·{" "}
            <a href="/api/docs/index.html" target="_blank" rel="noreferrer" className="font-medium text-accent hover:underline">
              Swagger UI
            </a>
          </p>

          <form onSubmit={(e) => void onCreate(e)} className="mt-6 flex flex-wrap items-end gap-3">
            <div className="min-w-[200px] flex-1">
              <label className="mb-1 block text-[11px] text-subtle">Key name</label>
              <input
                className="h-[38px] w-full rounded-lg border border-border2 bg-bg px-3 text-[13px] outline-none focus:border-muted"
                value={nameDraft}
                onChange={(e) => setNameDraft(e.target.value)}
                placeholder="Production bot"
              />
            </div>
            <button
              type="submit"
              disabled={creating || !nameDraft.trim()}
              className="rounded-lg bg-ink px-4 py-2 text-[12px] font-medium text-bg hover:opacity-90 disabled:opacity-50"
            >
              {creating ? "Creating…" : "Create key"}
            </button>
            {organizationID ? (
              <fieldset className="min-w-full rounded-lg border border-border px-3 py-2">
                <legend className="px-1 text-[11px] text-subtle">Permissions</legend>
                <div className="flex flex-wrap gap-x-4 gap-y-2">
                  {["*", "memory:read", "memory:write", "agents:read", "agents:write", "files:read", "files:write", "billing:read", "billing:write", "llm:read", "llm:write", "webhooks:manage"].map((permission) => (
                    <label key={permission} className="inline-flex items-center gap-1.5 text-[11px] text-muted">
                      <input type="checkbox" checked={selectedPermissions.includes(permission)} onChange={(event) => setSelectedPermissions((current) => {
                        if (permission === "*") return event.target.checked ? ["*"] : [];
                        const filtered = current.filter((item) => item !== "*");
                        return event.target.checked ? [...filtered, permission] : filtered.filter((item) => item !== permission);
                      })} />
                      {permission === "*" ? "All API operations" : permission}
                    </label>
                  ))}
                </div>
              </fieldset>
            ) : null}
          </form>

          {err ? <div className="mt-4 rounded-lg border border-error-border bg-error-bg px-4 py-2 text-[12px] text-error">{err}</div> : null}

          {newSecret ? (
            <div className="mt-6 rounded-lg border border-accent-bg bg-accent-bg px-4 py-3 text-[12px] text-accent">
              <strong className="text-ink">Copy this secret now —</strong> it will not be shown again.
              <pre className="mt-2 break-all rounded bg-bg p-3 font-mono text-[11px] text-ink">{newSecret}</pre>
              <button type="button" className="mt-2 text-[11px] font-medium underline" onClick={() => setNewSecret(null)}>
                I’ve copied it
              </button>
            </div>
          ) : null}

          <h2 className="mb-2 mt-8 text-[10px] font-medium uppercase tracking-[0.1em] text-subtle">{organizationID ? "Organization API keys" : "Active keys"}</h2>
          <div className="overflow-hidden rounded-lg border border-border bg-bg">
            {keys.length === 0 ? (
              <div className="px-4 py-8 text-center text-[12px] text-muted">No keys yet.</div>
            ) : (
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-border bg-bg2">
                    <th className="px-4 py-2 text-[10px] font-medium uppercase tracking-wide text-subtle">Name</th>
                    <th className="px-4 py-2 text-[10px] font-medium uppercase tracking-wide text-subtle">Prefix</th>
                    <th className="px-4 py-2 text-[10px] font-medium uppercase tracking-wide text-subtle">Created</th>
                    <th className="px-4 py-2 text-[10px] font-medium uppercase tracking-wide text-subtle" />
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k.id} className="border-b border-border text-[12px] last:border-0">
                      <td className="px-4 py-2.5 font-medium text-ink">
                        {editingID === k.id ? (
                          <div className="space-y-2">
                            <input aria-label="API key name" autoFocus value={editingName} onChange={(e) => setEditingName(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") void onRename(k.id); if (e.key === "Escape") setEditingID(null); }} className="h-7 w-full rounded border border-border2 bg-bg px-2" />
                            {organizationID ? <div className="flex max-w-[360px] flex-wrap gap-x-2 gap-y-1">{["*", "memory:read", "memory:write", "agents:read", "agents:write", "files:read", "files:write", "billing:read", "billing:write", "llm:read", "llm:write", "webhooks:manage"].map((permission) => <label key={permission} className="inline-flex items-center gap-1 text-[10px] font-normal text-muted"><input type="checkbox" checked={editingPermissions.includes(permission)} onChange={(event) => setEditingPermissions((current) => permission === "*" ? (event.target.checked ? ["*"] : []) : (event.target.checked ? [...current.filter((item) => item !== "*"), permission] : current.filter((item) => item !== permission)))} />{permission === "*" ? "All" : permission}</label>)}</div> : null}
                          </div>
                        ) : k.name}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-muted">{k.key_prefix}…</td>
                      <td className="px-4 py-2.5 text-muted">
                        {new Date(k.created_at).toLocaleDateString()}
                        {k.last_used_at ? <span className="block text-[10px] text-subtle">Last used {new Date(k.last_used_at).toLocaleDateString()}</span> : null}
                      </td>
                      <td className="px-4 py-2.5">
                        {editingID === k.id ? <><button type="button" onClick={() => void onRename(k.id)} className="mr-3 text-[11px] text-accent hover:underline">Save name</button>{organizationID ? <button type="button" onClick={() => void onSavePermissions(k.id)} className="mr-3 text-[11px] text-accent hover:underline">Save permissions</button> : null}</> : <button type="button" onClick={() => { setEditingID(k.id); setEditingName(k.name); setEditingPermissions(k.permissions?.length ? k.permissions : ["*"]); }} className="mr-3 text-[11px] text-accent hover:underline">Manage</button>}
                        <button type="button" onClick={() => void onDelete(k.id)} className="text-[11px] text-error hover:underline">
                          Revoke
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>

          <p className="mt-6 text-[11px] text-subtle">
            {organizationID ? "Organization keys remain owned by this workspace when its membership changes. " : null}
            Tip: dashboard JWTs are separate from API keys — use dedicated keys for integrations ({agents} agent(s) configured).
          </p>
          <Link href="/instances/new" className="mt-4 inline-block text-[12px] font-medium text-accent hover:underline">
            Create an instance →
          </Link>
        </div>
      </div>
      <PageHelpDrawer open={helpOpen} path={pathname ?? "/api-keys"} onClose={() => setHelpOpen(false)} />
    </div>
  );
}
