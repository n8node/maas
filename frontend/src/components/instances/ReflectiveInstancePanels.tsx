"use client";

import { useState } from "react";
import Link from "next/link";
import clsx from "clsx";

import { type MemoryInstanceDTO } from "@/lib/api";
import { MemoryTypePillsRow } from "@/components/instances/MemoryTypePillsRow";

const COL = "#993556";

type Tab = "overview" | "reactions" | "patterns" | "settings";

const BG_PANEL = "#fbeaf0";

export function ReflectiveInstancePanels({
  instanceId,
  inst,
  onRefreshInstance,
  onDeleteInstance,
}: {
  instanceId: string;
  inst: MemoryInstanceDTO;
  onRefreshInstance: () => void;
  onDeleteInstance: () => void;
}) {
  void onRefreshInstance;
  const [tab, setTab] = useState<Tab>("overview");

  return (
    <div className="flex min-h-0 flex-1 flex-col bg-bg3">
      <header className="sticky top-0 z-10 shrink-0 border-b border-border bg-bg">
        <div className="flex h-[52px] items-center gap-0 px-7">
          <div className="mr-4 flex min-w-0 flex-1 flex-col justify-center">
            <div className="flex min-w-0 items-baseline gap-2">
              <h1 className="truncate text-[15px] font-medium tracking-tight text-ink">{inst.name}</h1>
              <span
                className="shrink-0 rounded-md px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-white"
                style={{ backgroundColor: COL }}
              >
                Reflective
              </span>
            </div>
            <p className="truncate text-[11px] text-subtle">
              Instance <span className="font-mono">{instanceId.slice(0, 8)}…</span> · {inst.status}
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-4">
            <button
              type="button"
              className="text-[12px] font-medium text-error hover:underline"
              onClick={onDeleteInstance}
            >
              Delete
            </button>
            <Link href="/instances" className="text-[12px] font-medium text-accent hover:underline">
              All instances
            </Link>
          </div>
        </div>
        <div className="px-7">
          <MemoryTypePillsRow activeId="reflective" />
          <nav className="flex gap-0">
            {(
              [
                ["overview", "Overview"],
                ["reactions", "Reactions"],
                ["patterns", "Patterns"],
                ["settings", "Settings"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                type="button"
                onClick={() => setTab(id)}
                className={clsx(
                  "relative flex h-[46px] items-center px-4 text-[13px] hover:text-ink",
                  tab === id ? "font-medium text-ink" : "text-muted",
                )}
              >
                {label}
                {tab === id ? (
                  <span className="absolute bottom-0 left-3 right-3 h-0.5 rounded-sm" style={{ backgroundColor: COL }} />
                ) : null}
              </button>
            ))}
          </nav>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto px-7 py-6">
        {tab === "overview" ? (
          <div className="max-w-[720px] space-y-4">
            <div className="rounded-xl border border-border bg-bg px-4 py-3.5 text-[13px] leading-relaxed text-muted">
              Reflective ingestion, reaction extraction, and pattern APIs are staged for a future backend release. Your
              wizard configuration is stored with this instance and will apply when extraction is wired.
            </div>
            <div
              className="rounded-xl px-4 py-3 text-[12px]"
              style={{ background: BG_PANEL, border: `1px solid ${COL}33`, color: COL }}
            >
              <strong>Privacy:</strong> This memory type carries sensitive behavioural data — follow your consent flows
              and retention choices from the wizard.
            </div>
          </div>
        ) : (
          <div className="rounded-xl border border-border bg-bg px-4 py-8 text-center text-[13px] text-muted">
            {tab === "reactions" ? "Reactions list and playground — coming soon." : null}
            {tab === "patterns" ? "Cross-episode patterns and tensions — coming soon." : null}
            {tab === "settings" ? "Instance JSON config is editable via API; dashboard editor coming soon." : null}
          </div>
        )}
      </div>
    </div>
  );
}
