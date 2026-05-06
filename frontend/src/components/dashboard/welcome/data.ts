/** Serializable answer segments for demo query results (no HTML). */

export type AnswerSegment =
  | { kind: "text"; value: string }
  | { kind: "citation"; variant: "rag" | "ep"; id: string };

export type DemoCitation = {
  src: "RAG" | "Episodic" | "Wiki";
  id: string;
  text: string;
  score: string;
};

export type DemoQueryResult = {
  segments: AnswerSegment[];
  citations: DemoCitation[];
  meta: string;
};

export const RAG_QUERY_RESULTS: Record<string, DemoQueryResult> = {
  "What memory types does Mnemoniqa support?": {
    segments: [
      { kind: "text", value: "Mnemoniqa supports 6 memory types " },
      { kind: "citation", variant: "rag", id: "chunk_34" },
      {
        kind: "text",
        value:
          ": RAG (vector search over documents), Wiki (concept hypotheses with lineage), Episodic (timestamped episodes with decay), Working (key-value with TTL), Graph (entities and typed relations), and Reflective (behavioural patterns and emotions) ",
      },
      { kind: "citation", variant: "rag", id: "chunk_35" },
      { kind: "text", value: "." },
    ],
    citations: [
      {
        src: "RAG",
        id: "chunk_34",
        text: "6 memory types overview — platform capabilities doc",
        score: "0.96",
      },
      {
        src: "RAG",
        id: "chunk_35",
        text: "Memory type comparison table — feature matrix",
        score: "0.91",
      },
      { src: "RAG", id: "chunk_12", text: "Billing and token consumption by type", score: "0.84" },
    ],
    meta: "3 citations · 124ms",
  },
  "How does the Gardener work?": {
    segments: [
      { kind: "text", value: "The Gardener is a two-phase maintenance system " },
      { kind: "citation", variant: "rag", id: "chunk_78" },
      {
        kind: "text",
        value:
          ". Phase 0 generates proposals (merge, split, archive, noise) without touching the data. Phase 1 applies approved proposals using a smart model ",
      },
      { kind: "citation", variant: "rag", id: "chunk_79" },
      {
        kind: "text",
        value:
          ". Critically, only Phase 1 uses the smart model — extraction always uses a cheap model.",
      },
    ],
    citations: [
      { src: "RAG", id: "chunk_78", text: "Gardener architecture — phase 0 proposals", score: "0.94" },
      { src: "RAG", id: "chunk_79", text: "Gardener phase 1 surgical refactoring", score: "0.89" },
      { src: "RAG", id: "chunk_80", text: "Model selection rules — cheap vs smart", score: "0.87" },
    ],
    meta: "3 citations · 98ms",
  },
  "What is SGR extraction and why use a cheap model?": {
    segments: [
      { kind: "text", value: "SGR (Structured Generation with Routing) is the extraction pattern Mnemoniqa uses for Wiki and Graph memories " },
      { kind: "citation", variant: "rag", id: "chunk_44" },
      {
        kind: "text",
        value:
          ". A cheap model extracts structured concept hypotheses from text. Using a cheap model is intentional: experiments show −48% cost and +36% quality compared to smart models, which tend to \"improve\" the schema instead of following it ",
      },
      { kind: "citation", variant: "rag", id: "chunk_45" },
      { kind: "text", value: "." },
    ],
    citations: [
      { src: "RAG", id: "chunk_44", text: "SGR extraction pattern definition", score: "0.97" },
      { src: "RAG", id: "chunk_45", text: "Model selection experiment results EXP-SGR-001", score: "0.95" },
      { src: "RAG", id: "chunk_46", text: "Extraction worker configuration", score: "0.88" },
    ],
    meta: "3 citations · 87ms",
  },
};

export const AGENT_QUERY_RESULTS: Record<string, DemoQueryResult> = {
  "What stress management techniques have been most effective?": {
    segments: [
      { kind: "text", value: "Based on your conversation history, progressive muscle relaxation has been mentioned most consistently " },
      { kind: "citation", variant: "ep", id: "ep_312" },
      {
        kind: "text",
        value:
          ". You've also found the 4-7-8 breathing technique helpful before deadline pressure ",
      },
      { kind: "citation", variant: "ep", id: "ep_187" },
      {
        kind: "text",
        value:
          ". The Mnemoniqa knowledge base confirms these as evidence-based techniques for acute stress ",
      },
      { kind: "citation", variant: "rag", id: "chunk_91" },
      { kind: "text", value: "." },
    ],
    citations: [
      {
        src: "Episodic",
        id: "ep_312",
        text: "User mentioned progressive muscle relaxation — 2d ago",
        score: "0.92",
      },
      {
        src: "Episodic",
        id: "ep_187",
        text: "4-7-8 breathing before deadlines — 3w ago",
        score: "0.84",
      },
      {
        src: "RAG",
        id: "chunk_91",
        text: "Evidence-based stress management techniques",
        score: "0.81",
      },
    ],
    meta: "2 layers · 3 citations · 1.84s",
  },
  "What did we discuss about sleep and deadlines?": {
    segments: [
      { kind: "text", value: "You've mentioned sleep issues in 3 separate sessions " },
      { kind: "citation", variant: "ep", id: "ep_298" },
      {
        kind: "text",
        value:
          ". The pattern shows sleep quality degrades significantly in the 48–72 hours before reported deadlines ",
      },
      { kind: "citation", variant: "ep", id: "ep_241" },
      {
        kind: "text",
        value:
          ". The knowledge base suggests this is a common anxiety-driven pattern that responds well to structured wind-down routines ",
      },
      { kind: "citation", variant: "rag", id: "chunk_104" },
      { kind: "text", value: "." },
    ],
    citations: [
      {
        src: "Episodic",
        id: "ep_298",
        text: "Sleep mentioned — poor sleep linked to upcoming deadline",
        score: "0.91",
      },
      {
        src: "Episodic",
        id: "ep_241",
        text: "Sleep issues + work stress pattern — 3rd mention",
        score: "0.87",
      },
      {
        src: "RAG",
        id: "chunk_104",
        text: "Sleep hygiene and deadline anxiety — coaching guide",
        score: "0.79",
      },
    ],
    meta: "2 layers · 3 citations · 1.92s",
  },
  "How does memory decay work in Mnemoniqa?": {
    segments: [
      { kind: "text", value: "Memory decay in Mnemoniqa applies to Episodic memory " },
      { kind: "citation", variant: "rag", id: "chunk_67" },
      {
        kind: "text",
        value:
          ". Each episode has a decay weight that decreases daily based on the configured decay rate. The default rate is 0.05/day, meaning an episode loses 5% of its retrieval weight per day. Episodes are never deleted — they become dim but remain accessible via direct ID queries ",
      },
      { kind: "citation", variant: "rag", id: "chunk_68" },
      { kind: "text", value: "." },
    ],
    citations: [
      { src: "RAG", id: "chunk_67", text: "Episodic memory decay — configuration guide", score: "0.95" },
      { src: "RAG", id: "chunk_68", text: "Decay worker and retrieval threshold settings", score: "0.91" },
    ],
    meta: "1 layer · 2 citations · 1.21s",
  },
};

export type WikiConceptDemoRow = {
  name: string;
  type: string;
  col: string;
  bg: string;
  conf: number;
  state: "active" | "stale" | "disputed";
};

export const WIKI_CONCEPTS_DEMO: WikiConceptDemoRow[] = [
  { name: "RAG Memory", type: "fact", col: "#185fa5", bg: "#e6f1fb", conf: 0.96, state: "active" },
  { name: "Wiki Memory", type: "fact", col: "#534ab7", bg: "#eeedfe", conf: 0.94, state: "active" },
  { name: "Gardener", type: "project", col: "#534ab7", bg: "#eeedfe", conf: 0.91, state: "active" },
  { name: "SGR Extraction", type: "project", col: "#534ab7", bg: "#eeedfe", conf: 0.93, state: "active" },
  { name: "Lineage Tracking", type: "fact", col: "#185fa5", bg: "#e6f1fb", conf: 0.97, state: "active" },
  { name: "Confidence Capping", type: "fact", col: "#185fa5", bg: "#e6f1fb", conf: 0.89, state: "active" },
  { name: "Episodic Decay", type: "fact", col: "#3b6d11", bg: "#eaf3de", conf: 0.85, state: "stale" },
  { name: "Graph Sludge", type: "belief", col: "#993c1d", bg: "#faece7", conf: 0.41, state: "disputed" },
];

export const RAG_SAMPLE_QUESTIONS = [
  "What memory types does Mnemoniqa support?",
  "How does the Gardener work?",
  "What is SGR extraction and why use a cheap model?",
] as const;

export const AGENT_SAMPLE_QUESTIONS = [
  "What stress management techniques have been most effective?",
  "What did we discuss about sleep and deadlines?",
  "How does memory decay work in Mnemoniqa?",
] as const;
