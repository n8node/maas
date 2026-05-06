"use client";

import clsx from "clsx";
import { useCallback, useMemo, useState } from "react";

/** Design tokens from design/Reflective/Create/14-create-reflective.html (:root --rf*) */
export const RF = "#7c2d87";
export const RF_MID = "#9b3aa8";
export const RF_DARK = "#5a1f63";
export const RF_BG = "#f5e8f8";

export const REFLECTIVE_STEP_LABELS = [
  "Basics",
  "Reaction states",
  "Patterns & tensions",
  "Extraction",
  "Review & create",
] as const;

export const REFLECTIVE_STEP_HINTS = [
  "Name & use case",
  "Emotion vocabulary",
  "Cross-episode synthesis",
  "Models & privacy",
  "Confirm and launch",
] as const;

export const REACTION_CARDS: Array<{ id: string; emoji: string; label: string }> = [
  { id: "frustration", emoji: "😤", label: "frustration" },
  { id: "anxiety", emoji: "😰", label: "anxiety" },
  { id: "exhaustion", emoji: "😮‍💨", label: "exhaustion" },
  { id: "clarity", emoji: "🎯", label: "clarity" },
  { id: "inspiration", emoji: "✨", label: "inspiration" },
  { id: "joy", emoji: "😄", label: "joy" },
  { id: "confusion", emoji: "😕", label: "confusion" },
  { id: "neutral", emoji: "😐", label: "neutral" },
  { id: "determination", emoji: "💪", label: "determination" },
  { id: "overwhelmed", emoji: "🌊", label: "overwhelmed" },
  { id: "insight", emoji: "💡", label: "insight" },
  { id: "other", emoji: "❓", label: "other" },
];

const USE_CASES: Array<{ id: string; icon: string; title: string; desc: string }> = [
  {
    id: "ai_coach",
    icon: "🧘",
    title: "AI Coach / Therapist",
    desc: "Track mood trends, recurring anxieties, progress patterns across sessions",
  },
  {
    id: "personal_assistant",
    icon: "💬",
    title: "Personal assistant",
    desc: "Learn user communication preferences, frustration triggers, work styles",
  },
  {
    id: "learning",
    icon: "🎓",
    title: "Learning platform",
    desc: "Detect confusion, overwhelm, breakthrough moments during learning",
  },
  {
    id: "commerce_cx",
    icon: "🛍️",
    title: "Commerce / CX",
    desc: "Satisfaction signals, frustration with product, purchase decision patterns",
  },
  {
    id: "healthcare",
    icon: "🏥",
    title: "Healthcare",
    desc: "Emotional states during health journeys, adherence patterns, anxiety flags",
  },
  {
    id: "research_ux",
    icon: "🔬",
    title: "Research / UX",
    desc: "Aggregate sentiment and behaviour patterns across user cohorts",
  },
];

const EXTRACT_MODELS = [
  { value: "google/gemini-2.5-flash", label: "google/gemini-2.5-flash — recommended" },
  { value: "anthropic/claude-haiku-4.5", label: "anthropic/claude-haiku-4.5 — alternative" },
] as const;

const SYNTH_MODELS = [
  { value: "anthropic/claude-sonnet-4", label: "anthropic/claude-sonnet-4 — recommended" },
  { value: "openai/gpt-4.1", label: "openai/gpt-4.1 — alternative" },
] as const;

const EMBED_MODELS = [
  { value: "openai/text-embedding-3-large", label: "openai/text-embedding-3-large (3072-dim) — recommended" },
  { value: "openai/text-embedding-3-small", label: "openai/text-embedding-3-small — faster" },
] as const;

const STALE_OPTIONS = [
  { value: "30", label: "30 days without new evidence" },
  { value: "60", label: "60 days without new evidence" },
  { value: "90", label: "90 days without new evidence" },
  { value: "never", label: "Never (manual only)" },
] as const;

const RETENTION_PURGE_OPTIONS = [
  { value: "never", label: "Never (manual deletion only)" },
  { value: "180", label: "6 months" },
  { value: "365", label: "1 year" },
  { value: "730", label: "2 years" },
] as const;

const FS_T = "mb-3 border-b border-border pb-2 text-[11px] font-medium uppercase tracking-[0.06em] text-muted";

function RToggle({ on, onToggle, id }: { on: boolean; onToggle: () => void; id: string }) {
  return (
    <button
      id={id}
      type="button"
      role="switch"
      aria-checked={on}
      onClick={onToggle}
      className={clsx(
        "relative mt-0.5 h-[18px] w-8 shrink-0 rounded-full transition-colors",
        on ? "bg-[#7c2d87]" : "bg-border2",
      )}
    >
      <span
        className={clsx(
          "absolute top-[3px] h-3 w-3 rounded-full bg-bg shadow-sm transition-[left]",
          on ? "left-[17px]" : "left-[3px]",
        )}
      />
    </button>
  );
}

const defaultUseCases = (): Record<string, boolean> => {
  const o: Record<string, boolean> = {};
  for (const u of USE_CASES) o[u.id] = false;
  o.ai_coach = true;
  return o;
};

const defaultReactions = () =>
  new Set([
    "frustration",
    "anxiety",
    "exhaustion",
    "clarity",
    "inspiration",
    "joy",
    "confusion",
    "determination",
    "overwhelmed",
  ]);

export function useReflectiveMemoryForm() {
  const [description, setDescription] = useState(
    "Emotional states and behavioural patterns extracted from AI coaching sessions. Used to personalise responses and detect recurring tensions.",
  );
  const [useCases, setUseCases] = useState<Record<string, boolean>>(defaultUseCases);
  const [reactions, setReactions] = useState<Set<string>>(defaultReactions);
  const [minEpisodes, setMinEpisodes] = useState(3);
  const [tensionEnabled, setTensionEnabled] = useState(true);
  const [confidenceCap, setConfidenceCap] = useState(true);
  const [decayStale, setDecayStale] = useState(true);
  const [staleDays, setStaleDays] = useState<string>("60");
  const [extractModel, setExtractModel] = useState<string>(EXTRACT_MODELS[0].value);
  const [synthModel, setSynthModel] = useState<string>(SYNTH_MODELS[0].value);
  const [embedModel, setEmbedModel] = useState<string>(EMBED_MODELS[0].value);
  const [isolateData, setIsolateData] = useState(true);
  const [consentRequired, setConsentRequired] = useState(true);
  const [gdprDelete, setGdprDelete] = useState(true);
  const [retentionPolicyOn, setRetentionPolicyOn] = useState(false);
  const [retentionAfter, setRetentionAfter] = useState<string>(RETENTION_PURGE_OPTIONS[0].value);

  const toggleUseCase = (id: string) => {
    setUseCases((p) => ({ ...p, [id]: !p[id] }));
  };

  const toggleReaction = (id: string) => {
    setReactions((prev) => {
      const n = new Set(prev);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });
  };

  const toConfig = useCallback(
    () => ({
      reflective_wizard_version: 1,
      description: description.trim(),
      use_cases: Object.entries(useCases)
        .filter(([, v]) => v)
        .map(([k]) => k),
      reaction_states: Array.from(reactions).sort(),
      patterns: {
        min_cross_episode: minEpisodes,
        tension_detection: tensionEnabled,
        confidence_cap_by_evidence: confidenceCap,
        decay_stale_patterns: decayStale,
        staleness: staleDays,
      },
      models: {
        extraction: extractModel,
        synthesis: synthModel,
        embedding: embedModel,
      },
      privacy: {
        isolate_reflective_tier: isolateData,
        consent_required_on_ingest: consentRequired,
        gdpr_scope_delete_enabled: gdprDelete,
        auto_purge_enabled: retentionPolicyOn,
        auto_purge_after_days: retentionPolicyOn && retentionAfter !== "never" ? Number(retentionAfter) : null,
      },
    }),
    [
      confidenceCap,
      consentRequired,
      decayStale,
      description,
      embedModel,
      extractModel,
      gdprDelete,
      isolateData,
      minEpisodes,
      reactions,
      retentionAfter,
      retentionPolicyOn,
      staleDays,
      synthModel,
      tensionEnabled,
      useCases,
    ],
  );

  return {
    description,
    setDescription,
    useCases,
    toggleUseCase,
    reactions,
    toggleReaction,
    minEpisodes,
    setMinEpisodes,
    tensionEnabled,
    setTensionEnabled,
    confidenceCap,
    setConfidenceCap,
    decayStale,
    setDecayStale,
    staleDays,
    setStaleDays,
    extractModel,
    setExtractModel,
    synthModel,
    setSynthModel,
    embedModel,
    setEmbedModel,
    isolateData,
    setIsolateData,
    consentRequired,
    setConsentRequired,
    gdprDelete,
    setGdprDelete,
    retentionPolicyOn,
    setRetentionPolicyOn,
    retentionAfter,
    setRetentionAfter,
    toConfig,
  };
}

export type ReflectiveForm = ReturnType<typeof useReflectiveMemoryForm>;

export function ReflectiveMemoryWizardStep({
  step,
  form,
  name,
  setName,
}: {
  step: number;
  form: ReflectiveForm;
  name: string;
  setName: (s: string) => void;
}) {
  const staleLabel = useMemo(() => STALE_OPTIONS.find((o) => o.value === form.staleDays)?.label ?? "—", [form.staleDays]);
  const extractShort = extractModelShort(form.extractModel);
  const synthShort = synthModelShort(form.synthModel);

  if (step === 1) {
    return (
      <>
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.07em]" style={{ color: RF_MID }}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0" aria-hidden>
            <path
              d="M6 2C4.5 2 3 3.2 3 4.8c0 2.2 3 5.2 3 5.2s3-3 3-5.2C9 3.2 7.5 2 6 2z"
              stroke="currentColor"
              strokeWidth="1"
              fill="none"
            />
            <circle cx="6" cy="5" r="1.2" fill="currentColor" />
          </svg>
          Step 1 · Reflective memory
        </div>
        <h1 className="text-[18px] font-medium tracking-tight text-ink">Emotional &amp; behavioural memory</h1>
        <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-subtle">
          Reflective memory extracts emotional states, motivations, and behavioural patterns from conversation history. It
          tells your agent <em>how</em> the user feels and <em>why</em> they behave the way they do — not just what they
          said.
        </p>

        <div className="mt-[18px] flex gap-3 rounded-xl border border-[#e0a090] bg-[#fdf5f2] px-4 py-3.5">
          <svg width="18" height="18" viewBox="0 0 18 18" fill="none" className="mt-0.5 shrink-0 text-[#c04d25]" aria-hidden>
            <path d="M9 1.5L16 5v5c0 4-3.5 7-7 7.5C5.5 17 2 14 2 10V5L9 1.5z" stroke="currentColor" strokeWidth="1.2" fill="none" />
            <line x1="9" y1="7" x2="9" y2="11" stroke="currentColor" strokeWidth="1.1" />
            <circle cx="9" cy="13" r="0.8" fill="currentColor" />
          </svg>
          <div>
            <div className="text-[13px] font-semibold text-[#5a1f0a]">Sensitive data — read before deploying</div>
            <p className="mt-1 text-[12px] leading-relaxed text-[#7a3010]">
              Reflective memory stores emotional states, psychological patterns, and inferred motivations. This is among the
              most personal data your system can hold. Ensure your privacy policy discloses this, obtain appropriate consent,
              and enforce strict access controls.
            </p>
          </div>
        </div>

        <section className="mt-[22px]">
          <h2 className={FS_T}>Identity</h2>
          <div className="space-y-3.5">
            <div>
              <label className="mb-1.5 block text-[12px] text-muted" htmlFor="rf-name">
                Instance name
              </label>
              <input
                id="rf-name"
                className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-2.5 text-[13px] text-ink outline-none focus:border-[#9b3aa8]"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Coach Bot Psychology, User Patterns, Session Reactions"
                maxLength={128}
              />
            </div>
            <div>
              <label className="mb-1.5 flex items-center gap-1.5 text-[12px] text-muted" htmlFor="rf-desc">
                Description{" "}
                <span className="text-[11px] font-normal text-subtle">— optional</span>
              </label>
              <textarea
                id="rf-desc"
                className="min-h-[56px] w-full resize-y rounded-lg border border-border2 bg-bg px-2.5 py-2 text-[12px] leading-relaxed text-ink outline-none focus:border-[#9b3aa8]"
                value={form.description}
                onChange={(e) => form.setDescription(e.target.value)}
              />
            </div>
          </div>
        </section>

        <section className="mt-[22px]">
          <h2 className={FS_T}>Use case</h2>
          <div className="grid grid-cols-2 gap-1.5">
            {USE_CASES.map((u) => {
              const on = form.useCases[u.id];
              return (
                <button
                  key={u.id}
                  type="button"
                  onClick={() => form.toggleUseCase(u.id)}
                  className={clsx(
                    "flex cursor-pointer items-start gap-2 rounded-lg border bg-bg px-2.5 py-2.5 text-left transition-colors",
                    on ? "border-[1.5px] border-[#7c2d87] bg-[#f5e8f8]" : "border border-border hover:border-border2",
                  )}
                >
                  <span
                    className={clsx(
                      "mt-0.5 flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded border-[1.5px] transition-colors",
                      on ? "border-[#7c2d87] bg-[#7c2d87]" : "border-border2 bg-bg",
                    )}
                  >
                    {on ? (
                      <svg width="8" height="8" viewBox="0 0 8 8" fill="none" aria-hidden>
                        <polyline points=".5,4 2.5,6 7.5,1.5" stroke="white" strokeWidth="1.2" strokeLinecap="round" />
                      </svg>
                    ) : null}
                  </span>
                  <span>
                    <span className="text-[12px] font-medium text-ink">
                      {u.icon} {u.title}
                    </span>
                    <span className="mt-0.5 block text-[10px] leading-snug text-subtle">{u.desc}</span>
                  </span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="mt-[22px]">
          <h2 className={FS_T}>What reflective memory captures</h2>
          <div className="mt-0.5 grid grid-cols-3 gap-2">
            {[
              { t: "😤 Reactions", d: "Per-episode emotional states with intensity, valence, and epistemic status (explicit vs inferred)" },
              { t: "🔁 Patterns", d: "Recurring behaviours confirmed across ≥3 independent episodes with cross-episode evidence" },
              { t: "⚡ Tensions", d: "Contradictory drives that create recurring internal conflicts (autonomy vs control, etc.)" },
            ].map((x) => (
              <div key={x.t} className="rounded-lg border border-border bg-bg px-3 py-2.5">
                <div className="mb-1 text-[11px] font-semibold" style={{ color: RF }}>
                  {x.t}
                </div>
                <div className="text-[11px] leading-snug text-subtle">{x.d}</div>
              </div>
            ))}
          </div>
        </section>
      </>
    );
  }

  if (step === 2) {
    return (
      <>
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.07em]" style={{ color: RF_MID }}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="shrink-0" aria-hidden>
            <circle cx="6" cy="6" r="5" stroke="currentColor" strokeWidth="1" />
            <path d="M4 7.5c.5.8 1.1 1.2 2 1.2s1.5-.4 2-1.2" stroke="currentColor" strokeWidth="1" strokeLinecap="round" fill="none" />
            <circle cx="4" cy="4.8" r="0.7" fill="currentColor" />
            <circle cx="8" cy="4.8" r="0.7" fill="currentColor" />
          </svg>
          Step 2 · Reaction states
        </div>
        <h1 className="text-[18px] font-medium tracking-tight text-ink">Define the emotional vocabulary</h1>
        <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-subtle">
          Reaction states form the closed vocabulary the extraction model uses. A smaller, focused set is more precise than a
          large one — the model maps every emotional signal to one of these states.
        </p>

        <section className="mt-6">
          <h2 className={FS_T}>
            Select reaction states{" "}
            <span className="ml-1.5 rounded-lg bg-bg2 px-1.5 py-0.5 text-[10px] font-medium uppercase tracking-normal text-subtle">
              {form.reactions.size} selected
            </span>
          </h2>
          <div className="grid grid-cols-4 gap-1.5">
            {REACTION_CARDS.map((r) => {
              const on = form.reactions.has(r.id);
              return (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => form.toggleReaction(r.id)}
                  className={clsx(
                    "relative rounded-lg border-[1.5px] px-2.5 py-2 text-center transition-colors",
                    on ? "border-[#7c2d87] bg-[#f5e8f8]" : "border-border bg-bg hover:border-border2",
                  )}
                >
                  <span
                    className={clsx(
                      "absolute right-[5px] top-[5px] flex h-[13px] w-[13px] items-center justify-center rounded-full bg-[#7c2d87]",
                      on ? "flex" : "hidden",
                    )}
                  >
                    <svg width="7" height="7" viewBox="0 0 7 7" fill="none" aria-hidden>
                      <polyline points=".5,3.5 2.5,5.5 6.5,1.5" stroke="white" strokeWidth="1.1" strokeLinecap="round" />
                    </svg>
                  </span>
                  <div className="mb-1 text-lg leading-none">{r.emoji}</div>
                  <div className={clsx("text-[11px] font-medium", on ? "text-[#7c2d87]" : "text-muted")}>{r.label}</div>
                </button>
              );
            })}
          </div>
          <div className="mt-2.5 flex gap-2 rounded-lg border border-[#c8d8f0] bg-[#f0f4fb] px-3 py-2.5 text-[12px] leading-relaxed text-[#1d3a6b]">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="mt-0.5 shrink-0 text-[#185fa5]" aria-hidden>
              <circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1" />
              <line x1="7" y1="6" x2="7" y2="10" stroke="currentColor" strokeWidth="1.1" />
              <circle cx="7" cy="4.5" r="0.7" fill="currentColor" />
            </svg>
            <span>
              These 12 states form a <strong>controlled vocabulary</strong> in the DB schema (<code className="rounded bg-bg2 px-1 font-mono text-[10px]">CHECK</code>{" "}
              constraint). The extraction model maps all emotional signals to one of them.{" "}
              <code className="rounded bg-bg2 px-1 font-mono text-[10px]">other</code> is the catch-all fallback — include it if
              your domain is unpredictable.
            </span>
          </div>
        </section>

        <section className="mt-6">
          <h2 className={FS_T}>Epistemic status — explicit vs inferred</h2>
          <div className="mt-2 grid grid-cols-2 gap-2.5">
            <div className="rounded-lg border-[1px] border-[#7c2d87] bg-[#f5e8f8] px-3.5 py-3">
              <span className="inline-block rounded-[10px] bg-[#eeedfe] px-2 py-0.5 text-[10px] font-semibold text-[#534ab7]">
                explicit
              </span>
              <p className="mt-1.5 text-[11px] leading-snug text-subtle">
                User directly stated the emotion — observable, not interpreted. Model must not infer from tone.
              </p>
              <p className="mt-2 border-l-2 border-border2 pl-2 text-[11px] italic leading-snug text-muted">
                &quot;I feel really anxious about this deadline&quot;
                <br />
                &quot;I&apos;m frustrated with the process&quot;
              </p>
            </div>
            <div className="rounded-lg border border-border bg-bg px-3.5 py-3">
              <span className="inline-block rounded-[10px] bg-[#faeeda] px-2 py-0.5 text-[10px] font-semibold text-[#854f0b]">
                inferred
              </span>
              <p className="mt-1.5 text-[11px] leading-snug text-subtle">
                Emotion is implied by context, language, or behaviour — model&apos;s interpretation, not user&apos;s words.
              </p>
              <p className="mt-2 border-l-2 border-border2 pl-2 text-[11px] italic leading-snug text-muted">
                &quot;The deadline keeps moving&quot; → anxiety inferred
                <br />
                &quot;I guess that works&quot; → low enthusiasm inferred
              </p>
            </div>
          </div>
          <div className="mt-2.5 flex gap-2 rounded-lg border border-[#f0c4b0] bg-[#fdf5f2] px-3 py-2.5 text-[12px] leading-relaxed text-[#5a1f0a]">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="mt-0.5 shrink-0 text-[#c04d25]" aria-hidden>
              <path d="M7 1.5L13 12.5H1L7 1.5Z" stroke="currentColor" strokeWidth="1.1" />
              <line x1="7" y1="5" x2="7" y2="9" stroke="currentColor" strokeWidth="1" />
              <circle cx="7" cy="11" r="0.75" fill="currentColor" />
            </svg>
            <span>
              The extraction model <strong>must always record</strong> which status applies. Conflating observed data with
              interpretation is a critical error — it destroys the epistemic integrity of the memory.
            </span>
          </div>
        </section>

        <section className="mt-6">
          <h2 className={FS_T}>Intensity &amp; valence</h2>
          <div className="mt-0.5 grid grid-cols-2 gap-2.5">
            <div className="rounded-lg bg-bg2 px-3 py-2.5">
              <div className="mb-1 text-[11px] font-semibold text-muted">
                Intensity <code className="font-mono text-[10px] font-normal text-subtle">float 0.0–1.0</code>
              </div>
              <p className="text-[11px] leading-snug text-subtle">
                How strongly the emotion is expressed. Mild frustration → 0.3. Severe anxiety → 0.9.
              </p>
              <div
                className="mt-1.5 h-1 rounded-sm"
                style={{ background: "linear-gradient(to right, #f5e8f8, #7c2d87)" }}
              />
              <div className="mt-1 flex justify-between text-[9px] text-subtle">
                <span>mild 0.1</span>
                <span>strong 1.0</span>
              </div>
            </div>
            <div className="rounded-lg bg-bg2 px-3 py-2.5">
              <div className="mb-1 text-[11px] font-semibold text-muted">
                Valence <code className="font-mono text-[10px] font-normal text-subtle">positive / negative / neutral</code>
              </div>
              <p className="text-[11px] leading-snug text-subtle">
                Emotional charge. Frustration → negative. Inspiration → positive. Clarity can be neutral or positive.
              </p>
              <div className="mt-1.5 flex gap-1.5">
                <span className="rounded bg-[#eaf3de] px-2 py-0.5 text-[10px] font-medium text-[#3b6d11]">positive</span>
                <span className="rounded bg-[#fcebeb] px-2 py-0.5 text-[10px] font-medium text-[#a32d2d]">negative</span>
                <span className="rounded border border-border bg-bg px-2 py-0.5 text-[10px] font-medium text-subtle">
                  neutral
                </span>
              </div>
            </div>
          </div>
        </section>
      </>
    );
  }

  if (step === 3) {
    return (
      <>
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.07em]" style={{ color: RF_MID }}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
            <path d="M2 9c1-3 2-3 3 0s2 3 3 0 2-3 2 0" stroke="currentColor" strokeWidth="1" fill="none" strokeLinecap="round" />
          </svg>
          Step 3 · Patterns &amp; tensions
        </div>
        <h1 className="text-[18px] font-medium tracking-tight text-ink">Cross-episode synthesis rules</h1>
        <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-subtle">
          Patterns and tensions are the highest-level reflective objects — they emerge only when the same signal appears
          across multiple independent episodes. This prevents the system from over-interpreting single data points.
        </p>

        <section className="mt-6">
          <h2 className={FS_T}>Pattern detection threshold</h2>
          <label className="mb-1.5 block text-[12px] text-muted">
            Minimum episodes before a pattern is created{" "}
            <span className="font-normal text-subtle">— hard rule enforced by the router</span>
          </label>
          <div className="flex items-center gap-3">
            <input
              type="range"
              min={2}
              max={8}
              step={1}
              value={form.minEpisodes}
              onChange={(e) => form.setMinEpisodes(Number(e.target.value))}
              className="h-2 flex-1 cursor-pointer accent-[#7c2d87]"
            />
            <span className="min-w-[72px] text-right text-[13px] font-medium" style={{ color: RF }}>
              {form.minEpisodes} episodes
            </span>
          </div>
          <div className="mt-1 flex justify-between text-[10px] text-subtle">
            <span>2 (permissive)</span>
            <span>3 (recommended)</span>
            <span>5</span>
            <span>8 (strict)</span>
          </div>

          <div className="mt-2.5 rounded-xl border border-border bg-bg px-3.5 py-3">
            <div className="mb-2.5 text-[11px] font-medium text-muted">Pattern creation pipeline</div>
            <div className="flex max-w-full items-start gap-0 overflow-x-auto pb-1">
              {[
                { n: "1", l: "Episode reaction", d: "Single emotional event recorded" },
                { n: "2", l: "Router checks", d: "Same signal in previous episodes?" },
                { n: "3", l: "Evidence count", d: `≥${form.minEpisodes} cross-episode matches?` },
                { n: "4", l: "Smart synthesis", d: "Claude Sonnet drafts pattern description" },
                { n: "5", l: "Pattern created", d: "behavioral_pattern concept hypothesis" },
              ].map((s, i) => (
                <div key={s.n} className="flex shrink-0 items-start">
                  <div className="flex w-[92px] flex-col items-center gap-1 px-1">
                    <div
                      className="flex h-7 w-7 items-center justify-center rounded-full text-[12px] font-semibold text-white"
                      style={{ backgroundColor: RF }}
                    >
                      {s.n}
                    </div>
                    <div className="text-center text-[10px] font-medium leading-snug text-muted">{s.l}</div>
                    <div className="text-center text-[9px] leading-snug text-subtle">{s.d}</div>
                  </div>
                  {i < 4 ? (
                    <span className="mt-1 shrink-0 px-0.5 text-lg text-border2" aria-hidden>
                      →
                    </span>
                  ) : null}
                </div>
              ))}
            </div>
          </div>
          <div className="mt-2 flex gap-2 rounded-lg border border-[#f0c4b0] bg-[#fdf5f2] px-3 py-2.5 text-[12px] leading-relaxed text-[#5a1f0a]">
            <svg width="14" height="14" viewBox="0 0 14 14" fill="none" className="mt-0.5 shrink-0" aria-hidden>
              <path d="M7 1.5L13 12.5H1L7 1.5Z" stroke="#c04d25" strokeWidth="1.1" />
            </svg>
            <span>
              Setting this to 2 or fewer risks creating patterns from noise. The recommended value of{" "}
              <strong>3 independent episodes</strong> is based on cross-validation of the pattern hypothesis.
            </span>
          </div>
        </section>

        <section className="mt-6">
          <h2 className={FS_T}>Example patterns</h2>
          <div className="mb-2 rounded-xl border border-border bg-bg px-3.5 py-3">
            <div className="mb-2 flex items-start justify-between gap-2">
              <div>
                <div className="text-[13px] font-medium text-ink">Stress peaks before deadlines</div>
                <div className="text-[11px] text-subtle">7 episodes · first seen 3 months ago</div>
              </div>
              <span className="shrink-0 rounded bg-[#f5e8f8] px-1.5 py-0.5 text-[10px] font-medium" style={{ color: RF }}>
                behavioral_pattern
              </span>
            </div>
            <p className="text-[12px] leading-snug text-muted">
              User shows frustration (0.8) and overwhelmed (0.7) reactions in the 3 days before reported deadlines. Detected
              across 7 independent episodes spanning Q3–Q4.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-subtle">Confidence</span>
              <div className="h-1 min-w-[100px] flex-1 rounded-full bg-bg2">
                <div className="h-full rounded-full bg-[#7c2d87]" style={{ width: "87%" }} />
              </div>
              <span className="font-medium tabular-nums text-ink">0.87</span>
              <span className="rounded bg-[#f5e8f8] px-1.5 py-0.5 text-[10px] font-medium" style={{ color: RF }}>
                explicit × 4 · inferred × 3
              </span>
            </div>
          </div>
          <div className="rounded-xl border border-[#f0c4b0] bg-bg px-3.5 py-3">
            <div className="mb-2 flex items-start justify-between gap-2">
              <div>
                <div className="text-[13px] font-medium text-ink">Autonomy vs accountability</div>
                <div className="text-[11px] text-subtle">5 episodes · unresolved</div>
              </div>
              <span className="shrink-0 rounded bg-[#fcebeb] px-1.5 py-0.5 text-[10px] font-medium text-[#a32d2d]">
                tension
              </span>
            </div>
            <p className="text-[12px] leading-snug text-muted">
              User expresses desire for independence but shows anxiety when not reporting progress. Contradictory drives appear
              across 5 episodes — no resolution pattern detected yet.
            </p>
            <div className="mt-2 flex flex-wrap items-center gap-2 text-[11px]">
              <span className="text-subtle">Confidence</span>
              <div className="h-1 min-w-[100px] flex-1 rounded-full bg-bg2">
                <div className="h-full rounded-full bg-[#7c2d87]" style={{ width: "74%" }} />
              </div>
              <span className="font-medium tabular-nums text-ink">0.74</span>
              <span className="rounded bg-[#f5e8f8] px-1.5 py-0.5 text-[10px] font-medium" style={{ color: RF }}>
                inferred × 5
              </span>
            </div>
          </div>
        </section>

        <section className="mt-6">
          <h2 className={FS_T}>Tension detection</h2>
          <div className="flex items-start justify-between border-b border-border py-2.5">
            <div className="pr-4">
              <div className="text-[13px] font-medium text-ink">Enable tension detection</div>
              <p className="mt-0.5 text-[11px] leading-snug text-subtle">
                When the same user consistently shows contradictory reactions to similar triggers across ≥3 episodes, the
                router creates a <code className="font-mono text-[10px]">tension</code> concept hypothesis instead of a{" "}
                <code className="font-mono text-[10px]">behavioral_pattern</code>.
              </p>
            </div>
            <RToggle id="rf-ten" on={form.tensionEnabled} onToggle={() => form.setTensionEnabled((x) => !x)} />
          </div>

          <div className="mt-2.5 overflow-hidden rounded-xl border border-border bg-bg">
            <div className="flex items-center gap-2.5 border-b border-border px-3.5 py-2.5">
              <span className="rounded-lg px-2 py-0.5 text-[10px] font-medium" style={{ background: RF_BG, color: RF }}>
                tension
              </span>
              <span className="text-[12px] font-medium text-ink">Growth vs. stability</span>
              <span className="ml-auto rounded bg-[#faeeda] px-2 py-0.5 text-[10px] font-medium text-[#854f0b]">monitoring</span>
            </div>
            <div className="border-b border-border px-3.5 py-2.5 text-[11px] leading-relaxed text-muted">
              Inspiration when discussing new projects (0.8 positive) directly conflicts with overwhelmed reactions (0.7
              negative) when scope expands. Pattern confirmed across 4 episodes.
            </div>
            <div className="flex gap-2 px-3.5 py-2 text-[11px] text-subtle">
              <svg width="12" height="12" viewBox="0 0 12 12" fill="none" className="mt-0.5 shrink-0 text-subtle" aria-hidden>
                <circle cx="6" cy="6" r="5" stroke="currentColor" strokeWidth="0.9" />
              </svg>
              Episodes: ep_312 (inspiration), ep_298 (overwhelmed), ep_277 (inspiration), ep_261 (overwhelmed) — alternating signal
              is the tension marker
            </div>
          </div>
        </section>

        <section className="mt-6">
          <h2 className={FS_T}>Pattern confidence rules</h2>
          <div className="flex items-start justify-between border-b border-border py-2.5">
            <div className="pr-4">
              <div className="text-[13px] font-medium text-ink">Confidence capping by evidence</div>
              <p className="mt-0.5 text-[11px] leading-snug text-subtle">
                Pattern confidence cannot exceed the average confidence of its constituent evidence spans. A pattern inferred
                from weak signals stays weak.
              </p>
            </div>
            <RToggle id="rf-cap" on={form.confidenceCap} onToggle={() => form.setConfidenceCap((x) => !x)} />
          </div>
          <div className="flex items-start justify-between py-2.5">
            <div className="pr-4">
              <div className="text-[13px] font-medium text-ink">Decay stale patterns</div>
              <p className="mt-0.5 text-[11px] leading-snug text-subtle">
                Patterns with no reinforcing evidence for the configured period move to <code className="font-mono text-[10px]">stale</code>{" "}
                state. They may no longer reflect current behaviour.
              </p>
            </div>
            <RToggle id="rf-decay" on={form.decayStale} onToggle={() => form.setDecayStale((x) => !x)} />
          </div>
          <div className="mt-2">
            <label className="mb-1.5 block text-[12px] text-muted" htmlFor="rf-stale">
              Pattern staleness threshold
            </label>
            <select
              id="rf-stale"
              value={form.staleDays}
              onChange={(e) => form.setStaleDays(e.target.value)}
              className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-2.5 text-[12px] outline-none focus:border-[#9b3aa8]"
            >
              {STALE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>
        </section>
      </>
    );
  }

  if (step === 4) {
    return (
      <>
        <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.07em]" style={{ color: RF_MID }}>
          <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
            <path d="M2 10L5 3l2 4 2-3 1 2h2" stroke="currentColor" strokeWidth="1" strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </svg>
          Step 4 · Extraction models &amp; privacy
        </div>
        <h1 className="text-[18px] font-medium tracking-tight text-ink">Two-model pipeline and data controls</h1>
        <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-subtle">
          Reflective memory uses a two-stage pipeline: a cheap model extracts raw reactions per episode, then a smart model
          synthesises patterns and tensions across episodes. Each stage has different latency and cost.
        </p>

        <section className="mt-6">
          <h2 className={FS_T}>Extraction pipeline</h2>
          <div className="overflow-hidden rounded-xl border border-border bg-bg">
            {[
              {
                title: "Per-episode reaction extraction",
                desc: "After each conversation episode, the cheap model reads the transcript and extracts reaction states, intensity, valence, and epistemic status.",
                badge: "Gemini 2.5 Flash · cheap · low reasoning",
                badgeClass: "bg-[#eaf3de] text-[#3b6d11]",
              },
              {
                title: "Cross-episode pattern synthesis",
                desc: "After the router confirms ≥N episodes have matching signals, the smart model synthesises the behavioural pattern description, names the tension, and writes the rationale.",
                badge: "Claude Sonnet 4 · smart model required",
                badgeClass: "bg-[#eeedfe] text-[#534ab7]",
              },
              {
                title: "Gardener maintenance",
                desc: "Periodic review of stale patterns, tension resolution proposals, and confidence recalculation when source episodes are deleted.",
                badge: "Claude Sonnet 4 · Gardener Phase 1 only",
                badgeClass: "bg-[#eeedfe] text-[#534ab7]",
              },
            ].map((row, idx) => (
              <div key={row.title} className={clsx("flex gap-3 px-3.5 py-2.5", idx < 2 && "border-b border-border")}>
                <div
                  className="mt-px flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
                  style={{ backgroundColor: RF }}
                >
                  {idx + 1}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="text-[12px] font-medium text-ink">{row.title}</div>
                  <p className="mt-1 text-[11px] leading-snug text-subtle">{row.desc}</p>
                  <span className={`mt-1 inline-block rounded px-1.5 py-px text-[10px] font-medium ${row.badgeClass}`}>
                    {row.badge}
                  </span>
                </div>
              </div>
            ))}
          </div>
        </section>

        <section className="mt-6">
          <h2 className={FS_T}>Model configuration</h2>
          <div className="space-y-3.5">
            <div>
              <label className="mb-1.5 block text-[12px] text-muted" htmlFor="rf-extract">
                Reaction extraction model{" "}
                <span className="font-normal text-[#854f0b]">— cheap + low reasoning · NEVER use smart model here</span>
              </label>
              <select
                id="rf-extract"
                value={form.extractModel}
                onChange={(e) => form.setExtractModel(e.target.value)}
                className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-2.5 text-[12px] outline-none focus:border-[#9b3aa8]"
              >
                {EXTRACT_MODELS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-[12px] text-muted" htmlFor="rf-synth">
                Pattern synthesis model <span className="font-normal text-[#534ab7]">— smart model required</span>
              </label>
              <select
                id="rf-synth"
                value={form.synthModel}
                onChange={(e) => form.setSynthModel(e.target.value)}
                className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-2.5 text-[12px] outline-none focus:border-[#9b3aa8]"
              >
                {SYNTH_MODELS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="mb-1.5 block text-[12px] text-muted" htmlFor="rf-embed">
                Embedding model <span className="font-normal text-subtle">— semantic reaction search</span>
              </label>
              <select
                id="rf-embed"
                value={form.embedModel}
                onChange={(e) => form.setEmbedModel(e.target.value)}
                className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-2.5 text-[12px] outline-none focus:border-[#9b3aa8]"
              >
                {EMBED_MODELS.map((m) => (
                  <option key={m.value} value={m.value}>
                    {m.label}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </section>

        <section className="mt-6">
          <h2 className={FS_T}>Privacy &amp; access controls</h2>
          <div className="flex items-start justify-between border-b border-border py-2.5">
            <div className="pr-4">
              <div className="text-[13px] font-medium text-ink">Isolate reflective data</div>
              <p className="mt-0.5 text-[11px] leading-snug text-subtle">
                Reflective data is stored in a separate access tier. API keys must explicitly include{" "}
                <code className="font-mono text-[10px]">reflective:read</code> scope to access reactions and patterns.
              </p>
            </div>
            <RToggle id="rf-iso" on={form.isolateData} onToggle={() => form.setIsolateData((x) => !x)} />
          </div>
          <div className="flex items-start justify-between border-b border-border py-2.5">
            <div className="pr-4">
              <div className="text-[13px] font-medium text-ink">User consent flag</div>
              <p className="mt-0.5 text-[11px] leading-snug text-subtle">
                Each ingest call must include <code className="font-mono text-[10px]">&quot;consent&quot;: true</code>.
                Ingests without this flag are rejected.
              </p>
            </div>
            <RToggle id="rf-consent" on={form.consentRequired} onToggle={() => form.setConsentRequired((x) => !x)} />
          </div>
          <div className="flex items-start justify-between border-b border-border py-2.5">
            <div className="pr-4">
              <div className="text-[13px] font-medium text-ink">GDPR per-user deletion</div>
              <p className="mt-0.5 text-[11px] leading-snug text-subtle">
                Enables <code className="font-mono text-[10px]">DELETE /scopes/:user_id</code> for this instance.
              </p>
            </div>
            <RToggle id="rf-gdpr" on={form.gdprDelete} onToggle={() => form.setGdprDelete((x) => !x)} />
          </div>
          <div className="flex items-start justify-between py-2.5">
            <div className="pr-4">
              <div className="text-[13px] font-medium text-ink">Retention policy</div>
              <p className="mt-0.5 text-[11px] leading-snug text-subtle">
                Automatically purge reflective data older than this period.
              </p>
            </div>
            <RToggle id="rf-ret-pol" on={form.retentionPolicyOn} onToggle={() => form.setRetentionPolicyOn((x) => !x)} />
          </div>
          <div className="mt-2">
            <label className="mb-1.5 block text-[12px] text-muted" htmlFor="rf-ret-after">
              Auto-purge reflective data after
            </label>
            <select
              id="rf-ret-after"
              disabled={!form.retentionPolicyOn}
              value={form.retentionAfter}
              onChange={(e) => form.setRetentionAfter(e.target.value)}
              className="h-[34px] w-full rounded-lg border border-border2 bg-bg px-2.5 text-[12px] outline-none focus:border-[#9b3aa8] disabled:opacity-50"
            >
              {RETENTION_PURGE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>
                  {o.label}
                </option>
              ))}
            </select>
          </div>

          <pre className="mt-2.5 overflow-x-auto rounded-lg bg-bg2 p-3 font-mono text-[11px] leading-[1.7] text-muted">
            <span className="text-subtle"># Consent-gated ingest example</span>
            {"\n"}
            <span className="text-[#185fa5]">POST</span> /api/v1/instances/<span style={{ color: RF }}>:id</span>/ingest{"\n"}
            {"{\n"}
            {`  `}
            <span className="text-[#993556]">&quot;content&quot;</span>: <span className="text-[#3b6d11]">&quot;I feel really anxious…&quot;</span>,{"\n"}
            {`  `}
            <span className="text-[#993556]">&quot;user_id&quot;</span>: <span className="text-[#3b6d11]">&quot;user_alice&quot;</span>,{"\n"}
            {`  `}
            <span className="text-[#993556]">&quot;consent&quot;</span>: <span className="text-[#185fa5]">true</span>
            <span className="text-subtle">{" // required when consent flag is on"}</span>
            {"\n"}
            {`  `}
            <span className="text-[#993556]">&quot;session_id&quot;</span>: <span className="text-[#3b6d11]">&quot;session_abc&quot;</span>
            {"\n"}
            {"}"}
          </pre>
        </section>
      </>
    );
  }

  /** Step 5 */
  const statesStr = [...form.reactions].sort().join(", ") || "—";
  const retLabel =
    form.retentionPolicyOn
      ? RETENTION_PURGE_OPTIONS.find((o) => o.value === form.retentionAfter)?.label ?? "—"
      : "Never auto-purge";

  return (
    <>
      <div className="mb-1 flex items-center gap-1.5 text-[11px] font-medium uppercase tracking-[0.07em]" style={{ color: RF_MID }}>
        <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden>
          <polyline points="2,6 5,9 10,3" stroke="currentColor" strokeWidth="1.3" strokeLinecap="round" fill="none" />
        </svg>
        Step 5 · Confirm
      </div>
      <h1 className="text-[18px] font-medium tracking-tight text-ink">Review and create</h1>
      <p className="mt-1.5 max-w-3xl text-[13px] leading-relaxed text-subtle">
        Your Reflective memory instance will be ready immediately. Reactions are extracted per episode; patterns emerge
        after the configured threshold is reached.
      </p>

      <div className="mt-7 overflow-hidden rounded-xl border border-border bg-bg">
        <div className="flex gap-3 border-b border-border px-4 py-3.5">
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-[9px]" style={{ background: RF_BG }} aria-hidden>
            <svg width="18" height="18" viewBox="0 0 18 18" fill="none">
              <path d="M9 3C6.5 3 4.5 5 4.5 7.5c0 3.5 4.5 7.5 4.5 7.5s4.5-4 4.5-7.5C13.5 5 11.5 3 9 3z" stroke={RF} strokeWidth="1.2" fill="none" />
              <circle cx="9" cy="7.5" r="1.8" stroke={RF} strokeWidth="1" />
            </svg>
          </span>
          <div>
            <div className="text-[15px] font-medium leading-tight text-ink">{name.trim() || "Reflective Memory"}</div>
            <div className="mt-0.5 text-[11px] text-subtle">
              <span className="rounded px-2 py-0.5 text-[10px] font-medium" style={{ background: RF_BG, color: RF }}>
                Reflective
              </span>
              <span className="ml-1 text-subtle">· Active immediately after creation</span>
            </div>
          </div>
        </div>
        {(
          [
            ["Reaction states", statesStr],
            ["Epistemic status", "explicit & inferred — always required"],
            ["Pattern threshold", `≥ ${form.minEpisodes} cross-episode episodes`],
            ["Tension detection", form.tensionEnabled ? "Enabled" : "Disabled"],
            ["Pattern staleness", staleLabel],
            ["Extraction model", extractShort],
            ["Pattern synthesis model", synthShort],
            ["Consent flag required", form.consentRequired ? "Yes" : "No"],
            ["GDPR deletion endpoint", form.gdprDelete ? "Enabled" : "Disabled"],
            ["Data retention", retLabel],
          ] as const
        ).map(([k, v]) => (
          <div key={k} className="flex items-start justify-between gap-3 border-b border-border px-4 py-2.5 text-[12px] last:border-0">
            <span className="w-[180px] shrink-0 text-subtle">{k}</span>
            <span className="flex-1 text-right font-medium leading-snug text-ink">{v}</span>
          </div>
        ))}
      </div>

      <div
        className="mt-3 flex flex-col justify-between gap-3 rounded-xl border px-4 py-3 sm:flex-row sm:items-center"
        style={{ borderColor: "#d9a0e8", background: RF_BG }}
      >
        <div className="min-w-0">
          <div className="text-[13px] font-medium" style={{ color: RF_DARK }}>
            Cost estimate
          </div>
          <div className="mt-1 text-[12px] leading-relaxed" style={{ color: RF }}>
            ~$0.003 per episode extracted (cheap model + embedding).
            <br />
            ~$0.02 per pattern synthesised (smart model — runs rarely).
          </div>
        </div>
        <div className="shrink-0 text-right whitespace-nowrap">
          <div className="text-lg font-medium" style={{ color: RF }}>
            ~$0.003
          </div>
          <div className="text-[12px] font-normal" style={{ color: RF }}>
            /episode
          </div>
        </div>
      </div>

      <div className="mt-3 rounded-xl border border-border bg-bg px-4 py-3.5">
        <div className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">Quick API reference</div>
        <pre className="overflow-x-auto font-mono text-[11px] leading-[1.7] text-muted">
          <span className="text-subtle"># Ingest episode (reactions auto-extracted)</span>
          {"\n"}
          <span className="text-[#185fa5]">POST</span> /api/v1/instances/<span style={{ color: RF }}>:id</span>/ingest{"\n"}
          {"{ "}
          <span className="text-[#993556]">&quot;content&quot;</span>: <span className="text-[#3b6d11]">&quot;transcript...&quot;</span>,{" "}
          <span className="text-[#993556]">&quot;user_id&quot;</span>: <span className="text-[#3b6d11]">&quot;u1&quot;</span>,{" "}
          <span className="text-[#993556]">&quot;consent&quot;</span>: <span className="text-[#185fa5]">true</span> {"}"}
          {"\n\n"}
          <span className="text-subtle"># Get reactions / patterns / tensions / GDPR delete</span>
          {"\n"}
          <span className="text-[#185fa5]">GET</span> /api/v1/instances/<span style={{ color: RF }}>:id</span>/reactions?user_id=u1{"\n"}
          <span className="text-[#185fa5]">GET</span> /api/v1/instances/<span style={{ color: RF }}>:id</span>/patterns?user_id=u1{"\n"}
          <span className="text-[#185fa5]">GET</span> /api/v1/instances/<span style={{ color: RF }}>:id</span>/tensions?user_id=u1{"\n"}
          <span className="text-[#185fa5]">DELETE</span> /api/v1/instances/<span style={{ color: RF }}>:id</span>/scopes/u1
        </pre>
      </div>

      <div className="mt-3 rounded-xl border border-border bg-bg px-4 py-3.5">
        <div className="mb-2.5 text-[11px] font-medium uppercase tracking-[0.06em] text-muted">After creation</div>
        {[
          <>
            <strong className="text-ink">Ingest conversation episodes</strong> with <code className="font-mono text-[10px]">user_id</code> and{" "}
            <code className="font-mono text-[10px]">consent: true</code>. Reaction extraction runs async — results in seconds.
          </>,
          <>
            <strong className="text-ink">Reactions appear immediately</strong> via <code className="font-mono text-[10px]">GET /reactions</code>. Each
            has date, intensity, valence, and epistemic status.
          </>,
          <>
            <strong className="text-ink">Patterns emerge automatically</strong> once the threshold is reached. Check{" "}
            <code className="font-mono text-[10px]">GET /patterns</code>.
          </>,
          <>
            <strong className="text-ink">Use patterns in your Agent</strong> as a Reflective layer — unified query context{" "}
            <code className="font-mono text-[10px]">&lt;reflective_context role=&quot;patterns&quot;&gt;</code>.
          </>,
        ].map((txt, i) => (
          <div key={i} className="mb-3 flex gap-2.5 last:mb-0">
            <span
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-semibold text-white"
              style={{ backgroundColor: RF }}
            >
              {i + 1}
            </span>
            <div className="min-w-0 pt-px text-[12px] leading-relaxed text-muted">{txt}</div>
          </div>
        ))}
      </div>
    </>
  );
}

function extractModelShort(v: string) {
  return EXTRACT_MODELS.find((x) => x.value === v)?.label.split(" —")[0] ?? v;
}

function synthModelShort(v: string) {
  return SYNTH_MODELS.find((x) => x.value === v)?.label.split(" —")[0] ?? v;
}
