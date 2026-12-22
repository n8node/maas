"use client";

import { useCallback, useEffect, useState } from "react";

import { adminOrganizationRename, adminOrganizationSetStatus, adminOrganizations, type AdminOrganizationDTO } from "@/lib/api";
import { getToken } from "@/lib/token";

export default function SuperadminOrganizationsPage() {
  const token = getToken() ?? "";
  const [organizations, setOrganizations] = useState<AdminOrganizationDTO[]>([]);
  const [total, setTotal] = useState(0);
  const [query, setQuery] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busyID, setBusyID] = useState<string | null>(null);
  const [renameID, setRenameID] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");

  const load = useCallback(async () => {
    if (!token) return;
    setError(null);
    try {
      const result = await adminOrganizations(token, { q: query.trim(), limit: 100 });
      setOrganizations(result.organizations);
      setTotal(result.total);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not load organizations");
    }
  }, [query, token]);

  useEffect(() => {
    const timer = setTimeout(() => void load(), 250);
    return () => clearTimeout(timer);
  }, [load]);

  async function toggleStatus(organization: AdminOrganizationDTO) {
    const status = organization.status === "suspended" || organization.status === "archived" ? "active" : "suspended";
    setBusyID(organization.id);
    setError(null);
    try {
      if (status === "suspended" && !window.confirm(`Suspend “${organization.name}”? Organization members will lose workspace access.`)) return;
      await adminOrganizationSetStatus(token, organization.id, status);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not update organization");
    } finally {
      setBusyID(null);
    }
  }

  async function rename(organization: AdminOrganizationDTO) {
    const nextName = renameValue.trim();
    if (!nextName) return;
    setBusyID(organization.id);
    setError(null);
    try {
      await adminOrganizationRename(token, organization.id, nextName);
      setRenameID(null);
      await load();
    } catch (e) {
      setError(e instanceof Error ? e.message : "Could not rename organization");
    } finally {
      setBusyID(null);
    }
  }

  return (
    <div className="mx-auto max-w-6xl text-[13px]">
      <header className="mb-5 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[15px] font-medium text-ink">Organizations</h1>
          <p className="mt-1 text-[12px] text-muted">Platform management of organization metadata and status. This panel does not expose organization content.</p>
        </div>
        <label className="text-[10px] font-medium uppercase tracking-wide text-subtle">
          Search
          <input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Name or ID" className="ml-2 h-9 w-56 rounded-lg border border-border2 bg-bg px-3 text-[13px] normal-case text-ink focus:outline-none" />
        </label>
      </header>
      {error ? <div role="alert" className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-xs text-error">{error}</div> : null}
      <div className="mb-2 text-xs text-muted">{total} organization(s)</div>
      <div className="overflow-x-auto rounded-lg border border-border bg-bg">
        <table className="w-full min-w-[740px] border-collapse text-left">
          <thead className="bg-bg2 text-[10px] font-medium uppercase tracking-wide text-subtle">
            <tr>
              <th className="px-4 py-3">Organization</th>
              <th className="px-4 py-3">ID</th>
              <th className="px-4 py-3">Members</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Created</th>
              <th className="px-4 py-3">Actions</th>
            </tr>
          </thead>
          <tbody>
            {organizations.map((organization) => (
              <tr key={organization.id} className="border-t border-border">
                <td className="px-4 py-3 font-medium text-ink">
                  {renameID === organization.id ? (
                    <input autoFocus maxLength={120} value={renameValue} onChange={(e) => setRenameValue(e.target.value)} className="h-8 w-full rounded border border-border2 bg-bg px-2 text-xs text-ink" />
                  ) : organization.name}
                </td>
                <td className="px-4 py-3 font-mono text-[10px] text-muted">{organization.id}</td>
                <td className="px-4 py-3 text-muted">{organization.member_count}</td>
                <td className="px-4 py-3 capitalize text-muted">{organization.status}</td>
                <td className="px-4 py-3 text-muted">{new Date(organization.created_at).toLocaleDateString()}</td>
                <td className="px-4 py-3">
                  <div className="flex gap-1.5">
                    {renameID === organization.id ? (
                      <>
                        <button disabled={busyID === organization.id} onClick={() => void rename(organization)} className="rounded-md border border-border2 px-2.5 py-1 text-[11px] text-muted disabled:opacity-50">Save</button>
                        <button onClick={() => setRenameID(null)} className="rounded-md px-2 py-1 text-[11px] text-muted">Cancel</button>
                      </>
                    ) : (
                      <button onClick={() => { setRenameID(organization.id); setRenameValue(organization.name); }} className="rounded-md border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2">Rename</button>
                    )}
                    <button disabled={busyID === organization.id} onClick={() => void toggleStatus(organization)} className="rounded-md border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2 disabled:opacity-50">
                      {organization.status === "suspended" ? "Reactivate" : organization.status === "archived" ? "Restore" : "Suspend"}
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {organizations.length === 0 && !error ? <p className="px-4 py-8 text-center text-xs text-muted">No organizations found.</p> : null}
      </div>
    </div>
  );
}