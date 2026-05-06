"use client";

import clsx from "clsx";
import Link from "next/link";
import { Play, Plus } from "lucide-react";
import { useCallback, useEffect, useRef, useState } from "react";

import {
  AGENT_QUERY_RESULTS,
  AGENT_SAMPLE_QUESTIONS,
  type AnswerSegment,
  type DemoCitation,
  RAG_QUERY_RESULTS,
  RAG_SAMPLE_QUESTIONS,
  WIKI_CONCEPTS_DEMO,
} from "@/components/dashboard/welcome/data";
import { DashboardSidebar } from "@/components/dashboard/DashboardSidebar";
import { billingMeRequest, listAgents, type BillingMeData, type MeUser } from "@/lib/api";
import { formatTokens } from "@/lib/format";
import {
  readOnboardingBarHidden,
  readOnboardingProgress,
  writeOnboardingBarHidden,
  writeOnboardingProgressMax,
} from "@/lib/onboardingStorage";
import { getToken } from "@/lib/token";

type Props = {
  user: MeUser;
  onLogout: () => void;
  /** Superadmin opened `/?welcome_preview=1` to inspect the new-user welcome flow. */
  superadminPreview?: boolean;
};

type DemoId = "rag" | "wiki" | "agent";

type ProposalDecision = "pending" | "approved" | "rejected";

function StepChevron() {
  return (
    <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0 text-white/20" aria-hidden>
      <polyline points="4,2 8,6 4,10" stroke="currentColor" strokeWidth="1" />
    </svg>
  );
}

function renderAnswerSegments(segments: AnswerSegment[], keyPrefix: string) {
  return segments.map((seg, i) => {
    if (seg.kind === "text") {
      return <span key={`${keyPrefix}-t-${i}`}>{seg.value}</span>;
    }
    const label = seg.variant === "rag" ? `[RAG:${seg.id}]` : `[Ep:${seg.id}]`;
    const cls =
      seg.variant === "rag"
        ? "bg-[#e6f1fb] text-[#185fa5]"
        : "bg-[#eaf3de] text-[#3b6d11]";
    return (
      <span key={`${keyPrefix}-c-${i}`} className={clsx("rounded px-1 py-0.5 text-[10px] font-medium")}>
        {label}
      </span>
    );
  });
}

function citationBadgeClass(src: DemoCitation["src"]) {
  if (src === "RAG") return "bg-[#e6f1fb] text-[#185fa5]";
  if (src === "Episodic") return "bg-[#eaf3de] text-[#3b6d11]";
  return "bg-[#eeedfe] text-[#534ab7]";
}

function trustBadge(state: "active" | "stale" | "disputed") {
  if (state === "active") return "bg-[#eaf3de] text-[#3b6d11]";
  if (state === "stale") return "bg-[#faeeda] text-[#854f0b]";
  return "bg-[#fcebeb] text-[#a32d2d]";
}

export function WelcomeOnboarding({ user, onLogout, superadminPreview = false }: Props) {
  const token = getToken() ?? "";
  const whatsNextRef = useRef<HTMLDivElement | null>(null);
  const [billing, setBilling] = useState<BillingMeData | null>(null);
  const [agentCount, setAgentCount] = useState(0);

  const [showOnboardingBar, setShowOnboardingBar] = useState(true);
  const [stepsDone, setStepsDone] = useState(1);

  const [openDemo, setOpenDemo] = useState<DemoId | null>(null);

  const [ragTab, setRagTab] = useState<"query" | "how" | "api">("query");
  const [wikiTab, setWikiTab] = useState<"concepts" | "gardener" | "how">("concepts");
  const [agentTab, setAgentTab] = useState<"query" | "layers" | "how">("query");

  const [ragLoading, setRagLoading] = useState(false);
  const [ragShown, setRagShown] = useState(false);
  const [ragResult, setRagResult] = useState<(typeof RAG_QUERY_RESULTS)[string] | null>(null);
  const [ragHighlight, setRagHighlight] = useState<number | null>(null);

  const [agentLoading, setAgentLoading] = useState(false);
  const [agentShown, setAgentShown] = useState(false);
  const [agentResult, setAgentResult] = useState<(typeof AGENT_QUERY_RESULTS)[string] | null>(null);
  const [agentHighlight, setAgentHighlight] = useState<number | null>(null);

  const [p1, setP1] = useState<ProposalDecision>("pending");
  const [p2, setP2] = useState<ProposalDecision>("pending");

  const bumpStep = useCallback((n: number) => {
    writeOnboardingProgressMax(n);
    setStepsDone((s) => Math.max(s, n));
  }, []);

  useEffect(() => {
    setShowOnboardingBar(!readOnboardingBarHidden());
    setStepsDone(readOnboardingProgress());
  }, []);

  useEffect(() => {
    if (!token) return;
    billingMeRequest(token)
      .then(setBilling)
      .catch(() => setBilling(null));
    listAgents(token)
      .then((a) => setAgentCount(Array.isArray(a) ? a.length : 0))
      .catch(() => setAgentCount(0));
  }, [token]);

  useEffect(() => {
    if (!openDemo) return;
    window.requestAnimationFrame(() => {
      document.getElementById(`workspace-${openDemo}`)?.scrollIntoView({ behavior: "smooth", block: "nearest" });
    });
  }, [openDemo]);

  useEffect(() => {
    if (!openDemo) return;
    bumpStep(2);
  }, [openDemo, bumpStep]);

  const dismissBar = () => {
    writeOnboardingBarHidden();
    setShowOnboardingBar(false);
  };

  const openDemoWorkspace = (id: DemoId) => {
    setOpenDemo((cur) => (cur === id ? null : id));
  };

  const closeDemoWorkspace = (id: DemoId) => {
    setOpenDemo((cur) => (cur === id ? null : cur));
  };

  const runRagQuery = (qi: number, q: string) => {
    setRagHighlight(qi);
    setRagShown(true);
    setRagLoading(true);
    setRagResult(null);
    window.setTimeout(() => {
      setRagLoading(false);
      setRagResult(RAG_QUERY_RESULTS[q] ?? RAG_QUERY_RESULTS[RAG_SAMPLE_QUESTIONS[0]]);
      bumpStep(3);
    }, 1000);
  };

  const runAgentQuery = (qi: number, q: string) => {
    setAgentHighlight(qi);
    setAgentShown(true);
    setAgentLoading(true);
    setAgentResult(null);
    window.setTimeout(() => {
      setAgentLoading(false);
      setAgentResult(AGENT_QUERY_RESULTS[q] ?? AGENT_QUERY_RESULTS[AGENT_SAMPLE_QUESTIONS[0]]);
      bumpStep(3);
    }, 1800);
  };

  const approveProposal = (which: 1 | 2) => {
    if (which === 1) setP1("approved");
    else setP2("approved");
    bumpStep(3);
  };

  const rejectProposal = (which: 1 | 2) => {
    if (which === 1) setP1("rejected");
    else setP2("rejected");
  };

  const planLabel = billing?.plan ? `${billing.plan.name} plan` : "Free plan";
  const tokensLabel =
    billing != null ? `${formatTokens(billing.tokens_remaining)} · ${billing.plan?.name ?? "Free"} plan` : "—";

  const pct = (stepsDone / 4) * 100;
  const localPart = user.email.split("@")[0] ?? user.email;

  /** stepsDone = milestones completed (1 = signed up …); step row i is 1..4 */
  function stepRowState(i: number): "done" | "active" | "todo" {
    if (stepsDone >= 4) return "done";
    if (i <= stepsDone) return "done";
    if (i === stepsDone + 1) return "active";
    return "todo";
  }

  const stepLabels = ["Signed up", "Try the demos", "Ingest your data", "Create first instance"] as const;

  return (
    <div className="min-h-screen bg-bg3 pl-[220px]">
      <DashboardSidebar
        userEmail={user.email}
        planLabel={planLabel}
        instanceCount={0}
        agentCount={agentCount}
        isSuperadmin={user.role === "superadmin"}
        onLogout={onLogout}
      />

      <div className="flex min-h-screen flex-col">
        <div
          className="h-[3px] shrink-0 rounded-none rounded-br-[3px] rounded-bl-[3px]"
          style={{
            background: "linear-gradient(to right,#e6f1fb,#eeedfe,#eaf3de,#faeeda,#faece7,#fbeaf0)",
          }}
          aria-hidden
        />

        {superadminPreview ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-accent-bg px-4 py-2 text-[12px]">
            <p className="min-w-0 text-accent">
              <span className="font-medium">Welcome preview</span>
              <span className="text-muted">
                {" "}
                — Superadmin-only; new accounts with no instances see this screen automatically.
              </span>
            </p>
            <Link
              href="/"
              className="shrink-0 rounded-lg border border-border2 bg-bg px-3 py-1.5 text-[11px] font-medium text-ink hover:bg-bg2"
            >
              Back to overview
            </Link>
          </div>
        ) : null}

        {showOnboardingBar ? (
          <div className="sticky top-0 z-30 flex items-center gap-3.5 bg-ink px-6 py-2.5 text-white">
            <div className="flex flex-1 flex-wrap items-center gap-1.5">
              {stepLabels.map((label, idx) => {
                const i = idx + 1;
                const st = stepRowState(i);
                return (
                  <span key={label} className="flex items-center gap-1.5">
                    {idx > 0 ? <StepChevron /> : null}
                    <div
                      className={clsx(
                        "flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-[12px]",
                        st === "done" && "text-[#86efac]",
                        st === "active" && "bg-white/[0.12] font-medium text-white",
                        st === "todo" && "text-white/40",
                      )}
                    >
                      {st === "done" ? (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#22c55e]">
                          <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden>
                            <polyline
                              points=".5,4 2.5,6 7.5,1.5"
                              stroke="white"
                              strokeWidth="1.2"
                              strokeLinecap="round"
                            />
                          </svg>
                        </span>
                      ) : st === "active" ? (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white text-[9px] font-semibold text-ink">
                          {i}
                        </span>
                      ) : (
                        <span className="flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-white/[0.15] text-[9px] text-white/50">
                          {i}
                        </span>
                      )}
                      {label}
                    </div>
                  </span>
                );
              })}
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <div className="h-[3px] w-20 overflow-hidden rounded-sm bg-white/[0.15]">
                <div className="h-full rounded-sm bg-[#22c55e] transition-[width] duration-300 ease-out" style={{ width: `${pct}%` }} />
              </div>
              <span className="whitespace-nowrap text-[11px] text-white/60">
                {stepsDone} of 4
              </span>
            </div>
            <button
              type="button"
              onClick={dismissBar}
              className="p-1 font-sans text-base leading-none text-white/40 hover:text-white/80"
              aria-label="Dismiss onboarding bar"
            >
              ×
            </button>
          </div>
        ) : null}

        <header className="flex h-[50px] shrink-0 items-center justify-between border-b border-border bg-bg px-6">
          <span className="text-[15px] font-medium text-ink">Overview</span>
          <div className="flex items-center gap-2">
            <span className="self-center text-[12px] text-subtle">Demo workspace · expires in 14 days</span>
            <Link
              href="/instances/new"
              className="inline-flex items-center gap-1.5 rounded-lg bg-ink px-4 py-2 text-[13px] font-medium text-bg hover:opacity-90"
            >
              <Plus className="h-3 w-3" strokeWidth={2} aria-hidden />
              New instance
            </Link>
          </div>
        </header>

        <div className="mx-auto w-full max-w-[920px] px-6 py-7 text-[13px]">
          <section className="mb-7">
            <div className="mb-5 flex flex-wrap items-start justify-between gap-4">
              <div>
                <h1 className="text-[22px] font-medium tracking-tight text-ink">Welcome to Mnemoniqa 👋</h1>
                <p className="mt-1 text-[14px] leading-relaxed text-subtle">
                  Your demo workspace is ready — three live examples showing
                  <br />
                  different memory types. Try them, then build your own.
                </p>
                <div className="mt-3.5 flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={() => openDemoWorkspace("agent")}
                    className="inline-flex items-center gap-2 rounded-lg bg-ink px-[18px] py-2 text-[13px] font-medium text-bg hover:opacity-90"
                  >
                    <Play className="h-3 w-3 fill-bg text-bg" aria-hidden />
                    Try the Agent demo
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      dismissBar();
                      whatsNextRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
                    }}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-border2 bg-transparent px-4 py-2 text-[13px] text-muted hover:bg-bg2 hover:text-ink"
                  >
                    Skip to dashboard
                  </button>
                </div>
              </div>
              <div className="flex flex-col items-end gap-2">
                <div className="flex items-center gap-2 rounded-[12px] border border-border bg-bg px-3.5 py-2.5">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#22c55e]" aria-hidden />
                  <div>
                    <div className="text-[12px] text-muted">Demo tokens</div>
                    <div className="text-[13px] font-medium text-ink">Unlimited · free forever</div>
                  </div>
                </div>
                <div className="flex items-center gap-2 rounded-[12px] border border-border bg-bg px-3.5 py-2.5">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#534ab7]" aria-hidden />
                  <div>
                    <div className="text-[12px] text-muted">Your token balance</div>
                    <div className="text-[13px] font-medium text-ink">{tokensLabel}</div>
                  </div>
                </div>
              </div>
            </div>
          </section>

          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13px] font-medium text-ink">
              Demo instances
              <span className="rounded px-1.5 py-0.5 text-[10px] font-semibold tracking-wide bg-[#faeeda] text-[#854f0b]">
                DEMO
              </span>
            </div>
            <span className="text-[12px] text-subtle">Pre-filled with real data · click to explore</span>
          </div>

          <div className="mb-7 grid grid-cols-1 gap-3 md:grid-cols-3">
            <button
              type="button"
              onClick={() => openDemoWorkspace("rag")}
              className={clsx(
                "cursor-pointer overflow-hidden rounded-[12px] border bg-bg text-left transition-all hover:border-border2 hover:shadow-md",
                openDemo === "rag" ? "border-border2 shadow-md" : "border-border",
              )}
            >
              <div className="h-[3px] w-full bg-[#185fa5]" />
              <div className="px-4 py-3.5">
                <div className="mb-2.5 flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#e6f1fb]">
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                      <rect x="1" y="2" width="12" height="1.5" rx="0.75" fill="#185fa5" />
                      <rect x="1" y="5.5" width="9" height="1.5" rx="0.75" fill="#185fa5" opacity="0.6" />
                      <rect x="1" y="9" width="10.5" height="1.5" rx="0.75" fill="#185fa5" opacity="0.4" />
                    </svg>
                  </div>
                  <div>
                    <div className="mb-0.5 text-[10px] font-medium text-subtle">Demo instance</div>
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-[#e6f1fb] text-[#185fa5]">RAG</span>
                  </div>
                </div>
                <div className="mb-1 text-[14px] font-medium text-ink">FAQ Knowledge Base</div>
                <p className="mb-3 text-[12px] leading-snug text-subtle">
                  Mnemoniqa docs chunked and indexed. Ask any question — get cited answers from the source.
                </p>
                <div className="mb-3 grid grid-cols-2 gap-1.5">
                  <div className="rounded-md bg-bg2 px-2 py-1.5">
                    <div className="text-[14px] font-medium text-ink">847</div>
                    <div className="text-[9px] uppercase tracking-wide text-subtle">Chunks</div>
                  </div>
                  <div className="rounded-md bg-bg2 px-2 py-1.5">
                    <div className="text-[14px] font-medium text-ink">0.91</div>
                    <div className="text-[9px] uppercase tracking-wide text-subtle">Avg score</div>
                  </div>
                </div>
                <span className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#185fa5] py-2 text-[12px] font-medium text-white hover:opacity-90">
                  <Play className="h-2.5 w-2.5 fill-white" aria-hidden />
                  Try: ask a question
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => openDemoWorkspace("wiki")}
              className={clsx(
                "cursor-pointer overflow-hidden rounded-[12px] border bg-bg text-left transition-all hover:border-border2 hover:shadow-md",
                openDemo === "wiki" ? "border-border2 shadow-md" : "border-border",
              )}
            >
              <div className="h-[3px] w-full bg-[#534ab7]" />
              <div className="px-4 py-3.5">
                <div className="mb-2.5 flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#eeedfe]">
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
                      <rect x="1.5" y="1.5" width="11" height="11" rx="2" stroke="#534ab7" strokeWidth="1" />
                      <line x1="4" y1="5" x2="10" y2="5" stroke="#534ab7" strokeWidth="1" />
                      <line x1="4" y1="7.5" x2="8" y2="7.5" stroke="#534ab7" strokeWidth="1" opacity="0.6" />
                    </svg>
                  </div>
                  <div>
                    <div className="mb-0.5 text-[10px] font-medium text-subtle">Demo instance</div>
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-[#eeedfe] text-[#534ab7]">Wiki</span>
                  </div>
                </div>
                <div className="mb-1 text-[14px] font-medium text-ink">Product Knowledge Base</div>
                <p className="mb-3 text-[12px] leading-snug text-subtle">
                  Living concept graph extracted from docs. Gardener already found 2 proposals — approve or reject them.
                </p>
                <div className="mb-3 grid grid-cols-2 gap-1.5">
                  <div className="rounded-md bg-bg2 px-2 py-1.5">
                    <div className="text-[14px] font-medium text-ink">24</div>
                    <div className="text-[9px] uppercase tracking-wide text-subtle">Concepts</div>
                  </div>
                  <div className="rounded-md bg-bg2 px-2 py-1.5">
                    <div className="text-[14px] font-medium text-[#ba7517]">2</div>
                    <div className="text-[9px] uppercase tracking-wide text-subtle">Proposals</div>
                  </div>
                </div>
                <span className="flex w-full items-center justify-center gap-1.5 rounded-md bg-[#534ab7] py-2 text-[12px] font-medium text-white hover:opacity-90">
                  <Play className="h-2.5 w-2.5 fill-white" aria-hidden />
                  Try: review proposals
                </span>
              </div>
            </button>

            <button
              type="button"
              onClick={() => openDemoWorkspace("agent")}
              className={clsx(
                "cursor-pointer overflow-hidden rounded-[12px] border bg-bg text-left transition-all hover:border-border2 hover:shadow-md",
                openDemo === "agent" ? "border-border2 shadow-md" : "border-border",
              )}
            >
              <div className="h-[3px] w-full bg-ink" />
              <div className="px-4 py-3.5">
                <div className="mb-2.5 flex items-center gap-2">
                  <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-bg2 text-[16px]">🤖</div>
                  <div>
                    <div className="mb-0.5 text-[10px] font-medium text-subtle">Demo agent</div>
                    <span className="rounded px-1.5 py-0.5 text-[10px] font-medium bg-bg2 text-muted">Agent · 2 layers</span>
                  </div>
                </div>
                <div className="mb-1 text-[14px] font-medium text-ink">Coach Bot</div>
                <p className="mb-3 text-[12px] leading-snug text-subtle">
                  Unified agent combining RAG + Episodic. One query, two memory types, one synthesised answer with
                  cross-layer citations.
                </p>
                <div className="mb-3 grid grid-cols-2 gap-1.5">
                  <div className="rounded-md bg-bg2 px-2 py-1.5">
                    <div className="text-[14px] font-medium text-ink">2</div>
                    <div className="text-[9px] uppercase tracking-wide text-subtle">Layers</div>
                  </div>
                  <div className="rounded-md bg-bg2 px-2 py-1.5">
                    <div className="text-[14px] font-medium text-ink">weighted</div>
                    <div className="text-[9px] uppercase tracking-wide text-subtle">Strategy</div>
                  </div>
                </div>
                <span className="flex w-full items-center justify-center gap-1.5 rounded-md bg-ink py-2 text-[12px] font-medium text-bg hover:opacity-90">
                  <Play className="h-2.5 w-2.5 fill-bg text-bg" aria-hidden />
                  Try: unified query
                </span>
              </div>
            </button>
          </div>

          {/* RAG workspace */}
          <div
            id="workspace-rag"
            className={clsx("mb-5 overflow-hidden rounded-[12px] border border-border bg-bg", openDemo === "rag" ? "block" : "hidden")}
          >
            <div className="flex border-b border-border px-4">
              {(
                [
                  ["query", "Ask a question"],
                  ["how", "How RAG works"],
                  ["api", "API call"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setRagTab(id)}
                  className={clsx(
                    "-mb-px flex h-10 items-center border-b-2 px-3 text-[12px]",
                    ragTab === id ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink",
                  )}
                >
                  {label}
                </button>
              ))}
              <div className="flex flex-1 items-center justify-end gap-2 py-0">
                <span className="text-[11px] text-subtle">Tokens used: 0 (demo is free)</span>
                <button type="button" onClick={() => closeDemoWorkspace("rag")} className="text-subtle hover:text-ink" aria-label="Close">
                  ×
                </button>
              </div>
            </div>
            {ragTab === "query" && (
              <div className="p-4">
                <div className="mb-2 text-[12px] font-medium text-muted">Sample questions — click to run</div>
                <div className="mb-3.5 flex flex-col gap-1.5">
                  {RAG_SAMPLE_QUESTIONS.map((q, qi) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => runRagQuery(qi, q)}
                      className={clsx(
                        "group flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-[12px] text-muted transition-all hover:border-border2 hover:bg-bg",
                        ragHighlight === qi ? "border-border2 bg-bg" : "border-transparent bg-bg2",
                      )}
                    >
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-[#185fa5]" />
                      <span className="flex-1">{q}</span>
                      <span className="rounded border border-border2 bg-bg px-2 py-0.5 text-[10px] font-medium group-hover:border-ink group-hover:bg-ink group-hover:text-bg">
                        Run →
                      </span>
                    </button>
                  ))}
                </div>
                {ragShown ? (
                  <div>
                    {ragLoading ? (
                      <div className="flex items-center gap-2 py-3 text-[12px] text-subtle">
                        <span className="flex gap-0.5">
                          <span className="h-[5px] w-[5px] animate-welcomeblink rounded-full bg-border2" />
                          <span className="h-[5px] w-[5px] animate-welcomeblink rounded-full bg-border2 [animation-delay:0.2s]" />
                          <span className="h-[5px] w-[5px] animate-welcomeblink rounded-full bg-border2 [animation-delay:0.4s]" />
                        </span>
                        Retrieving from 847 chunks…
                      </div>
                    ) : ragResult ? (
                      <div>
                        <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Answer</div>
                        <div className="mb-2.5 rounded-lg bg-bg2 px-3.5 py-3 text-[12px] leading-relaxed">
                          {renderAnswerSegments(ragResult.segments, "rag")}
                        </div>
                        <div className="mb-1.5 flex justify-between">
                          <span className="text-[10px] font-medium uppercase tracking-wide text-subtle">Citations</span>
                          <span className="text-[10px] text-subtle">{ragResult.meta}</span>
                        </div>
                        <div className="space-y-1">
                          {ragResult.citations.map((c) => (
                            <div key={`${c.src}-${c.id}`} className="flex items-start gap-2 rounded-lg border border-border bg-bg px-2.5 py-1.5 text-[11px]">
                              <span className={clsx("shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium", citationBadgeClass(c.src))}>
                                {c.src}
                              </span>
                              <span className="flex-1 text-muted">
                                {c.id} — {c.text}
                              </span>
                              <span className="shrink-0 text-subtle">{c.score}</span>
                            </div>
                          ))}
                        </div>
                        <div className="relative mt-2 rounded-lg bg-ink px-3 py-2 text-[11px] leading-snug text-white before:absolute before:-top-1.5 before:left-4 before:size-0 before:border-b-[6px] before:border-l-[5px] before:border-r-[5px] before:border-b-ink before:border-l-transparent before:border-r-transparent before:content-['']">
                          This is <strong className="text-[#86efac]">Retrieval-Augmented Generation</strong>. The answer is assembled only
                          from chunks that scored above 0.7 similarity. Every sentence traces back to a source document.
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
            {ragTab === "how" && (
              <div className="p-4">
                <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ["📄", "Ingest", "File → chunks (512 tok, 64 overlap) → embed"],
                    ["🔍", "Query", "Embed query → cosine similarity → top-k chunks"],
                    ["📎", "Cite", "Every claim tagged [RAG:chunk_id] — full lineage"],
                    ["⚡", "Cost", "Embedding only at ingest. No LLM extraction."],
                  ].map(([ico, t, d]) => (
                    <div key={String(t)} className="rounded-lg bg-bg2 px-3 py-2.5 text-center">
                      <div className="mb-1 text-[18px]">{ico}</div>
                      <div className="mb-0.5 text-[11px] font-medium">{t}</div>
                      <div className="text-[10px] leading-snug text-subtle">{d}</div>
                    </div>
                  ))}
                </div>
                <p className="rounded-lg bg-bg2 px-3.5 py-3 text-[12px] leading-relaxed text-muted">
                  RAG is the fastest and cheapest memory type — no LLM at ingest time, no extraction model, no Gardener needed. Ideal
                  for document search, FAQ, knowledge retrieval where you want exact source tracing.
                </p>
              </div>
            )}
            {ragTab === "api" && (
              <div className="p-4">
                <pre className="overflow-x-auto rounded-lg bg-[#0f172a] p-3.5 font-mono text-[11px] leading-relaxed text-[#e2e8f0]">
                  <span className="text-[#94a3b8]"># Ingest a document</span>
                  {"\n"}
                  <span className="text-[#38bdf8]">POST</span> /api/v1/instances/<span className="text-[#86efac]">inst_abc</span>/ingest
                  {"\n"}
                  Authorization: Bearer ms_live_xxx{"\n"}
                  Content-Type: multipart/form-data{"\n\n"}
                  <span className="text-[#94a3b8]"># Query with top-k results</span>
                  {"\n"}
                  <span className="text-[#38bdf8]">POST</span> /api/v1/instances/<span className="text-[#86efac]">inst_abc</span>/query
                  {"\n"}
                  {`{
  "query": "What memory types are supported?",
  "top_k": 5,
  "user_id": "user_alice"
}`}
                  {"\n\n"}
                  <span className="text-[#94a3b8]"># Response includes citations</span>
                  {"\n"}
                  {`{ "answer": "Mnemoniqa supports 6 types [RAG:chunk_34]...",
  "citations": [{ "id": "chunk_34", "score": 0.94 }] }`}
                </pre>
              </div>
            )}
          </div>

          {/* Wiki workspace */}
          <div
            id="workspace-wiki"
            className={clsx("mb-5 overflow-hidden rounded-[12px] border border-border bg-bg", openDemo === "wiki" ? "block" : "hidden")}
          >
            <div className="flex border-b border-border px-4">
              {(
                [
                  ["concepts", "Concepts"],
                  ["gardener", "Gardener", "2"],
                  ["how", "How Wiki works"],
                ] as const
              ).map(([id, label, badge]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setWikiTab(id)}
                  className={clsx(
                    "-mb-px flex h-10 items-center gap-1 border-b-2 px-3 text-[12px]",
                    wikiTab === id ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink",
                  )}
                >
                  {label}
                  {badge ? (
                    <span className="rounded-md bg-[#faeeda] px-1 py-px text-[10px] text-[#854f0b]">{badge}</span>
                  ) : null}
                </button>
              ))}
              <div className="flex flex-1 justify-end">
                <button type="button" onClick={() => closeDemoWorkspace("wiki")} className="px-2 text-subtle hover:text-ink" aria-label="Close">
                  ×
                </button>
              </div>
            </div>
            {wikiTab === "concepts" && (
              <div className="p-4">
                <p className="mb-2.5 text-[12px] text-muted">
                  24 concept hypotheses extracted from Mnemoniqa documentation. Each has evidence spans, confidence, and relations to
                  other concepts.
                </p>
                <div>
                  {WIKI_CONCEPTS_DEMO.map((c) => (
                    <div key={c.name} className="flex items-center gap-2.5 border-b border-border py-2 text-[12px] last:border-0">
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full" style={{ background: c.col }} />
                      <span className="flex-1 font-medium text-ink">{c.name}</span>
                      <span className="rounded px-1.5 py-px text-[10px] font-medium" style={{ background: c.bg, color: c.col }}>
                        {c.type}
                      </span>
                      <div className="flex items-center gap-1">
                        <div className="h-[3px] w-9 overflow-hidden rounded-sm bg-bg2">
                          <div className="h-full rounded-sm" style={{ width: `${c.conf * 100}%`, background: c.col }} />
                        </div>
                        <span className="text-[11px] text-subtle">{c.conf.toFixed(2)}</span>
                      </div>
                      <span className={clsx("text-[10px] font-medium", trustBadge(c.state))}>{c.state}</span>
                    </div>
                  ))}
                </div>
                <div className="relative mt-2.5 rounded-lg bg-ink px-3 py-2 text-[11px] leading-snug text-white before:absolute before:-top-1.5 before:left-4 before:size-0 before:border-b-[6px] before:border-l-[5px] before:border-r-[5px] before:border-b-ink before:border-l-transparent before:border-r-transparent before:content-['']">
                  These are <strong className="text-[#86efac]">Concept Hypotheses</strong> — not just text chunks. Each concept has
                  confidence (supported by evidence), relations to other concepts, and a trust state. The Gardener reviews and refines them.
                </div>
              </div>
            )}
            {wikiTab === "gardener" && (
              <div className="p-4">
                <p className="mb-2.5 text-[12px] text-muted">
                  Gardener Phase 0 triage found 2 proposals. Review them — approve applies the change, reject sends to residuals.
                </p>
                <div
                  className={clsx(
                    "mb-2 rounded-lg bg-bg2 p-3",
                    p1 !== "pending" && "pointer-events-none opacity-40",
                  )}
                >
                  <div className="mb-1 flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="rounded px-2 py-0.5 text-[10px] font-medium bg-[#fbeaf0] text-[#993556]">merge</span>
                    <span className="text-[10px] text-subtle sm:ml-auto">Proposal #1 · confidence 0.87</span>
                    {p1 === "approved" ? (
                      <span className="rounded bg-[#eaf3de] px-2 py-0.5 text-[10px] font-medium text-[#3b6d11]">✓ Applied</span>
                    ) : null}
                    {p1 === "rejected" ? (
                      <span className="rounded bg-bg2 px-2 py-0.5 text-[10px] text-subtle">Rejected → residuals</span>
                    ) : null}
                  </div>
                  <div className="mb-1 text-[12px] font-medium text-ink">SGR Extraction + Cheap Model Extraction</div>
                  <p className="mb-2 text-[11px] italic leading-snug text-subtle">
                    Semantic overlap 0.91 — both describe the same pattern of using a cheap model for extraction. Recommend merging as
                    evidence spans of a single concept.
                  </p>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => approveProposal(1)} className="rounded-md bg-ink px-3.5 py-1 text-[11px] font-medium text-bg">
                      Approve merge
                    </button>
                    <button
                      type="button"
                      onClick={() => rejectProposal(1)}
                      className="rounded-md border border-border2 px-3.5 py-1 text-[11px] text-muted hover:bg-bg"
                    >
                      Reject
                    </button>
                  </div>
                </div>
                <div
                  className={clsx(
                    "mb-2 rounded-lg bg-bg2 p-3",
                    p2 !== "pending" && "pointer-events-none opacity-40",
                  )}
                >
                  <div className="mb-1 flex flex-wrap items-center justify-between gap-1">
                    <span className="rounded border border-border bg-bg px-2 py-0.5 text-[10px] font-medium text-subtle">noise</span>
                    <span className="text-[10px] text-subtle">Proposal #2 · confidence 0.72</span>
                    {p2 === "approved" ? (
                      <span className="rounded bg-[#eaf3de] px-2 py-0.5 text-[10px] font-medium text-[#3b6d11]">✓ Applied</span>
                    ) : null}
                    {p2 === "rejected" ? (
                      <span className="rounded bg-bg2 px-2 py-0.5 text-[10px] text-subtle">Rejected → residuals</span>
                    ) : null}
                  </div>
                  <div className="mb-1 text-[12px] font-medium text-ink">&quot;system&quot; (entity)</div>
                  <p className="mb-2 text-[11px] italic leading-snug text-subtle">
                    Too generic — no distinguishing attributes, single mention only. Recommend archiving to residuals. Does not meet the
                    evidence threshold.
                  </p>
                  <div className="flex gap-1.5">
                    <button type="button" onClick={() => approveProposal(2)} className="rounded-md bg-ink px-3.5 py-1 text-[11px] font-medium text-bg">
                      Approve archive
                    </button>
                    <button
                      type="button"
                      onClick={() => rejectProposal(2)}
                      className="rounded-md border border-border2 px-3.5 py-1 text-[11px] text-muted hover:bg-bg"
                    >
                      Reject
                    </button>
                  </div>
                </div>
                <div className="relative mt-2 rounded-lg bg-ink px-3 py-2 text-[11px] leading-snug text-white before:absolute before:-top-1.5 before:left-4 before:size-0 before:border-b-[6px] before:border-l-[5px] before:border-r-[5px] before:border-b-ink before:border-l-transparent before:border-r-transparent before:content-['']">
                  The <strong className="text-[#86efac]">Gardener</strong> uses a capable language model for Phase 1 review of
                  proposals — never for extraction. Only Phase 1 applies changes. You&apos;re in control.
                </div>
              </div>
            )}
            {wikiTab === "how" && (
              <div className="p-4">
                <div className="mb-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ["📄", "Ingest", "Text → cheap model extracts concept hypotheses"],
                    ["🧠", "Route", "Router: create / attach / refine / reject"],
                    ["🌿", "Gardener", "Smart model proposes merge/split/archive"],
                    ["🔗", "Query", "Semantic + structural answer with [Wiki:id] citations"],
                  ].map(([ico, t, d]) => (
                    <div key={String(t)} className="rounded-lg bg-bg2 px-3 py-2.5 text-center">
                      <div className="mb-1 text-[18px]">{ico}</div>
                      <div className="mb-0.5 text-[11px] font-medium">{t}</div>
                      <div className="text-[10px] leading-snug text-subtle">{d}</div>
                    </div>
                  ))}
                </div>
                <p className="rounded-lg bg-bg2 px-3.5 py-3 text-[12px] leading-relaxed text-muted">
                  Wiki is more expensive than RAG but gives you <strong className="font-medium text-ink">understanding</strong>, not just
                  retrieval. Concepts have relations, confidence, and can be revised. Use Wiki when you need the system to &quot;know&quot;
                  something structurally — not just find a chunk that mentions it.
                </p>
              </div>
            )}
          </div>

          {/* Agent workspace */}
          <div
            id="workspace-agent"
            className={clsx("mb-5 overflow-hidden rounded-[12px] border border-border bg-bg", openDemo === "agent" ? "block" : "hidden")}
          >
            <div className="flex border-b border-border px-4">
              {(
                [
                  ["query", "Unified query"],
                  ["layers", "Layers"],
                  ["how", "How Agent works"],
                ] as const
              ).map(([id, label]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setAgentTab(id)}
                  className={clsx(
                    "-mb-px flex h-10 items-center border-b-2 px-3 text-[12px]",
                    agentTab === id ? "border-ink font-medium text-ink" : "border-transparent text-muted hover:text-ink",
                  )}
                >
                  {label}
                </button>
              ))}
              <div className="flex flex-1 justify-end">
                <button type="button" onClick={() => closeDemoWorkspace("agent")} className="px-2 text-subtle hover:text-ink" aria-label="Close">
                  ×
                </button>
              </div>
            </div>
            {agentTab === "query" && (
              <div className="p-4">
                <div className="mb-2 text-[12px] font-medium text-muted">One query — both layers respond in parallel</div>
                <div className="mb-3.5 flex flex-col gap-1.5">
                  {AGENT_SAMPLE_QUESTIONS.map((q, qi) => (
                    <button
                      key={q}
                      type="button"
                      onClick={() => runAgentQuery(qi, q)}
                      className={clsx(
                        "group flex items-center gap-2 rounded-lg border px-3 py-2 text-left text-[12px] text-muted transition-all hover:border-border2 hover:bg-bg",
                        agentHighlight === qi ? "border-border2 bg-bg" : "border-transparent bg-bg2",
                      )}
                    >
                      <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink" />
                      <span className="flex-1">{q}</span>
                      <span className="rounded border border-border2 bg-bg px-2 py-0.5 text-[10px] font-medium">Run →</span>
                    </button>
                  ))}
                </div>
                {agentShown ? (
                  <div>
                    {agentLoading ? (
                      <div className="flex items-center gap-2 py-3 text-[12px] text-subtle">
                        <span className="flex gap-0.5">
                          <span className="h-[5px] w-[5px] animate-welcomeblink rounded-full bg-border2" />
                          <span className="h-[5px] w-[5px] animate-welcomeblink rounded-full bg-border2 [animation-delay:0.2s]" />
                          <span className="h-[5px] w-[5px] animate-welcomeblink rounded-full bg-border2 [animation-delay:0.4s]" />
                        </span>
                        Querying 2 layers in parallel…
                      </div>
                    ) : agentResult ? (
                      <div>
                        <div className="mb-1.5 text-[10px] font-medium uppercase tracking-wide text-subtle">Synthesised answer</div>
                        <div className="mb-2.5 rounded-lg bg-bg2 px-3.5 py-3 text-[12px] leading-relaxed">
                          {renderAnswerSegments(agentResult.segments, "agent")}
                        </div>
                        <div className="mb-1.5 flex justify-between">
                          <span className="text-[10px] font-medium uppercase tracking-wide text-subtle">Cross-layer citations</span>
                          <span className="text-[10px] text-subtle">{agentResult.meta}</span>
                        </div>
                        <div className="space-y-1">
                          {agentResult.citations.map((c) => (
                            <div key={`${c.src}-${c.id}`} className="flex items-start gap-2 rounded-lg border border-border bg-bg px-2.5 py-1.5 text-[11px]">
                              <span className={clsx("shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium", citationBadgeClass(c.src))}>
                                {c.src}
                              </span>
                              <span className="flex-1 text-muted">
                                {c.id} — {c.text}
                              </span>
                              <span className="shrink-0 text-subtle">{c.score}</span>
                            </div>
                          ))}
                        </div>
                        <div className="relative mt-2 rounded-lg bg-ink px-3 py-2 text-[11px] leading-snug text-white before:absolute before:-top-1.5 before:left-4 before:size-0 before:border-b-[6px] before:border-l-[5px] before:border-r-[5px] before:border-b-ink before:border-l-transparent before:border-r-transparent before:content-['']">
                          Notice citations from <strong className="text-[#86efac]">two different layers</strong> — [RAG:...] from the
                          knowledge base and [Ep:...] from conversation history. The Agent synthesised them into one coherent answer.
                          That&apos;s the value of unified memory.
                        </div>
                      </div>
                    ) : null}
                  </div>
                ) : null}
              </div>
            )}
            {agentTab === "layers" && (
              <div className="p-4">
                <p className="mb-3 text-[12px] text-muted">
                  Two instances attached as layers. One query reaches both simultaneously — results merged by{" "}
                  <strong className="font-medium text-ink">weighted strategy</strong>.
                </p>
                <div className="mb-3.5 flex flex-col gap-1.5">
                  <div className="flex items-center gap-2.5 rounded-lg bg-bg2 px-3 py-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-bg text-[10px] font-semibold text-muted">
                      1
                    </span>
                    <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md bg-[#eaf3de]">
                      <span className="h-2 w-2 rounded-full bg-[#3b6d11]" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium text-ink">Coach Bot History</div>
                      <div className="text-[10px] text-subtle">Episodic · role: user_history · weight 0.40</div>
                    </div>
                    <span className="shrink-0 rounded bg-[#eaf3de] px-1.5 py-0.5 text-[10px] font-medium text-[#3b6d11]">5.2K episodes</span>
                  </div>
                  <div className="ml-[21px] h-2.5 w-px shrink-0 bg-border" />
                  <div className="flex items-center gap-2.5 rounded-lg bg-bg2 px-3 py-2">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full border border-border bg-bg text-[10px] font-semibold text-muted">
                      2
                    </span>
                    <span className="flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-md bg-[#e6f1fb]">
                      <span className="h-2 w-2 rounded-full bg-[#185fa5]" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-[12px] font-medium text-ink">FAQ Knowledge Base</div>
                      <div className="text-[10px] text-subtle">RAG · role: knowledge_base · weight 0.35</div>
                    </div>
                    <span className="shrink-0 rounded bg-[#e6f1fb] px-1.5 py-0.5 text-[10px] font-medium text-[#185fa5]">847 chunks</span>
                  </div>
                </div>
                <div className="flex items-start gap-2 rounded-lg bg-bg2 px-3 py-2.5 text-[12px] text-muted">
                  <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="mt-0.5 shrink-0" aria-hidden>
                    <circle cx="6" cy="6" r="5" stroke="currentColor" strokeWidth="1" />
                    <line x1="6" y1="4.5" x2="6" y2="7.5" stroke="currentColor" strokeWidth="1" />
                    <circle cx="6" cy="9" r="0.6" fill="currentColor" />
                  </svg>
                  Both layers are queried in parallel with 30s timeout. A failing layer is gracefully skipped — it never breaks the whole
                  query.
                </div>
              </div>
            )}
            {agentTab === "how" && (
              <div className="p-4">
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {[
                    ["⚡", "Parallel", "All layers queried simultaneously"],
                    ["⚖️", "Rank", "Evidence scored by weight × relevance"],
                    ["📦", "Assemble", "Context built per-layer as XML blocks"],
                    ["✍️", "Synthesise", "Smart model writes cited answer"],
                  ].map(([ico, t, d]) => (
                    <div key={String(t)} className="rounded-lg bg-bg2 px-3 py-2.5 text-center">
                      <div className="mb-1 text-[18px]">{ico}</div>
                      <div className="mb-0.5 text-[11px] font-medium">{t}</div>
                      <div className="text-[10px] leading-snug text-subtle">{d}</div>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* What's next */}
          <div ref={whatsNextRef} className="mb-5 rounded-[12px] border border-border bg-bg px-5 py-4">
            <div className="mb-3.5 text-[13px] font-medium text-ink">Ready to use your own data?</div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              <Link
                href="/instances/new"
                className="group cursor-pointer rounded-lg border border-border bg-bg2 p-3 transition-colors hover:border-border2 hover:bg-bg"
              >
                <div className="mb-1.5 text-[20px]">📄</div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[12px] font-medium text-ink">Create a RAG instance</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-subtle">
                      Upload your docs and start answering questions with citations in minutes.
                    </div>
                  </div>
                  <span className="text-[14px] text-subtle group-hover:text-ink">→</span>
                </div>
              </Link>
              <Link
                href="/instances/new"
                className="group cursor-pointer rounded-lg border border-border bg-bg2 p-3 transition-colors hover:border-border2 hover:bg-bg"
              >
                <div className="mb-1.5 text-[20px]">🧠</div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[12px] font-medium text-ink">Build a Wiki knowledge base</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-subtle">
                      Extract concept hypotheses from your documentation with full lineage.
                    </div>
                  </div>
                  <span className="text-[14px] text-subtle group-hover:text-ink">→</span>
                </div>
              </Link>
              <Link
                href="/agents/new"
                className="group cursor-pointer rounded-lg border border-border bg-bg2 p-3 transition-colors hover:border-border2 hover:bg-bg"
              >
                <div className="mb-1.5 text-[20px]">🤖</div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[12px] font-medium text-ink">Create your first Agent</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-subtle">
                      Combine memory types into a unified query endpoint with synthesis.
                    </div>
                  </div>
                  <span className="text-[14px] text-subtle group-hover:text-ink">→</span>
                </div>
              </Link>
              <Link
                href="/api-keys"
                className="group cursor-pointer rounded-lg border border-border bg-bg2 p-3 transition-colors hover:border-border2 hover:bg-bg"
              >
                <div className="mb-1.5 text-[20px]">🔑</div>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="text-[12px] font-medium text-ink">Get an API key</div>
                    <div className="mt-0.5 text-[11px] leading-snug text-subtle">
                      Connect your backend. Production-ready in one API call.
                    </div>
                  </div>
                  <span className="text-[14px] text-subtle group-hover:text-ink">→</span>
                </div>
              </Link>
            </div>
          </div>

          <p className="pb-8 text-center text-[12px] text-subtle">
            Hello again, {localPart}. When you create your first instance, this welcome view switches to your full overview.
          </p>
        </div>
      </div>
    </div>
  );
}
