export type AgentTemplateCategory =
  | "research"
  | "support"
  | "sales"
  | "hr"
  | "dev"
  | "personal"
  | "finance"
  | "content";

export type AgentMemoryType = "rag" | "wiki" | "episodic" | "graph" | "working" | "reflective";

export type AgentTemplateLayerBlueprint = {
  memoryType: AgentMemoryType;
  role: string;
  priority: number;
  enabled: boolean;
  weight: number;
  instanceName: string;
  instanceConfig: Record<string, unknown>;
};

export type AgentTemplateDefinition = {
  id: string;
  category: AgentTemplateCategory;
  popular: boolean;
  icon: string;
  iconBg: string;
  name: string;
  tagline: string;
  description: string;
  layers: readonly AgentTemplateLayerBlueprint[];
  usecases: readonly string[];
  ingestSources: readonly string[];
  estimatedDeploySeconds: number;
  agent: {
    name: string;
    description: string;
    config: Record<string, unknown>;
  };
};

export const AGENT_TEMPLATE_CATEGORY_LABELS: Record<AgentTemplateCategory, string> = {
  research: "Research",
  support: "Support",
  sales: "Sales",
  hr: "HR",
  dev: "Dev",
  personal: "Personal",
  finance: "Finance",
  content: "Content",
};

function defaultLayerRole(memoryType: AgentMemoryType): string {
  if (memoryType === "rag") return "knowledge_base";
  if (memoryType === "wiki") return "knowledge";
  if (memoryType === "episodic") return "user_history";
  if (memoryType === "graph") return "graph";
  if (memoryType === "working") return "session";
  return "psychology";
}

function defaultLayerWeight(memoryType: AgentMemoryType): number {
  if (memoryType === "working") return 0.3;
  if (memoryType === "episodic") return 0.3;
  if (memoryType === "rag" || memoryType === "wiki") return 0.2;
  return 0.15;
}

function defaultInstanceConfig(memoryType: AgentMemoryType): Record<string, unknown> {
  if (memoryType === "rag" || memoryType === "wiki") {
    return {
      chunking: {
        chunk_size_tokens: 512,
        overlap_tokens: 64,
      },
    };
  }
  if (memoryType === "graph") {
    return {
      extraction: {
        use_custom_system_prompt: false,
        system_prompt: "",
      },
    };
  }
  return {};
}

function makeLayers(templateName: string, memoryTypes: readonly AgentMemoryType[]): AgentTemplateLayerBlueprint[] {
  return memoryTypes.map((memoryType, idx) => ({
    memoryType,
    role: defaultLayerRole(memoryType),
    priority: idx + 1,
    enabled: true,
    weight: defaultLayerWeight(memoryType),
    instanceName: `${templateName} · ${memoryType.toUpperCase()}`,
    instanceConfig: defaultInstanceConfig(memoryType),
  }));
}

const DEFAULT_AGENT_CONFIG: Record<string, unknown> = {
  synthesis_model: "smart-default",
  merge_strategy: "weighted",
  max_context_tokens: 8000,
  flag_cross_layer_contradictions: true,
  log_synthesis_tokens: true,
  self_editing: false,
  self_editing_enabled: false,
};

function makeAgentConfig(layers: readonly AgentTemplateLayerBlueprint[]): Record<string, unknown> {
  const layerWeights: Record<string, number> = {};
  for (const layer of layers) {
    layerWeights[layer.memoryType] = layer.weight;
  }
  return {
    ...DEFAULT_AGENT_CONFIG,
    layer_weights: layerWeights,
  };
}

function makeTemplate(input: {
  id: string;
  category: AgentTemplateCategory;
  popular?: boolean;
  icon: string;
  iconBg: string;
  name: string;
  tagline: string;
  description: string;
  memoryTypes: readonly AgentMemoryType[];
  usecases: readonly string[];
  ingestSources: readonly string[];
}): AgentTemplateDefinition {
  const layers = makeLayers(input.name, input.memoryTypes);
  return {
    id: input.id,
    category: input.category,
    popular: input.popular === true,
    icon: input.icon,
    iconBg: input.iconBg,
    name: input.name,
    tagline: input.tagline,
    description: input.description,
    layers,
    usecases: input.usecases,
    ingestSources: input.ingestSources,
    estimatedDeploySeconds: 30,
    agent: {
      name: input.name,
      description: input.tagline,
      config: makeAgentConfig(layers),
    },
  };
}

export const AGENT_TEMPLATES: readonly AgentTemplateDefinition[] = [
  makeTemplate({
    id: "research-assistant",
    category: "research",
    popular: true,
    icon: "🔬",
    iconBg: "#eff6ff",
    name: "Research Assistant",
    tagline: "Deep-dive into documents and papers",
    description:
      "Upload PDFs, articles, and reports. The agent extracts, cross-references and synthesises findings — answering complex questions with citations from your sources.",
    memoryTypes: ["rag", "wiki", "graph"],
    usecases: [
      "Academic literature review",
      "Competitive landscape analysis",
      "Technical documentation research",
      "Market research from reports",
    ],
    ingestSources: ["PDF papers", "Word docs", "Markdown", "Web pages", "CSV datasets"],
  }),
  makeTemplate({
    id: "support-bot",
    category: "support",
    popular: true,
    icon: "🎧",
    iconBg: "#f0fdf4",
    name: "Support Bot",
    tagline: "Answer customer questions instantly",
    description:
      "Connects your knowledge base, FAQs and past ticket history. Gives consistent, accurate answers and remembers ongoing customer conversations.",
    memoryTypes: ["rag", "episodic"],
    usecases: [
      "Customer helpdesk automation",
      "Internal IT support",
      "Product FAQ assistant",
      "SLA-aware ticket routing",
    ],
    ingestSources: ["Help docs", "FAQ pages", "Past tickets (CSV)", "Policy documents"],
  }),
  makeTemplate({
    id: "sales-intelligence",
    category: "sales",
    icon: "📈",
    iconBg: "#fffbeb",
    name: "Sales Intelligence",
    tagline: "Know your prospects inside out",
    description:
      "Ingests CRM exports, competitor materials and call transcripts. Surfaces buying signals, objection patterns and deal context when you need it.",
    memoryTypes: ["rag", "episodic", "graph"],
    usecases: [
      "Deal briefing before calls",
      "Objection pattern detection",
      "Competitor battlecard lookup",
      "Pipeline context recall",
    ],
    ingestSources: ["CRM exports", "Call transcripts", "Competitor docs", "Email threads"],
  }),
  makeTemplate({
    id: "onboarding-assistant",
    category: "hr",
    icon: "🧑‍💼",
    iconBg: "#f5f3ff",
    name: "Onboarding Assistant",
    tagline: "Get new hires up to speed fast",
    description:
      "Loads company handbook, org chart, policies and process docs. New employees ask anything — the agent answers as if a senior colleague were always available.",
    memoryTypes: ["rag", "wiki"],
    usecases: [
      "Day-1 questions answered 24/7",
      "Policy & compliance lookups",
      "Process walkthroughs",
      "Team & role discovery",
    ],
    ingestSources: ["HR handbook", "Org docs", "Process guides", "Policy PDFs", "Slide decks"],
  }),
  makeTemplate({
    id: "code-review-bot",
    category: "dev",
    popular: true,
    icon: "⚙️",
    iconBg: "#fef2f2",
    name: "Code Review Bot",
    tagline: "Enforce standards, recall past decisions",
    description:
      "Knows your architecture docs, coding standards and past PR decisions. Reviews code against your specific rules and recalls why technical choices were made.",
    memoryTypes: ["rag", "wiki", "episodic"],
    usecases: [
      "Automated code review feedback",
      "Architecture decision recall",
      "Coding standard enforcement",
      "Changelog-aware context",
    ],
    ingestSources: ["Architecture docs", "Coding standards", "Changelogs", "PR history", "ADRs"],
  }),
  makeTemplate({
    id: "personal-coach",
    category: "personal",
    icon: "🧠",
    iconBg: "#fdf2f8",
    name: "Personal Coach",
    tagline: "A memory that grows with you",
    description:
      "Tracks your goals, reflections and progress over time. Surfaces patterns you miss, recalls past decisions, and helps you think more clearly about long-term objectives.",
    memoryTypes: ["episodic", "reflective", "working"],
    usecases: [
      "Daily journaling companion",
      "Goal tracking and review",
      "Habit pattern analysis",
      "Decision journal recall",
    ],
    ingestSources: ["Journal entries", "Goal docs", "Meeting notes", "Voice transcripts"],
  }),
  makeTemplate({
    id: "financial-analyst",
    category: "finance",
    icon: "💹",
    iconBg: "#f0fdfa",
    name: "Financial Analyst",
    tagline: "Turn reports into structured insight",
    description:
      "Processes financial statements, earnings calls and market reports. Builds a structured knowledge graph of companies, metrics and trends — queryable in plain language.",
    memoryTypes: ["rag", "graph", "wiki"],
    usecases: [
      "Earnings call analysis",
      "Cross-company metric comparison",
      "Regulatory filing review",
      "Investment thesis building",
    ],
    ingestSources: ["Annual reports", "Earnings transcripts", "SEC filings", "Market data CSV"],
  }),
  makeTemplate({
    id: "content-strategist",
    category: "content",
    icon: "✍️",
    iconBg: "#fff7ed",
    name: "Content Strategist",
    tagline: "Brand-consistent, always on-message",
    description:
      "Loads your brand guidelines, content calendar and past articles. Ensures every piece of content matches your voice, avoids repetition and fits the editorial strategy.",
    memoryTypes: ["rag", "wiki", "episodic"],
    usecases: [
      "Blog post ideation from past content",
      "Brand voice consistency check",
      "Content gap analysis",
      "Social media brief generation",
    ],
    ingestSources: ["Brand guidelines", "Past articles", "Style guide", "Content calendar"],
  }),
  makeTemplate({
    id: "medical-knowledge-base",
    category: "support",
    icon: "🏥",
    iconBg: "#f0fdf4",
    name: "Medical Knowledge Base",
    tagline: "Clinical docs, always retrievable",
    description:
      "Indexes clinical guidelines, protocols and case notes. Helps clinicians quickly retrieve evidence-based recommendations without leaving their workflow.",
    memoryTypes: ["rag", "graph"],
    usecases: [
      "Clinical guideline lookup",
      "Drug interaction reference",
      "Protocol step retrieval",
      "Patient history context",
    ],
    ingestSources: ["Clinical guidelines", "Protocol PDFs", "Drug databases", "Case study docs"],
  }),
  makeTemplate({
    id: "docs-assistant",
    category: "dev",
    icon: "📖",
    iconBg: "#fef2f2",
    name: "Docs Assistant",
    tagline: "Make your docs actually findable",
    description:
      "Indexes all technical documentation and version history. Answers developer questions with pinpoint citations, including which version introduced a change.",
    memoryTypes: ["rag", "wiki"],
    usecases: ["API reference lookups", "Version-aware changelog queries", "SDK integration help", "Error message diagnosis"],
    ingestSources: ["API docs", "Changelogs", "README files", "OpenAPI specs"],
  }),
  makeTemplate({
    id: "training-ld-bot",
    category: "hr",
    icon: "🎓",
    iconBg: "#f5f3ff",
    name: "Training & L&D Bot",
    tagline: "Personalised learning, at scale",
    description:
      "Delivers training content and tracks learner progress. Remembers what each person has covered, surfaces relevant modules and quizzes understanding on demand.",
    memoryTypes: ["rag", "episodic", "wiki"],
    usecases: [
      "On-demand course delivery",
      "Compliance training Q&A",
      "Progress-aware recommendations",
      "Knowledge retention checks",
    ],
    ingestSources: ["Course materials", "Training videos (transcripts)", "Compliance docs", "Assessment banks"],
  }),
  makeTemplate({
    id: "legal-research-agent",
    category: "research",
    icon: "⚖️",
    iconBg: "#eff6ff",
    name: "Legal Research Agent",
    tagline: "Case law and contracts, searchable",
    description:
      "Indexes contracts, case law, and regulatory documents. Identifies relevant precedents, flags conflicting clauses and surfaces jurisdiction-specific rules.",
    memoryTypes: ["rag", "graph", "wiki"],
    usecases: [
      "Contract clause extraction",
      "Precedent case lookup",
      "Regulatory compliance review",
      "Cross-document contradiction detection",
    ],
    ingestSources: ["Contracts (PDF)", "Case law PDFs", "Regulatory filings", "Legal memos"],
  }),
  makeTemplate({
    id: "account-manager",
    category: "sales",
    icon: "🤝",
    iconBg: "#fffbeb",
    name: "Account Manager",
    tagline: "Full relationship context, always",
    description:
      "Maintains complete history of every client interaction — emails, calls, proposals. Never lose context when switching accounts or handing over to a colleague.",
    memoryTypes: ["episodic", "rag", "working"],
    usecases: ["Client history recall", "Meeting prep briefings", "Handover documentation", "Proposal version tracking"],
    ingestSources: ["Email threads", "Meeting notes", "Proposals (PDF)", "CRM notes export"],
  }),
  makeTemplate({
    id: "reading-companion",
    category: "personal",
    icon: "📚",
    iconBg: "#fdf2f8",
    name: "Reading Companion",
    tagline: "Build a living wiki of what you read",
    description:
      "As you feed it books, articles and highlights, it builds a personal knowledge graph — connecting ideas across authors, flagging contradictions and generating synthesis.",
    memoryTypes: ["wiki", "graph", "reflective"],
    usecases: [
      "Book highlight synthesis",
      "Idea cross-referencing",
      "Reading list knowledge graph",
      "Concept contradiction detection",
    ],
    ingestSources: ["Book highlights (CSV)", "Article clippings", "Kindle exports", "PDF chapters"],
  }),
  makeTemplate({
    id: "compliance-monitor",
    category: "finance",
    icon: "🏦",
    iconBg: "#f0fdfa",
    name: "Compliance Monitor",
    tagline: "Always aligned with the latest rules",
    description:
      "Stays current with regulatory documents and internal policies. Flags potential compliance gaps when new procedures are proposed and cites the exact rule.",
    memoryTypes: ["rag", "wiki"],
    usecases: ["Regulation change tracking", "Policy gap analysis", "Audit prep Q&A", "Internal procedure review"],
    ingestSources: ["Regulatory PDFs", "Policy docs", "Internal procedures", "Audit reports"],
  }),
  makeTemplate({
    id: "podcast-media-brain",
    category: "content",
    icon: "🎙️",
    iconBg: "#fff7ed",
    name: "Podcast & Media Brain",
    tagline: "Every episode, instantly searchable",
    description:
      "Ingest transcripts of your episodes or competitor shows. Query themes, surface guest insights, find what you said 3 years ago — without scrubbing audio.",
    memoryTypes: ["rag", "episodic", "graph"],
    usecases: [
      "Episode topic cross-reference",
      "Guest quote retrieval",
      "Content repurposing from archives",
      "Competitive show analysis",
    ],
    ingestSources: ["Episode transcripts", "Show notes", "Guest bios", "RSS metadata"],
  }),
];

export const AGENT_TEMPLATES_BY_ID: Record<string, AgentTemplateDefinition> = AGENT_TEMPLATES.reduce(
  (acc, template) => {
    acc[template.id] = template;
    return acc;
  },
  {} as Record<string, AgentTemplateDefinition>,
);

