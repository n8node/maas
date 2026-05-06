"use client";

import clsx from "clsx";
import { useMemo } from "react";

import {
  filterMemoryTypePickerSpecs,
  MEMORY_TYPE_COMPARE_ROWS,
  MEMORY_TYPE_PICKER_SPECS,
  type MemoryKind,
  type MemoryTypeFilter,
  type MemoryTypePickerSpec,
} from "@/components/instances/memoryTypePickerData";

function badgeClasses(variant: MemoryTypePickerSpec["badges"][number]["variant"]): string {
  switch (variant) {
    case "pop":
      return "bg-[#eeedfe] text-[#534ab7]";
    case "easy":
      return "bg-[#eaf3de] text-[#3b6d11]";
    case "adv":
      return "bg-[#faeeda] text-[#854f0b]";
    case "free":
      return "bg-[#eaf3de] text-[#3b6d11]";
  }
}

const FILTER_BUTTONS: Array<{ id: MemoryTypeFilter; label: string }> = [
  { id: "all", label: "All" },
  { id: "beginner", label: "Quick start" },
  { id: "agent", label: "For agents" },
  { id: "knowledge", label: "Knowledge" },
];

export type MemoryTypePickerStepProps = {
  memoryType: MemoryKind;
  step1HasExplicitPick: boolean;
  typeFilter: MemoryTypeFilter;
  onTypeFilterChange: (f: MemoryTypeFilter) => void;
  compareOpen: boolean;
  onCompareOpenChange: (open: boolean) => void;
  onSelectType: (kind: MemoryKind | null) => void;
  planAllowsMemoryType: (id: MemoryKind) => boolean;
};

export function MemoryTypePickerStep({
  memoryType,
  step1HasExplicitPick,
  typeFilter,
  onTypeFilterChange,
  compareOpen,
  onCompareOpenChange,
  onSelectType,
  planAllowsMemoryType,
}: MemoryTypePickerStepProps) {
  const filteredSpecs = useMemo(() => filterMemoryTypePickerSpecs(typeFilter), [typeFilter]);

  function onCardActivate(id: MemoryKind, allowed: boolean) {
    if (!allowed) return;
    if (step1HasExplicitPick && memoryType === id) {
      onSelectType(null);
    } else {
      onSelectType(id);
    }
  }

  return (
    <>
      <h1 className="text-[18px] font-medium tracking-[-0.02em] text-ink">Choose memory type</h1>
      <p className="mt-1 max-w-2xl text-[13px] leading-snug text-subtle">
        Each type stores and retrieves information differently. Pick the one that matches how your agent needs to use
        memory.
      </p>

      <div className="mt-5 flex flex-wrap items-center gap-[7px]">
        <span className="mr-0.5 text-[11px] text-subtle">Show:</span>
        {FILTER_BUTTONS.map((b) => (
          <button
            key={b.id}
            type="button"
            onClick={() => onTypeFilterChange(b.id)}
            className={clsx(
              "rounded-full border px-3 py-1 text-[11px] font-medium transition-colors",
              typeFilter === b.id
                ? "border-ink bg-ink text-white"
                : "border-border2 bg-transparent text-muted hover:bg-bg2",
            )}
          >
            {b.label}
          </button>
        ))}
        <div className="min-w-[8px] flex-1" />
        <button
          type="button"
          onClick={() => onCompareOpenChange(!compareOpen)}
          className="flex items-center gap-1 py-1 text-[11px] text-subtle hover:text-ink"
        >
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
            <line x1="2" y1="3" x2="10" y2="3" stroke="currentColor" strokeWidth="1" />
            <line x1="2" y1="6" x2="10" y2="6" stroke="currentColor" strokeWidth="1" />
            <line x1="2" y1="9" x2="7" y2="9" stroke="currentColor" strokeWidth="1" />
          </svg>
          Compare all types
        </button>
      </div>

      {compareOpen ? (
        <div className="mb-4 mt-4 overflow-hidden rounded-xl border border-border bg-bg">
          <div
            className="grid border-b border-border bg-bg2 text-left"
            style={{ gridTemplateColumns: "140px repeat(6, minmax(0, 1fr))" }}
          >
            <div className="flex items-center border-r border-border px-2.5 py-2 text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">
              Feature
            </div>
            {MEMORY_TYPE_PICKER_SPECS.map((t) => (
              <div
                key={t.id}
                className="flex items-center gap-1 border-r border-border px-2.5 py-2 text-[10px] font-medium uppercase tracking-[0.06em] text-subtle last:border-r-0"
              >
                <span className="h-2 w-2 shrink-0 rounded-full" style={{ background: t.col }} aria-hidden />
                {t.name}
              </div>
            ))}
          </div>
          {MEMORY_TYPE_COMPARE_ROWS.map((row) => (
            <div
              key={row.label}
              className="grid border-b border-border last:border-b-0"
              style={{ gridTemplateColumns: "140px repeat(6, minmax(0, 1fr))" }}
            >
              <div className="flex items-center border-r border-border bg-bg2 px-2.5 py-2 text-[11px] font-medium text-muted">
                {row.label}
              </div>
              {row.cells.map((cell, i) => (
                <div
                  key={`${row.label}-${i}`}
                  className="flex items-center border-r border-border px-2.5 py-2 text-[11px] text-muted last:border-r-0"
                >
                  {cell === "✓" ? (
                    <span className="text-[#3b6d11]" aria-label="Yes">
                      ✓
                    </span>
                  ) : cell === "✕" ? (
                    <span className="text-subtle" aria-label="No">
                      —
                    </span>
                  ) : (
                    cell
                  )}
                </div>
              ))}
            </div>
          ))}
        </div>
      ) : null}

      <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
        {filteredSpecs.map((t) => {
          const allowed = planAllowsMemoryType(t.id);
          const isSel = allowed && step1HasExplicitPick && memoryType === t.id;
          return (
            <div
              key={t.id}
              className={clsx(
                "relative cursor-pointer overflow-hidden rounded-xl border-[1.5px] bg-bg transition-[border-color,box-shadow]",
                !allowed && "cursor-not-allowed opacity-50",
                allowed && isSel && "shadow-[0_2px_14px_rgba(0,0,0,0.08)]",
                allowed && isSel ? "border-ink" : "border-border hover:border-border2 hover:shadow-[0_2px_14px_rgba(0,0,0,0.07)]",
                !allowed && "border-border",
              )}
              role="button"
              tabIndex={allowed ? 0 : -1}
              onKeyDown={(e) => {
                if (!allowed) return;
                if (e.key === "Enter" || e.key === " ") {
                  e.preventDefault();
                  onCardActivate(t.id, allowed);
                }
              }}
              onClick={() => onCardActivate(t.id, allowed)}
            >
              <div
                className={clsx(
                  "h-[3px] w-full rounded-t-xl transition-[height] duration-150 hover:h-1",
                  allowed && isSel && "h-1",
                )}
                style={{ background: t.accent }}
              />

              <div className="flex items-start gap-3 px-4 pb-2.5 pt-3.5">
                <div
                  className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[10px] text-[22px] leading-none"
                  style={{ background: t.bg }}
                  aria-hidden
                >
                  {t.emoji}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[15px] font-medium leading-tight" style={{ color: t.col }}>
                    {t.name}
                  </div>
                  <p className="mt-0.5 text-[12px] leading-snug text-muted">{t.tagline}</p>
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {t.badges.map((b) => (
                      <span
                        key={b.text}
                        className={clsx("rounded-[10px] px-[7px] py-0.5 text-[10px] font-medium", badgeClasses(b.variant))}
                      >
                        {b.text}
                      </span>
                    ))}
                  </div>
                </div>
                <div className="mt-0.5 shrink-0" aria-hidden>
                  {isSel ? (
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                      <circle cx="10" cy="10" r="9" fill={t.col} />
                      <polyline
                        points="5,10 8.5,13.5 15,7"
                        stroke="white"
                        strokeWidth="1.8"
                        strokeLinecap="round"
                        fill="none"
                      />
                    </svg>
                  ) : (
                    <svg width="20" height="20" viewBox="0 0 20 20" fill="none">
                      <circle cx="10" cy="10" r="9" stroke="var(--border2)" strokeWidth="1.5" className="stroke-border2" />
                    </svg>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap gap-1.5 px-4 pb-2.5">
                {t.traits.map((tr) => (
                  <span
                    key={`${t.id}-${tr.label}`}
                    className="inline-flex items-center gap-1 rounded px-2 py-0.5 text-[10px] text-muted bg-bg2"
                  >
                    <span className="text-[11px]" aria-hidden>
                      {tr.ico}
                    </span>
                    {tr.label}
                  </span>
                ))}
              </div>

              <div className="border-t border-border px-4 py-2.5">
                <div className="mb-1.5 text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">Ideal for</div>
                <div className="flex flex-wrap gap-1">
                  {t.usecases.map((u) => (
                    <span key={u} className="rounded bg-bg2 px-2 py-0.5 text-[11px] text-muted">
                      {u}
                    </span>
                  ))}
                </div>
              </div>

              <div
                className="grid border-t border-border bg-bg"
                style={{ gridTemplateColumns: "repeat(3, 1fr)" }}
              >
                {t.metrics.map((m, mi) => (
                  <div
                    key={m.label}
                    className={clsx(
                      "border-border px-3 py-2 text-center",
                      mi < t.metrics.length - 1 ? "border-r" : "",
                    )}
                  >
                    <div className="text-[12px] font-medium text-ink">{m.value}</div>
                    <div className="mt-0.5 text-[9px] font-medium uppercase tracking-[0.05em] text-subtle">{m.label}</div>
                  </div>
                ))}
              </div>

              {isSel ? (
                <div className="border-t border-border bg-bg2 px-4 py-3">
                  <div className="mb-1.5 text-[11px] font-medium uppercase tracking-[0.05em] text-muted">
                    Example query &amp; response
                  </div>
                  <div className="mb-2 rounded-lg border border-border bg-bg p-3">
                    <div className="mb-1 text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">Query</div>
                    <div className="text-[11px] italic text-muted">&ldquo;{t.example.q}&rdquo;</div>
                    <div className="mb-1 mt-1.5 text-[10px] font-medium uppercase tracking-[0.06em] text-subtle">
                      Response
                    </div>
                    <div
                      className="memory-type-example-a text-[11px] leading-relaxed text-muted [&_em]:not-italic"
                      dangerouslySetInnerHTML={{ __html: t.example.answerHtml }}
                    />
                  </div>
                  <div
                    className="text-[11px] leading-relaxed text-subtle [&_strong]:font-medium [&_strong]:text-muted"
                    dangerouslySetInnerHTML={{ __html: t.diffHtml }}
                  />
                </div>
              ) : null}

              <div className="flex items-center justify-between border-t border-border px-4 py-3">
                <span className="text-[11px] text-subtle">
                  {isSel ? "Selected — configure in next step" : allowed ? "Click to select" : "Not included in your plan"}
                </span>
                <button
                  type="button"
                  disabled={!allowed}
                  onClick={(e) => {
                    e.stopPropagation();
                    onCardActivate(t.id, allowed);
                  }}
                  className={clsx(
                    "flex items-center gap-1.5 rounded-lg px-[18px] py-[7px] text-[13px] font-medium transition-opacity",
                    allowed ? "hover:opacity-[0.88]" : "cursor-not-allowed opacity-50",
                    isSel ? "text-white" : "bg-bg2 text-muted",
                  )}
                  style={isSel ? { background: t.col } : undefined}
                >
                  {isSel ? (
                    <>
                      <svg width="11" height="11" viewBox="0 0 11 11" fill="none" aria-hidden>
                        <polyline
                          points="1.5,5.5 4.5,8.5 9.5,3"
                          stroke="white"
                          strokeWidth="1.4"
                          strokeLinecap="round"
                        />
                      </svg>
                      Selected
                    </>
                  ) : (
                    `Select ${t.name}`
                  )}
                </button>
              </div>
            </div>
          );
        })}
      </div>
    </>
  );
}
