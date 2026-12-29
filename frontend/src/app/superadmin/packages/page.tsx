"use client";

import { useCallback, useEffect, useState } from "react";

import {
  adminCreatePackage,
  adminListPackages,
  adminUpdatePackage,
  type AdminPackageDTO,
  type PackageUpsertPayload,
} from "@/lib/api";
import { formatRub, formatTokens } from "@/lib/format";
import { getToken } from "@/lib/token";

function emptyPayload(): PackageUpsertPayload {
  return {
    name: "",
    tokens: 100_000,
    price_usd: 0,
    sort_order: 0,
    is_active: true,
  };
}

function dtoToPayload(pkg: AdminPackageDTO): PackageUpsertPayload {
  return {
    name: pkg.name,
    tokens: Number(pkg.tokens),
    price_usd: pkg.price_usd,
    sort_order: pkg.sort_order,
    is_active: pkg.is_active,
  };
}

export default function SuperadminPackagesPage() {
  const token = getToken() ?? "";
  const [packages, setPackages] = useState<AdminPackageDTO[]>([]);
  const [listErr, setListErr] = useState<string | null>(null);
  const [modalOpen, setModalOpen] = useState(false);
  const [modalMode, setModalMode] = useState<"create" | "edit">("create");
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draft, setDraft] = useState<PackageUpsertPayload>(() => emptyPayload());
  const [formErr, setFormErr] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  const loadPackages = useCallback(async () => {
    if (!token) return;
    setListErr(null);
    try {
      const list = await adminListPackages(token);
      setPackages(list.sort((a, b) => a.sort_order - b.sort_order));
    } catch (e) {
      setListErr(e instanceof Error ? e.message : "Failed to load token packages");
    }
  }, [token]);

  useEffect(() => {
    void loadPackages();
  }, [loadPackages]);

  function openCreate() {
    setModalMode("create");
    setEditingId(null);
    setDraft(emptyPayload());
    setFormErr(null);
    setModalOpen(true);
  }

  function openEdit(pkg: AdminPackageDTO) {
    setModalMode("edit");
    setEditingId(pkg.id);
    setDraft(dtoToPayload(pkg));
    setFormErr(null);
    setModalOpen(true);
  }

  async function submitForm(e: React.FormEvent) {
    e.preventDefault();
    if (!token) return;
    const name = draft.name.trim();
    if (!name) {
      setFormErr("Package name is required.");
      return;
    }
    setSaving(true);
    setFormErr(null);
    try {
      if (modalMode === "create") {
        await adminCreatePackage(token, { ...draft, name });
      } else if (editingId) {
        await adminUpdatePackage(token, editingId, { ...draft, name });
      }
      setModalOpen(false);
      await loadPackages();
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : "Save failed");
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="mx-auto w-full max-w-[1500px]">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-[15px] font-medium text-ink">Token packages</h1>
          <p className="mt-1 text-[13px] text-muted">Create and edit self-serve token package offers.</p>
        </div>
        <button
          type="button"
          onClick={openCreate}
          className="rounded-lg bg-[#2563eb] px-4 py-2 text-xs font-medium text-white hover:opacity-90"
        >
          New package
        </button>
      </div>

      {listErr ? <div className="mb-4 rounded-lg border border-error-border bg-error-bg px-4 py-3 text-xs text-error">{listErr}</div> : null}

      <div className="overflow-x-auto rounded-lg border border-border bg-bg">
        <table className="w-full min-w-[760px] border-collapse text-left text-[13px]">
          <thead>
            <tr className="border-b border-border bg-bg2">
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Name</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Tokens</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Price</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Price / 1K</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Sort</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Status</th>
              <th className="px-4 py-2.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Actions</th>
            </tr>
          </thead>
          <tbody>
            {packages.map((pkg) => {
              const perK = pkg.tokens > 0 ? (pkg.price_usd / pkg.tokens) * 1000 : 0;
              return (
                <tr key={pkg.id} className="border-b border-border last:border-0 hover:bg-bg2">
                  <td className="px-4 py-3 font-medium text-ink">{pkg.name}</td>
                  <td className="px-4 py-3 text-muted">{formatTokens(pkg.tokens)}</td>
                  <td className="px-4 py-3 text-ink">{formatRub(pkg.price_usd)}</td>
                  <td className="px-4 py-3 text-muted">{pkg.tokens > 0 ? `${formatRub(Math.round(perK * 100) / 100)} / 1K` : "—"}</td>
                  <td className="px-4 py-3 text-muted">{pkg.sort_order}</td>
                  <td className="px-4 py-3 text-xs text-muted">
                    {pkg.is_active ? (
                      <span className="rounded bg-success-bg px-1.5 py-0.5 text-success-text">active</span>
                    ) : (
                      <span className="rounded bg-bg2 px-1.5 py-0.5">inactive</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    <button
                      type="button"
                      onClick={() => openEdit(pkg)}
                      className="rounded border border-border2 px-2.5 py-1 text-[11px] text-muted hover:bg-bg2"
                    >
                      Edit
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {packages.length === 0 && !listErr ? <p className="px-4 py-8 text-center text-xs text-muted">No packages yet. Create one.</p> : null}
      </div>

      {modalOpen ? (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30 p-4" role="dialog" aria-modal>
          <div className="max-h-[90vh] w-full max-w-lg overflow-y-auto rounded-lg border border-border bg-bg p-6 shadow-xl">
            <h2 className="text-[15px] font-medium text-ink">{modalMode === "create" ? "New token package" : "Edit token package"}</h2>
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
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="mb-1 block text-xs text-muted">Tokens</label>
                  <input
                    type="number"
                    min={1}
                    className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                    value={draft.tokens}
                    onChange={(e) => setDraft((d) => ({ ...d, tokens: Number(e.target.value) || 0 }))}
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs text-muted">Price ($)</label>
                  <input
                    type="number"
                    min={0}
                    className="h-[34px] w-full rounded-lg border border-border2 px-3 text-[13px] text-ink focus:border-muted focus:outline-none"
                    value={draft.price_usd}
                    onChange={(e) => setDraft((d) => ({ ...d, price_usd: Number(e.target.value) || 0 }))}
                  />
                </div>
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
              <label className="flex cursor-pointer items-center gap-2 text-xs text-muted">
                <input
                  type="checkbox"
                  checked={draft.is_active}
                  onChange={(e) => setDraft((d) => ({ ...d, is_active: e.target.checked }))}
                  className="rounded border-border2"
                />
                Active
              </label>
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
