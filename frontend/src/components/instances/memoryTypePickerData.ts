export type MemoryKind = "rag" | "wiki" | "episodic" | "working" | "graph" | "reflective";

export type MemoryTypeFilter = "all" | "beginner" | "agent" | "knowledge";

export type MemoryTypeBadgeVariant = "pop" | "easy" | "adv" | "free";

export type MemoryTypePickerTrait = { ico: string; label: string };

export type MemoryTypePickerSpec = {
  id: MemoryKind;
  name: string;
  emoji: string;
  tagline: string;
  col: string;
  bg: string;
  accent: string;
  badges: Array<{ text: string; variant: MemoryTypeBadgeVariant }>;
  traits: MemoryTypePickerTrait[];
  usecases: string[];
  metrics: Array<{ value: string; label: string }>;
  filterTags: MemoryTypeFilter[];
  example: { q: string; answerHtml: string };
  diffHtml: string;
};

export const MEMORY_TYPE_PICKER_SPECS: MemoryTypePickerSpec[] = [
  {
    id: "rag",
    name: "RAG",
    emoji: "📄",
    tagline: "Semantic search over documents",
    col: "#185fa5",
    bg: "#e6f1fb",
    accent: "#185fa5",
    badges: [
      { text: "Quick start", variant: "easy" },
      { text: "No LLM cost", variant: "free" },
    ],
    traits: [
      { ico: "⚡", label: "Instant ingest" },
      { ico: "🔍", label: "Semantic search" },
      { ico: "📎", label: "Source citations" },
      { ico: "💰", label: "Cheapest type" },
    ],
    usecases: ["FAQ & support bots", "Product documentation", "Legal & policy search", "Internal knowledge base"],
    metrics: [
      { value: "Embedding only", label: "Ingest cost" },
      { value: "< 200ms", label: "Query latency" },
      { value: "0.7–0.99", label: "Similarity score" },
    ],
    filterTags: ["beginner", "knowledge"],
    example: {
      q: "What payment methods do you support?",
      answerHtml: `We support Visa, Mastercard, and PayPal <span class="memory-type-cit" style="background:#e6f1fb;color:#185fa5">[RAG:chunk_12]</span>. Bank transfers are available for annual plans <span class="memory-type-cit" style="background:#e6f1fb;color:#185fa5">[RAG:chunk_34]</span>.`,
    },
    diffHtml:
      "<strong>vs Wiki:</strong> RAG is faster and cheaper — no LLM at ingest, no Gardener needed. Use RAG when you need to <em>find</em> information. Use Wiki when you need the system to <em>understand and maintain</em> it.",
  },
  {
    id: "wiki",
    name: "Wiki",
    emoji: "🧠",
    tagline: "Evolving concept knowledge with full lineage",
    col: "#534ab7",
    bg: "#eeedfe",
    accent: "#534ab7",
    badges: [
      { text: "Popular", variant: "pop" },
      { text: "Gardener included", variant: "adv" },
    ],
    traits: [
      { ico: "🌿", label: "Gardener maintenance" },
      { ico: "🔗", label: "Concept relations" },
      { ico: "📎", label: "Full lineage" },
      { ico: "🎯", label: "Confidence scoring" },
    ],
    usecases: [
      "Product & engineering docs",
      "Company knowledge base",
      "Research knowledge graph",
      "AI training knowledge",
    ],
    metrics: [
      { value: "LLM + embedding", label: "Ingest cost" },
      { value: "< 500ms", label: "Query latency" },
      { value: "0.3–1.0", label: "Concept confidence" },
    ],
    filterTags: ["knowledge", "agent"],
    example: {
      q: "How does the rate limiter interact with the API layer?",
      answerHtml: `The Rate Limiter <span class="memory-type-cit" style="background:#eeedfe;color:#534ab7">[Wiki:cpt_rl]</span> is a dependency of the API Layer <span class="memory-type-cit" style="background:#eeedfe;color:#534ab7">[Wiki:cpt_api]</span> — confirmed by 3 evidence spans across 2 sources.`,
    },
    diffHtml:
      "<strong>vs RAG:</strong> Wiki extracts structured concepts, not just chunks. Concepts have confidence, relations, and a trust state. More expensive at ingest but gives structural understanding, not just keyword matching.",
  },
  {
    id: "episodic",
    name: "Episodic",
    emoji: "🕐",
    tagline: "Chronological memory that naturally fades over time",
    col: "#3b6d11",
    bg: "#eaf3de",
    accent: "#3b6d11",
    badges: [
      { text: "For agents", variant: "adv" },
      { text: "Bi-temporal", variant: "adv" },
    ],
    traits: [
      { ico: "⏱️", label: "Timestamped episodes" },
      { ico: "📉", label: "Configurable decay" },
      { ico: "👤", label: "Per-user isolation" },
      { ico: "🔙", label: "Point-in-time queries" },
    ],
    usecases: ["Conversation history", "User journey tracking", "AI coaching sessions", "Support ticket history"],
    metrics: [
      { value: "Embedding only", label: "Ingest cost" },
      { value: "< 300ms", label: "Query latency" },
      { value: "0.01–1.0", label: "Decay weight" },
    ],
    filterTags: ["agent"],
    example: {
      q: "What did Alice mention about sleep last month?",
      answerHtml: `Alice mentioned poor sleep linked to deadlines in 3 sessions <span class="memory-type-cit" style="background:#eaf3de;color:#3b6d11">[Ep:ep_312]</span>. Oldest entry from 6 weeks ago, decay weight now 0.62.`,
    },
    diffHtml:
      "<strong>vs Working:</strong> Episodic is persistent and searchable. Working is for the current session only. Use Episodic to remember what happened across sessions, Working to hold state during a session.",
  },
  {
    id: "working",
    name: "Working",
    emoji: "⚡",
    tagline: "Fast session state — key-value with TTL",
    col: "#854f0b",
    bg: "#faeeda",
    accent: "#854f0b",
    badges: [
      { text: "Zero LLM cost", variant: "free" },
      { text: "Synchronous", variant: "easy" },
    ],
    traits: [
      { ico: "🔑", label: "Key-value store" },
      { ico: "⏳", label: "TTL per key" },
      { ico: "∞", label: "__core__ never expires" },
      { ico: "🚀", label: "Sync reads/writes" },
    ],
    usecases: ["Agent session state", "Form wizard progress", "Rate limiting counters", "Self-editing core memory"],
    metrics: [
      { value: "Free (no LLM)", label: "Ingest cost" },
      { value: "< 10ms", label: "Read latency" },
      { value: "1 min – 24h", label: "Default TTL" },
    ],
    filterTags: ["beginner", "agent"],
    example: {
      q: "GET session_abc / current_topic",
      answerHtml:
        "&quot;Discussing Q3 content strategy. Budget 2M, KPI 500 leads.&quot; TTL: 14m 22s remaining.",
    },
    diffHtml:
      "<strong>vs Episodic:</strong> Working is fast, cheap, and temporary. Episodic is persistent and semantically searchable. Working is &quot;RAM&quot; for the current conversation. Episodic is the conversation journal.",
  },
  {
    id: "graph",
    name: "Graph",
    emoji: "🕸️",
    tagline: "Entities and typed relations with traverse queries",
    col: "#993c1d",
    bg: "#faece7",
    accent: "#993c1d",
    badges: [
      { text: "Advanced", variant: "adv" },
      { text: "Apache AGE", variant: "adv" },
    ],
    traits: [
      { ico: "🔵", label: "Typed entity nodes" },
      { ico: "→", label: "Directed relations" },
      { ico: "🔍", label: "Graph traversal" },
      { ico: "🛠️", label: "Repair queue" },
    ],
    usecases: ["Tech architecture maps", "Org knowledge graphs", "Research citation graphs", "Product entity graphs"],
    metrics: [
      { value: "LLM + embedding", label: "Ingest cost" },
      { value: "< 400ms", label: "Traverse latency" },
      { value: "1–6 hops", label: "Traversal depth" },
    ],
    filterTags: ["knowledge", "agent"],
    example: {
      q: "What does the API Layer depend on? depth: 2",
      answerHtml: `API Layer → depends_on → Rate Limiter (0.88) <span class="memory-type-cit" style="background:#faece7;color:#993c1d">[e_02]</span> → depends_on → Redis (0.76) <span class="memory-type-cit" style="background:#faece7;color:#993c1d">[e_07]</span>`,
    },
    diffHtml:
      "<strong>vs Wiki:</strong> Graph stores typed structural relations (A enables B, A conflicts_with C). Wiki stores concept knowledge with confidence. Use Graph when the <em>structure of relationships</em> matters, not just the concepts themselves.",
  },
  {
    id: "reflective",
    name: "Reflective",
    emoji: "💜",
    tagline: "Emotional patterns and behavioural insights",
    col: "#993556",
    bg: "#fbeaf0",
    accent: "#993556",
    badges: [
      { text: "For agents", variant: "adv" },
      { text: "Consent required", variant: "adv" },
    ],
    traits: [
      { ico: "😤", label: "12 reaction states" },
      { ico: "🔁", label: "Cross-episode patterns" },
      { ico: "⚡", label: "Tension detection" },
      { ico: "🔒", label: "GDPR deletion built-in" },
    ],
    usecases: ["AI coaching & therapy bots", "Personal assistants", "Learning platforms", "User experience research"],
    metrics: [
      { value: "LLM + embedding", label: "Ingest cost" },
      { value: "≥3 episodes", label: "Pattern threshold" },
      { value: "explicit / inferred", label: "Epistemic status" },
    ],
    filterTags: ["agent"],
    example: {
      q: "What patterns does Alice show around deadlines?",
      answerHtml:
        "Pattern: <em>&quot;Anxiety peaks 48h before deadlines&quot;</em> — confirmed across 7 episodes, confidence 0.87. Epistemic: explicit × 4, inferred × 3.",
    },
    diffHtml:
      "<strong>vs Episodic:</strong> Episodic stores what happened. Reflective stores what it means emotionally and behaviourally. Use both together for a coaching agent: Episodic for &quot;what was said&quot;, Reflective for &quot;how they felt&quot;.",
  },
];

export type CompareRow = { label: string; cells: string[] };

/** Feature × type matrix (order matches MEMORY_TYPE_PICKER_SPECS: rag … reflective). */
export const MEMORY_TYPE_COMPARE_ROWS: CompareRow[] = [
  { label: "Ingest model", cells: ["Embedding", "LLM + embed", "Embedding", "None", "LLM + embed", "LLM + embed"] },
  { label: "LLM at ingest", cells: ["✕", "✓", "✕", "✕", "✓", "✓"] },
  { label: "Gardener", cells: ["✕", "✓", "✕", "✕", "✓", "✕"] },
  { label: "Decay / TTL", cells: ["✕", "✕", "Decay", "TTL", "✕", "Stale"] },
  { label: "Per-user scoping", cells: ["✓", "✓", "✓", "✓", "✓", "✓"] },
  { label: "Semantic search", cells: ["✓", "✓", "✓", "✕", "✓", "✓"] },
  { label: "Traverse queries", cells: ["✕", "✕", "✕", "✕", "✓", "✕"] },
  { label: "Source citations", cells: ["✓", "✓", "✓", "✕", "✓", "✓"] },
  { label: "Bi-temporal", cells: ["✕", "✓", "✓", "✕", "✕", "✕"] },
  { label: "Cost tier", cells: ["$", "$$", "$", "Free", "$$", "$$"] },
];

export function memoryTypePickerSpec(id: MemoryKind): MemoryTypePickerSpec | undefined {
  return MEMORY_TYPE_PICKER_SPECS.find((s) => s.id === id);
}

export function filterMemoryTypePickerSpecs(
  filter: MemoryTypeFilter,
  specs: MemoryTypePickerSpec[] = MEMORY_TYPE_PICKER_SPECS,
): MemoryTypePickerSpec[] {
  if (filter === "all") return specs;
  return specs.filter((s) => s.filterTags.includes(filter));
}

export function isMemoryKindFromUrl(s: string | null): s is MemoryKind {
  return (
    s === "rag" ||
    s === "wiki" ||
    s === "episodic" ||
    s === "working" ||
    s === "graph" ||
    s === "reflective"
  );
}
