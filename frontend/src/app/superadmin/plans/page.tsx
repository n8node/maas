"use client";

import { useCallback, useEffect, useState } from "react";

import {
  adminCreatePlan,
  adminDeletePlan,
  adminListPlans,
  adminUpdatePlan,
  type PlanDTO,
  type PlanUpsertPayload,
} from "@/lib/api";
import { formatRub } from "@/lib/format";
import { getToken } from "@/lib/token";

function emptyPayload(): PlanUpsertPayload {
  return {
    name: "",
    slug: "",
    price_monthly_usd: 0,
    price_yearly_usd: 0,
    max_instances: 2,
    max_agents: 1,
    api_requests_per_day: 1000,
    monthly_tokens: 100_000,
    max_storage_mb: 1024,
    allowed_memory_types: ["rag"],
    gardener_enabled: false,
    organizations_enabled: false,
    max_organizations: 0,
    max_members_per_organization: 0,
    personal_proxy_enabled: false,
    sort_order: 0,
    is_public: true,
    is_archived: false,
  };
}

function dtoToPayload(p: PlanDTO): PlanUpsertPayload {
  return {
    name: p.name,
    slug: p.slug,
    price_monthly_usd: p.price_monthly_usd,
    price_yearly_usd: p.price_yearly_usd,
    max_instances: p.max_instances,
    max_agents: p.max_agents,
    api_requests_per_day: p.api_requests_per_day,
    monthly_tokens: Number(p.monthly_tokens),
    max_storage_mb: Number(p.max_storage_mb),
    allowed_memory_types: p.allowed_memory_types?.length ? [...p.allowed_memory_types] : ["rag"],
    gardener_enabled: !!p.gardener_enabled,
    organizations_enabled: !!p.organizations_enabled,
    max_organizations: p.max_organizations ?? 0,
    max_members_per_organization: p.max_members_per_organization ?? 0,
    personal_proxy_enabled: !!p.personal_proxy_enabled,
    sort_order: p.sort_order,
    is_public: p.is_public,
    is_archived: p.is_archived,
  };
}

function parseMemoryTypes(s: string): string[] {
  const parts = s
    .split(/[,]+/)
    .map((x) => x.trim().toLowerCase())
    .filter(Boolean);
  return parts.length ? parts : ["rag"];
}

export default function SuperadminPlansPage() {
  const token = getToken() ?? "";
  const [plans, setPlans] = useState<PlanDTO[]>([]);
  const [listErr, setListErr] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"create" | "edit">("create");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PlanUpsertPayload>(() => emptyPayload());
  const [memoryTypesStr, setMemoryTypesStr] = useState("rag");
  const [formErr, setFormErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadPlans = useCallback(async () => {
    if (!token) return;
    setListErr(null);
    try {
      const list = await adminListPlans(token);
      setPlans(list);
    } catch (e) {
      setListErr(e instanceof Error ? e.message : "Failed to load plans");
    }
  }, [token]);

  useEffect(() => {
    void loadPlans();
  }, [loadPlans]);

  function openCreate() {
    setModalMode("create");
    setEditingId(null);
    setDraft(emptyPayload());
    setMemoryTypesStr("rag");
    setFormErr(null);
    setModalOpen(true);
  }

  function openEdit(p: PlanDTO) {
    setModalMode("edit");
    setEditingId(p.id);
    setDraft(dtoToPayload(p));
    setMemoryTypesStr((p.allowed_memory_types ?? ["rag"]).join(", "));
    setFormErr(null);
    setModalOpen(true);
  }

  async function submitForm(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    const slug = draft.slug.trim().toLowerCase().replace(/\s+/g, "-");
    const name = draft.name.trim();
    if (!name || !slug) {
      setFormErr("Name and slug are required.");
      return;
    }
    const payload: PlanUpsertPayload = {
      ...draft,
      name,
      slug,
      allowed_memory_types: parseMemoryTypes(memoryTypesStr),
    };
    setSaving(true);
    setFormErr(null);
    try {
      if (modalMode === "create") {
        await adminCreatePlan(token, payload);
      } else if (editingId) {
        await adminUpdatePlan(token, editingId, payload);
      }
      setModalOpen(false);
      await loadPlans();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  async function onDelete(p: PlanDTO) {
    if (!token) return;
    const ok = window.confirm(`Delete plan “${p.name}” (${p.slug})? This cannot be undone if no subscriptions reference it.`);
    if (!ok) return;
    setListErr(null);
    try {
      await adminDeletePlan(token, p.id);
      await loadPlans();
    } catch (e) {
      setListErr(e instanceof Error ? e.message : "Delete failed");
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1500px]">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[15px] font-medium text-ink">Plans &amp; pricing</h1>
          <p className="mt-1 text-[13px] text-muted">Tariffs, limits, and allowed memory types (API-backed).</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="rounded-lg bg-[#2563eb] px-4 py-2 text-xs font-medium text-white hover:opacity-90"
        >
          New plan
        </button>
      </div>

      {listErr ? <div className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-xs text-error">{listErr}</div> : null}

      <div className="overflow-x-auto rounded-lg border border-border bg-bg">
        <table className="w-full min-w-[820px] border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-border bg-bg2">
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Name</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Slug</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">$ / mo</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Limits</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">API req / day</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Tokens / mo</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Sort</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Flags</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Actions</th>
            </tr>
          </thead>
          <tbody>
            {plans.map((p) => (
              <tr key={p.id} className="border-b border-border last:border-0 hover:bg-bg2">
                <td className="px-4 py-3 font-medium text-ink">{p.name}</td>
                <td className="px-4 py-3 text-muted">
                  <code className="rounded bg-bg2 px-1 text-xs">{p.slug}</code>
                </td>
                <td className="px-4 py-3 text-ink">{formatRub(p.price_monthly_usd)}</td>
                <td className="px-4 py-3 text-muted">
                  {p.max_instances} inst / {p.max_agents} agents
                </td>
                <td className="px-4 py-3 text-muted">{p.api_requests_per_day.toLocaleString("en-US")}</td>
                <td className="px-4 py-3 text-muted">{Number(p.monthly_tokens).toLocaleString("en-US")}</td>
                <td className="px-4 py-3 text-muted">{p.sort_order}</td>
                <td className="px-4 py-3 text-xs text-muted">
                  {p.is_public ? <span className="mr-1 rounded bg-accent-bg px-1.5 py-0.5 text-accent">public</span> : null}
                  {p.is_archived ? <span className="rounded bg-bg2 px-1.5 py-0.5">archived</span> : null}
                  {p.gardener_enabled ? (
                    <span className="ml-1 rounded bg-success-bg px-1.5 py-0.5 text-success-text">gardener</span>
                  ) : null}
                  {p.organizations_enabled ? (
                    <span className="ml-1 rounded bg-accent-bg px-1.5 py-0.5 text-accent">organizations · {p.max_organizations > 0 ? p.max_organizations : "unlimited"} · {p.max_members_per_organization > 0 ? `${p.max_members_per_organization} members` : "unlimited members"}</span>
                  ) : null}
                </td>
                <td className="px-4 py-3">
                  <div className="flex flex-wrap gap-1.5">
                    <button
                      type="button"
                      onClick={() => openEdit(p)}
                      className="rounded border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2"
                    >
                      Edit
                    </button>
                    <button
                      type="button"
                      onClick={() => void onDelete(p)}
                      className="rounded border border-error-border px-2.5 py-1 text-[11px] text-error hover:bg-error-bg"
                    >
                      Delete
                    </button>
                  </div>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {plans.length === 0 && !listErr ? <p className="px-4 py-8 text-center text-xs text-muted">No plans yet. Create one.</p> : null}
      </div>

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal>
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-border bg-bg p-6 shadow-xl">
            <h2 className="text-[15px] font-medium text-ink">{modalMode === "create" ? "New plan" : "Edit plan"}</h2>
            <form onSubmit={(e) => void submitForm(e)} className="mt-4 space-y-3">
              {formErr ? <p className="text-xs text-error">{formErr}</p> : null}
              <div>
                <label className="mb-1 block text-xs text-muted">Name</label>
                <input
                  required
                  className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                  value={draft.name}
                  onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted">Slug</label>
                <input
                  required
                  className="h-[34px] w-full rounded-lg border border-border2 px-3 font-mono text-[13px] text-ink focus:border-muted focus:outline-none"
                  value={draft.slug}
                  onChange={(e) => setDraft((d) => ({ ...d, slug: e.target.value }))}
                />
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-muted">Price monthly ($)</label>
                  <input
                    type="number"
                    min={0}
                    className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                    value={draft.price_monthly_usd}
                    onChange={(e) => setDraft((d) => ({ ...d, price_monthly_usd: Number(e.target.value) || 0 }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted">Price yearly ($)</label>
                  <input
                    type="number"
                    min={0}
                    className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                    value={draft.price_yearly_usd}
                    onChange={(e) => setDraft((d) => ({ ...d, price_yearly_usd: Number(e.target.value) || 0 }))}
                  />
                </div>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-muted">Monthly tokens</label>
                  <input
                    type="number"
                    min={0}
                    className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                    value={draft.monthly_tokens}
                    onChange={(e) => setDraft((d) => ({ ...d, monthly_tokens: Number(e.target.value) || 0 }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted">Max instances</label>
                  <input
                    type="number"
                    min={0}
                    className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                    value={draft.max_instances}
                    onChange={(e) => setDraft((d) => ({ ...d, max_instances: Number(e.target.value) || 0 }))}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted">Max agents</label>
                <input
                  type="number"
                  min={0}
                  className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                  value={draft.max_agents}
                  onChange={(e) => setDraft((d) => ({ ...d, max_agents: Number(e.target.value) || 0 }))}
                />
              </div>
              <div className="grid grid-cols-2 items-end gap-3">
                <label className="flex min-h-[34px] cursor-pointer items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={draft.organizations_enabled}
                    onChange={(e) => setDraft((d) => ({ ...d, organizations_enabled: e.target.checked }))}
                    className="rounded border-border2"
                  />
                  Organization creation
                </label>
                <div>
                  <label className="mb-1 block text-xs text-muted">Organizations per creator (0 = no limit)</label>
                  <input
                    type="number"
                    min={0}
                    disabled={!draft.organizations_enabled}
                    className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink disabled:bg-bg2 disabled:text-subtle"
                    value={draft.max_organizations}
                    onChange={(e) => setDraft((d) => ({ ...d, max_organizations: Number(e.target.value) || 0 }))}
                  />
                </div>
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted">Maximum members per organization (includes the owner; 0 = Unlimited)</label>
                <input
                  type="number"
                  min={0}
                  disabled={!draft.organizations_enabled}
                  className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink disabled:bg-bg2 disabled:text-subtle"
                  value={draft.max_members_per_organization}
                  onChange={(e) => setDraft((d) => ({ ...d, max_members_per_organization: Number(e.target.value) || 0 }))}
                />
              </div>
              <label className="flex items-center gap-2 text-xs text-muted">
                <input type="checkbox" checked={draft.personal_proxy_enabled} onChange={(e) => setDraft((d) => ({ ...d, personal_proxy_enabled: e.target.checked }))} className="rounded border-border2" />
                Allow personal proxy
              </label>
              <div>
                <label className="mb-1 block text-xs text-muted">API requests / day</label>
                <input
                  type="number"
                  min={0}
                  className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                  value={draft.api_requests_per_day}
                  onChange={(e) => setDraft((d) => ({ ...d, api_requests_per_day: Number(e.target.value) || 0 }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted">Max storage (MB)</label>
                <input
                  type="number"
                  min={0}
                  className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                  value={draft.max_storage_mb}
                  onChange={(e) => setDraft((d) => ({ ...d, max_storage_mb: Number(e.target.value) || 0 }))}
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted">Allowed memory types (comma-separated)</label>
                <input
                  className="h-[34px] w-full rounded-lg border border-border2 px-3 font-mono text-[13px] text-ink focus:border-muted focus:outline-none"
                  value={memoryTypesStr}
                  onChange={(e) => setMemoryTypesStr(e.target.value)}
                  placeholder="rag, wiki"
                />
              </div>
              <div>
                <label className="mb-1 block text-xs text-muted">Sort order</label>
                <input
                  type="number"
                  className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                  value={draft.sort_order}
                  onChange={(e) => setDraft((d) => ({ ...d, sort_order: Number(e.target.value) || 0 }))}
                />
              </div>
              <div className="flex flex-wrap gap-4">
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={draft.is_public}
                    onChange={(e) => setDraft((d) => ({ ...d, is_public: e.target.checked }))}
                    className="rounded border-border2"
                  />
                  Public catalog
                </label>
                <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
                  <input
                    type="checkbox"
                    checked={draft.is_archived}
                    onChange={(e) => setDraft((d) => ({ ...d, is_archived: e.target.checked }))}
                    className="rounded border-border2"
                  />
                  Archived
                </label>
                <label
                  className="flex cursor-pointer items-center gap-2 text-xs text-muted"
                  title="Allows Wiki Gardener Phase 0 triage and proposals for subscribers on this plan."
                >
                  <input
                    type="checkbox"
                    checked={draft.gardener_enabled}
                    onChange={(e) => setDraft((d) => ({ ...d, gardener_enabled: e.target.checked }))}
                    className="rounded border-border2"
                  />
                  Gardener
                </label>
              </div>
              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-border2 px-4 py-2 text-xs text-muted hover:bg-bg2"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="rounded-lg bg-ink px-4 py-2 text-xs font-medium text-bg hover:opacity-90 disabled:opacity-60"
                >
                  {saving ? "Saving…" : modalMode === "create" ? "Create" : "Save"}
                </button>
              </div>
            </form>
          </div>
        </div>
      ) : null}
    </div>
  );
}
