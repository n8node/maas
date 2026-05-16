"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";

import { createAgent } from "@/lib/api";
import { getToken } from "@/lib/token";
import type { MeUser } from "@/lib/api";

type Props = {
  user: MeUser;
  onLogout: () => void;
  superadminPreview?: boolean;
};

type Layer = { c: string; n: string; r: string; w: string };
type DemoMessage = { u: string; a: string; tags: string[] };
type SegmentConfig = {
  name: string;
  agent: string;
  desc: string;
  layers: Layer[];
  youDo: string;
  demoChar: string;
  s4sub: string;
  demoMsgs: DemoMessage[];
  config: string;
};

const SEGS: Record<string, SegmentConfig> = {
  game: {
    name: "Game / Interactive story",
    agent: "NPC Memory Agent",
    desc: "Pre-configured for game NPCs. The demo is filled with sample player interactions so you can see memory working right now.",
    layers: [
      { c: "#3b6d11", n: "Episodic", r: "Player history across sessions", w: "0.50" },
      { c: "#854f0b", n: "Working", r: "Current session, active quests", w: "0.35" },
      { c: "#993556", n: "Reflective", r: "Player style patterns", w: "0.15" },
    ],
    youDo: "Connect the agent to your game via API or MCP.",
    demoChar: "NPC · Garrett",
    s4sub: "Upload your game lore, quest data, or player interaction logs.",
    demoMsgs: [
      {
        u: "Hey, remember me? I helped you last time with the bandits.",
        a: 'Of course! <span class="dm-cite sl l-ep">Ep</span> You saved our village from the bandit raid three days ago — six of them, alone. <span class="dm-cite sl l-rf">Rf</span> Someone like you never walks away from unfinished business.',
        tags: ["📍 Episodic", "🔮 Reflective"],
      },
      {
        u: "I need to find the bandit leader.",
        a: '<span class="dm-cite sl l-ep">Ep</span> He fled north toward Stonehaven after your raid. <span class="dm-cite sl l-wk">Wk</span> You mentioned earlier you were after the stolen merchant ledger — he probably has it.',
        tags: ["📍 Episodic", "⚡ Working"],
      },
    ],
    config: `POST /api/v1/agents
{
  <span class="ck">"name"</span>: <span class="cs">"NPC Memory Agent"</span>,
  <span class="ck">"query_strategy"</span>: <span class="cs">"weighted"</span>,
  <span class="ck">"layers"</span>: [
    { <span class="ck">"type"</span>: <span class="cs">"episodic"</span>,   <span class="ck">"weight"</span>: <span class="cn">0.50</span> },
    { <span class="ck">"type"</span>: <span class="cs">"working"</span>,   <span class="ck">"weight"</span>: <span class="cn">0.35</span> },
    { <span class="ck">"type"</span>: <span class="cs">"reflective"</span>, <span class="ck">"weight"</span>: <span class="cn">0.15</span> }
  ],
  <span class="ck">"self_editing"</span>: <span class="cn">false</span>
} <span class="cc">// ✓ Already created</span>`,
  },
  assistant: {
    name: "Personal assistant / Coach",
    agent: "Personal Coach Agent",
    desc: "Self-editing agent with persistent user profiles. Demo loaded with a sample coaching conversation.",
    layers: [
      { c: "#854f0b", n: "Working (Core)", r: "Persistent user profile, goals", w: "0.40" },
      { c: "#3b6d11", n: "Episodic", r: "Past session history", w: "0.40" },
      { c: "#993556", n: "Reflective", r: "Behaviour patterns, emotional signals", w: "0.20" },
    ],
    youDo: "Pass user_id with each API call so memory is scoped per user.",
    demoChar: "Coach · Mia",
    s4sub: "Upload past conversation logs or a user profile document.",
    demoMsgs: [
      {
        u: "I've been struggling to focus lately.",
        a: 'I hear you. <span class="dm-cite sl l-ep">Ep</span> Last week you mentioned the open office noise was a big factor. <span class="dm-cite sl l-rf">Rf</span> You tend to work best in 90-minute blocks — have you tried noise-cancelling headphones?',
        tags: ["📍 Episodic", "🔮 Reflective"],
      },
      {
        u: "I finished the project I told you about.",
        a: "That's great! <span class=\"dm-cite sl l-ep\">Ep</span> You've been working on that for three weeks — you mentioned it felt overwhelming at the start. <span class=\"dm-cite sl l-wk\">Wk</span> How are you feeling about what's next?",
        tags: ["📍 Episodic", "⚡ Working"],
      },
    ],
    config: `POST /api/v1/agents
{
  <span class="ck">"name"</span>: <span class="cs">"Personal Coach Agent"</span>,
  <span class="ck">"query_strategy"</span>: <span class="cs">"weighted"</span>,
  <span class="ck">"self_editing"</span>: <span class="cn">true</span>,
  <span class="ck">"layers"</span>: [
    { <span class="ck">"type"</span>: <span class="cs">"working"</span>,   <span class="ck">"role"</span>: <span class="cs">"core_memory"</span>, <span class="ck">"weight"</span>: <span class="cn">0.40</span> },
    { <span class="ck">"type"</span>: <span class="cs">"episodic"</span>,   <span class="ck">"weight"</span>: <span class="cn">0.40</span> },
    { <span class="ck">"type"</span>: <span class="cs">"reflective"</span>, <span class="ck">"weight"</span>: <span class="cn">0.20</span> }
  ]
} <span class="cc">// ✓ Already created</span>`,
  },
  support: {
    name: "Customer support bot",
    agent: "Support Agent",
    desc: "RAG knowledge base + customer history. Demo loaded with sample product docs and support tickets.",
    layers: [
      { c: "#185fa5", n: "RAG", r: "Product docs, FAQ, knowledge base", w: "0.50" },
      { c: "#3b6d11", n: "Episodic", r: "Customer history, past tickets", w: "0.35" },
      { c: "#854f0b", n: "Working", r: "Current conversation context", w: "0.15" },
    ],
    youDo: "Upload your product docs. Pass customer_id as user_id for per-customer memory.",
    demoChar: "Support · Alex",
    s4sub: "Upload your product docs, FAQs, or help centre articles.",
    demoMsgs: [
      {
        u: "How do I reset my 2FA?",
        a: `<span class="dm-cite sl l-rag">RAG</span> Go to Account → Security → Two-Factor Authentication and click "Reset". You'll need access to your recovery email. <span class="dm-cite sl l-ep">Ep</span> I see you contacted us about account access last month — let me know if the email changed.`,
        tags: ["📚 RAG", "📍 Episodic"],
      },
      {
        u: "My subscription didn't renew.",
        a: `<span class="dm-cite sl l-rag">RAG</span> Renewal issues are usually a card expiry. Update your payment in Billing → Payment method. <span class="dm-cite sl l-ep">Ep</span> Your previous ticket #4821 was also about billing — is this the same card?`,
        tags: ["📚 RAG", "📍 Episodic"],
      },
    ],
    config: `POST /api/v1/agents
{
  <span class="ck">"name"</span>: <span class="cs">"Support Agent"</span>,
  <span class="ck">"query_strategy"</span>: <span class="cs">"weighted"</span>,
  <span class="ck">"layers"</span>: [
    { <span class="ck">"type"</span>: <span class="cs">"rag"</span>,      <span class="ck">"weight"</span>: <span class="cn">0.50</span> },
    { <span class="ck">"type"</span>: <span class="cs">"episodic"</span>, <span class="ck">"weight"</span>: <span class="cn">0.35</span> },
    { <span class="ck">"type"</span>: <span class="cs">"working"</span>,  <span class="ck">"weight"</span>: <span class="cn">0.15</span> }
  ]
} <span class="cc">// ✓ Already created</span>`,
  },
  knowledge: {
    name: "Knowledge base / Docs bot",
    agent: "Docs Knowledge Agent",
    desc: "RAG for fast cited search + Wiki for evolving concepts. Demo loaded with sample documentation.",
    layers: [
      { c: "#185fa5", n: "RAG", r: "Fast chunk search with citations", w: "0.55" },
      { c: "#534ab7", n: "Wiki", r: "Concept hypotheses, evolving knowledge", w: "0.45" },
    ],
    youDo: "Upload your documentation. Gardener will auto-maintain the Wiki as docs change.",
    demoChar: "Docs Bot",
    s4sub: "Upload your documentation, API references, or knowledge articles.",
    demoMsgs: [
      {
        u: "How does authentication work?",
        a: `<span class="dm-cite sl l-rag">RAG</span> Authentication uses JWT tokens with a 24-hour expiry. Pass the token in the Authorization header as Bearer. <span class="dm-cite sl l-wiki">Wiki</span> The auth system was redesigned in v2.3 to support OAuth providers — see the migration guide.`,
        tags: ["📚 RAG", "🧠 Wiki"],
      },
      {
        u: "What changed in the last release?",
        a: `<span class="dm-cite sl l-wiki">Wiki</span> v2.4 introduced rate limiting per API key (1000 req/min) and deprecated the v1 endpoint. <span class="dm-cite sl l-rag">RAG</span> Full changelog is in the release notes doc.`,
        tags: ["🧠 Wiki", "📚 RAG"],
      },
    ],
    config: `POST /api/v1/agents
{
  <span class="ck">"name"</span>: <span class="cs">"Docs Knowledge Agent"</span>,
  <span class="ck">"query_strategy"</span>: <span class="cs">"weighted"</span>,
  <span class="ck">"layers"</span>: [
    { <span class="ck">"type"</span>: <span class="cs">"rag"</span>,  <span class="ck">"weight"</span>: <span class="cn">0.55</span> },
    { <span class="ck">"type"</span>: <span class="cs">"wiki"</span>, <span class="ck">"weight"</span>: <span class="cn">0.45</span> }
  ]
} <span class="cc">// ✓ Already created</span>`,
  },
  edtech: {
    name: "EdTech / Tutor agent",
    agent: "Tutor Agent",
    desc: "Episodic tracks each student's progress. Reflective adapts explanation style. Demo loaded with a sample student learning history.",
    layers: [
      { c: "#3b6d11", n: "Episodic", r: "Student learning history, mistakes", w: "0.45" },
      { c: "#185fa5", n: "RAG", r: "Course material, reference docs", w: "0.30" },
      { c: "#993556", n: "Reflective", r: "Learning style, engagement patterns", w: "0.25" },
    ],
    youDo: "Upload your course material. Pass student_id as user_id for per-student memory.",
    demoChar: "Tutor · Sam",
    s4sub: "Upload your course material, lecture notes, or exercise sheets.",
    demoMsgs: [
      {
        u: "Can you explain recursion again?",
        a: `<span class="dm-cite sl l-ep">Ep</span> Last time you found the stack-overflow example confusing — let's try a different angle. <span class="dm-cite sl l-rf">Rf</span> You tend to learn better with real-world analogies. Think of recursion like Russian dolls…`,
        tags: ["📍 Episodic", "🔮 Reflective"],
      },
      {
        u: "Did I already do the binary search exercise?",
        a: `<span class="dm-cite sl l-ep">Ep</span> Yes — you completed it on Tuesday and scored 80%. You got the base case right but struggled with the mid-point calculation. <span class="dm-cite sl l-rag">RAG</span> Here's the solution for comparison.`,
        tags: ["📍 Episodic", "📚 RAG"],
      },
    ],
    config: `POST /api/v1/agents
{
  <span class="ck">"name"</span>: <span class="cs">"Tutor Agent"</span>,
  <span class="ck">"query_strategy"</span>: <span class="cs">"weighted"</span>,
  <span class="ck">"layers"</span>: [
    { <span class="ck">"type"</span>: <span class="cs">"episodic"</span>,   <span class="ck">"weight"</span>: <span class="cn">0.45</span> },
    { <span class="ck">"type"</span>: <span class="cs">"rag"</span>,       <span class="ck">"weight"</span>: <span class="cn">0.30</span> },
    { <span class="ck">"type"</span>: <span class="cs">"reflective"</span>, <span class="ck">"weight"</span>: <span class="cn">0.25</span> }
  ]
} <span class="cc">// ✓ Already created</span>`,
  },
  sales: {
    name: "Sales / CRM agent",
    agent: "Sales CRM Agent",
    desc: "Episodic tracks every interaction. Graph maps relationships between people and companies. Demo loaded with sample CRM data.",
    layers: [
      { c: "#3b6d11", n: "Episodic", r: "Interaction history per lead", w: "0.45" },
      { c: "#993c1d", n: "Graph", r: "People, companies, deal relationships", w: "0.35" },
      { c: "#854f0b", n: "Working", r: "Current call / meeting context", w: "0.20" },
    ],
    youDo: "Export your CRM data and upload as CSV or JSON. Pass contact_id as user_id.",
    demoChar: "Sales Bot",
    s4sub: "Upload your CRM export, call transcripts, or deal notes.",
    demoMsgs: [
      {
        u: "Tell me about Acme Corp before my call.",
        a: "<span class=\"dm-cite sl l-ep\">Ep</span> Last contact was 2 weeks ago — their CTO mentioned budget approval in Q3. <span class=\"dm-cite sl l-gr\">Graph</span> Acme is connected to TechGroup (parent company) and your colleague Sarah owns two other contacts there.",
        tags: ["📍 Episodic", "🕸 Graph"],
      },
      {
        u: "What were their main objections last time?",
        a: "<span class=\"dm-cite sl l-ep\">Ep</span> Pricing was the main blocker — they felt the per-seat model was expensive for their 200-user team. <span class=\"dm-cite sl l-gr\">Graph</span> Their competitor Betasoft uses a flat-rate model, which they mentioned as a benchmark.",
        tags: ["📍 Episodic", "🕸 Graph"],
      },
    ],
    config: `POST /api/v1/agents
{
  <span class="ck">"name"</span>: <span class="cs">"Sales CRM Agent"</span>,
  <span class="ck">"query_strategy"</span>: <span class="cs">"weighted"</span>,
  <span class="ck">"layers"</span>: [
    { <span class="ck">"type"</span>: <span class="cs">"episodic"</span>, <span class="ck">"weight"</span>: <span class="cn">0.45</span> },
    { <span class="ck">"type"</span>: <span class="cs">"graph"</span>,    <span class="ck">"weight"</span>: <span class="cn">0.35</span> },
    { <span class="ck">"type"</span>: <span class="cs">"working"</span>,  <span class="ck">"weight"</span>: <span class="cn">0.20</span> }
  ]
} <span class="cc">// ✓ Already created</span>`,
  },
  research: {
    name: "Research assistant",
    agent: "Research Agent",
    desc: "Wiki extracts concepts from papers, Graph maps connections. Demo loaded with sample research papers.",
    layers: [
      { c: "#534ab7", n: "Wiki", r: "Concept hypotheses from papers", w: "0.40" },
      { c: "#993c1d", n: "Graph", r: "Concept-finding relationships", w: "0.35" },
      { c: "#185fa5", n: "RAG", r: "Passage retrieval with citations", w: "0.25" },
    ],
    youDo: "Upload PDFs of papers or research notes. Gardener extracts and maintains concepts automatically.",
    demoChar: "Research Bot",
    s4sub: "Upload research papers, notes, or literature review documents.",
    demoMsgs: [
      {
        u: "What do we know about transformer attention?",
        a: '<span class="dm-cite sl l-wiki">Wiki</span> Attention mechanisms assign weights to input tokens based on query-key similarity. The concept confidence is 0.91 with 12 evidence spans. <span class="dm-cite sl l-gr">Graph</span> Related to: self-attention, multi-head attention, positional encoding.',
        tags: ["🧠 Wiki", "🕸 Graph"],
      },
      {
        u: "How does this connect to BERT?",
        a: '<span class="dm-cite sl l-gr">Graph</span> BERT is directly related to the transformer architecture concept — it uses bidirectional attention as a core mechanism. <span class="dm-cite sl l-rag">RAG</span> The original BERT paper (Devlin 2018) has 3 passages on this.',
        tags: ["🕸 Graph", "📚 RAG"],
      },
    ],
    config: `POST /api/v1/agents
{
  <span class="ck">"name"</span>: <span class="cs">"Research Agent"</span>,
  <span class="ck">"query_strategy"</span>: <span class="cs">"weighted"</span>,
  <span class="ck">"layers"</span>: [
    { <span class="ck">"type"</span>: <span class="cs">"wiki"</span>,  <span class="ck">"weight"</span>: <span class="cn">0.40</span> },
    { <span class="ck">"type"</span>: <span class="cs">"graph"</span>, <span class="ck">"weight"</span>: <span class="cn">0.35</span> },
    { <span class="ck">"type"</span>: <span class="cs">"rag"</span>,   <span class="ck">"weight"</span>: <span class="cn">0.25</span> }
  ]
} <span class="cc">// ✓ Already created</span>`,
  },
  hr: {
    name: "HR / Onboarding bot",
    agent: "HR Onboarding Agent",
    desc: "RAG indexes company policies. Episodic tracks each employee. Demo loaded with sample company docs.",
    layers: [
      { c: "#185fa5", n: "RAG", r: "Policies, handbooks, FAQs", w: "0.45" },
      { c: "#3b6d11", n: "Episodic", r: "Employee onboarding progress", w: "0.35" },
      { c: "#534ab7", n: "Wiki", r: "Evolving company knowledge", w: "0.20" },
    ],
    youDo: "Upload your company handbook and policies. Pass employee_id as user_id.",
    demoChar: "HR Bot",
    s4sub: "Upload your company handbook, onboarding docs, or HR policies.",
    demoMsgs: [
      {
        u: "How many vacation days do I get?",
        a: `<span class="dm-cite sl l-rag">RAG</span> Full-time employees get 25 days per year, accruing from day one. Unused days can carry over up to 10 days. <span class="dm-cite sl l-ep">Ep</span> You're in week 2 of onboarding — your HR portal access should be ready by Friday.`,
        tags: ["📚 RAG", "📍 Episodic"],
      },
      {
        u: "Where do I submit expenses?",
        a: "<span class=\"dm-cite sl l-rag\">RAG</span> Expenses go through Expensify — link your card in the Expensify portal and submit within 30 days. <span class=\"dm-cite sl l-ep\">Ep</span> Your manager approves anything under £200, finance approves the rest.",
        tags: ["📚 RAG", "📍 Episodic"],
      },
    ],
    config: `POST /api/v1/agents
{
  <span class="ck">"name"</span>: <span class="cs">"HR Onboarding Agent"</span>,
  <span class="ck">"query_strategy"</span>: <span class="cs">"weighted"</span>,
  <span class="ck">"layers"</span>: [
    { <span class="ck">"type"</span>: <span class="cs">"rag"</span>,      <span class="ck">"weight"</span>: <span class="cn">0.45</span> },
    { <span class="ck">"type"</span>: <span class="cs">"episodic"</span>, <span class="ck">"weight"</span>: <span class="cn">0.35</span> },
    { <span class="ck">"type"</span>: <span class="cs">"wiki"</span>,     <span class="ck">"weight"</span>: <span class="cn">0.20</span> }
  ]
} <span class="cc">// ✓ Already created</span>`,
  },
  custom: {
    name: "Build from scratch",
    agent: "My Agent",
    desc: "You'll configure memory layers in Agent Settings. All 6 types available.",
    layers: [{ c: "#888780", n: "Custom", r: "Configure in Agent → Settings", w: "—" }],
    youDo: "Go to Agents → Settings to add and configure memory layers.",
    demoChar: "Agent",
    s4sub: "Upload any data — you can route it to specific layers manually.",
    demoMsgs: [
      {
        u: "How do I add memory layers?",
        a: "Go to <strong>Agents → your agent → Settings → Layers</strong>. You can add any of the 6 memory types: RAG, Wiki, Episodic, Working, Graph, Reflective. Set weights for each to control how much each layer influences query results.",
        tags: [],
      },
    ],
    config: `POST /api/v1/agents
{
  <span class="ck">"name"</span>: <span class="cs">"My Agent"</span>,
  <span class="ck">"query_strategy"</span>: <span class="cs">"weighted"</span>,
  <span class="ck">"layers"</span>: [
    <span class="cc">// Add the memory types you need</span>
  ]
} <span class="cc">// ✓ Already created · configure layers in Settings</span>`,
  },
};

const STEP_WIDTHS: Record<number, string> = { 2: "20%", 3: "60%", 4: "80%", 5: "100%" };
const STEP_LABELS: Record<number, string> = { 2: "Step 2 of 5", 3: "Step 3 of 5", 4: "Step 4 of 5", 5: "Step 5 of 5" };
const EXTRA_REPLIES = [
  "That's a great question. <span class='dm-cite sl l-ep'>Ep</span> Based on past interactions I have context on that. Let me pull the relevant memory.",
  "<span class='dm-cite sl l-rf'>Rf</span> I've noticed a pattern here that's useful. <span class='dm-cite sl l-wk'>Wk</span> In our current session you've asked similar questions — here's what I know.",
  "<span class='dm-cite sl l-rag'>RAG</span> I found a relevant passage in the knowledge base that addresses this directly.",
];

function tagClass(tag: string): string {
  if (tag.includes("Ep")) return "l-ep";
  if (tag.includes("Rf")) return "l-rf";
  if (tag.includes("Wk") || tag.includes("Work")) return "l-wk";
  if (tag.includes("RAG")) return "l-rag";
  if (tag.includes("Wiki")) return "l-wiki";
  if (tag.includes("Graph")) return "l-gr";
  return "";
}

function initialsFromEmail(email: string): string {
  const local = email.split("@")[0] ?? email;
  const cleaned = local.replace(/[^a-zA-Z0-9]/g, "");
  if (cleaned.length < 2) return local.slice(0, 2).toUpperCase();
  return cleaned.slice(0, 2).toUpperCase();
}

function formatSize(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

export function WelcomeOnboarding({ user }: Props) {
  const router = useRouter();
  const [cur, setCur] = useState<number>(2);
  const [seg, setSeg] = useState<string | null>(null);
  const [uploaded, setUploaded] = useState<boolean>(false);
  const [creatingAgent, setCreatingAgent] = useState(false);
  const [createdAgentsBySeg, setCreatedAgentsBySeg] = useState<Record<string, string>>({});
  const [uploadType, setUploadType] = useState<"file" | "text" | null>(null);
  const [pasteText, setPasteText] = useState("");
  const [uploadPreviewVisible, setUploadPreviewVisible] = useState(false);
  const [uploadMeta, setUploadMeta] = useState({ icon: "📄", name: "document.pdf", size: "2.4 MB", note: "Processing · extracting segments and concepts. This may take a minute." });
  const [uploadStatusHtml, setUploadStatusHtml] = useState(
    `<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><circle cx="6" cy="6" r="4.5" stroke="#3b6d11" stroke-width="1.1"/><path d="M4 6l1.5 1.5L8 4" stroke="#3b6d11" stroke-width="1.1" stroke-linecap="round"/></svg> Ingesting…`,
  );
  const [upAnimKey, setUpAnimKey] = useState(0);
  const [demoMessages, setDemoMessages] = useState<{ role: "user" | "agent"; html: string; tags?: string[] }[]>([]);
  const [demoInput, setDemoInput] = useState("");
  const [showTyping, setShowTyping] = useState(false);
  const [demoIdx, setDemoIdx] = useState(0);
  const [toastText, setToastText] = useState<string | null>(null);
  const [toastKey, setToastKey] = useState(0);

  const selectedConfig = useMemo(() => (seg ? SEGS[seg] : null), [seg]);
  const avatar = initialsFromEmail(user.email);
  const userLabel = user.email.split("@")[0] ?? user.email;

  useEffect(() => {
    if (!toastText) return;
    const timer = window.setTimeout(() => setToastText(null), 2500);
    return () => window.clearTimeout(timer);
  }, [toastText, toastKey]);

  const toast = (msg: string) => {
    setToastText(msg);
    setToastKey((v) => v + 1);
  };

  const ensureAgentCreated = async (): Promise<boolean> => {
    if (!seg || !selectedConfig) return false;
    if (createdAgentsBySeg[seg]) return true;
    const token = getToken();
    if (!token) {
      toast("Auth token missing. Please log in again.");
      return false;
    }
    try {
      setCreatingAgent(true);
      const layerWeights: Record<string, number> = {};
      selectedConfig.layers.forEach((layer) => {
        const mt = layer.n.toLowerCase();
        if (mt.includes("rag")) layerWeights.rag = Number(layer.w) || 0;
        else if (mt.includes("wiki")) layerWeights.wiki = Number(layer.w) || 0;
        else if (mt.includes("episodic")) layerWeights.episodic = Number(layer.w) || 0;
        else if (mt.includes("working")) layerWeights.working = Number(layer.w) || 0;
        else if (mt.includes("graph")) layerWeights.graph = Number(layer.w) || 0;
        else if (mt.includes("reflective")) layerWeights.reflective = Number(layer.w) || 0;
      });

      const agentId = await createAgent(token, selectedConfig.agent, selectedConfig.desc, {
        merge_strategy: "weighted",
        layer_weights: layerWeights,
      });
      setCreatedAgentsBySeg((prev) => ({ ...prev, [seg]: agentId }));
      return true;
    } catch (error) {
      toast(error instanceof Error ? error.message : "Could not create agent");
      return false;
    } finally {
      setCreatingAgent(false);
    }
  };

  const goTo = (n: number) => {
    const run = async () => {
      if (n === 3) {
        if (!seg) return;
        const ok = await ensureAgentCreated();
        if (!ok) return;
      }
      setCur(n);
      window.scrollTo({ top: 0, behavior: "smooth" });
    };
    void run();
  };

  const pickSeg = (key: string) => {
    setSeg(key);
  };

  const renderTemplate = () => {
    if (!selectedConfig) return;
    const items: { role: "user" | "agent"; html: string; tags?: string[] }[] = [];
    selectedConfig.demoMsgs.forEach((m) => {
      items.push({ role: "user", html: m.u });
      items.push({ role: "agent", html: m.a, tags: m.tags });
    });
    setDemoMessages(items);
  };

  useEffect(() => {
    if (cur === 3) renderTemplate();
  }, [cur, seg]); // eslint-disable-line react-hooks/exhaustive-deps

  const sendDemo = () => {
    const txt = demoInput.trim();
    if (!txt) return;
    setDemoMessages((prev) => [...prev, { role: "user", html: txt }]);
    setDemoInput("");
    setShowTyping(true);
    window.setTimeout(() => {
      setShowTyping(false);
      const reply = EXTRA_REPLIES[demoIdx % EXTRA_REPLIES.length] ?? EXTRA_REPLIES[0];
      setDemoMessages((prev) => [...prev, { role: "agent", html: reply, tags: ["📍 Episodic"] }]);
      setDemoIdx((i) => i + 1);
    }, 1400);
  };

  const pickUpload = (type: "file" | "text") => {
    setUploadType(type);
  };

  const fakeUpload = (file: File | null) => {
    if (!file) return;
    const icon = file.name.endsWith(".pdf") ? "📄" : file.name.endsWith(".mp3") || file.name.endsWith(".mp4") ? "🎵" : "📝";
    setUploadMeta({
      icon,
      name: file.name,
      size: formatSize(file.size),
      note: "Processing · extracting segments and concepts…",
    });
    setUploadStatusHtml(
      `<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><circle cx="6" cy="6" r="4.5" stroke="#3b6d11" stroke-width="1.1"/></svg> Ingesting…`,
    );
    setUploadPreviewVisible(true);
    setUpAnimKey((v) => v + 1);
    window.setTimeout(() => {
      setUploadStatusHtml(
        `<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><circle cx="6" cy="6" r="4.5" stroke="#3b6d11" stroke-width="1.1"/><path d="M4 6l1.5 1.5L8 4" stroke="#3b6d11" stroke-width="1.1" stroke-linecap="round"/></svg> Indexed`,
      );
      setUploadMeta((prev) => ({ ...prev, note: "Done · your data is now in memory. You can upload more in Files." }));
      setUploaded(true);
    }, 3000);
  };

  const fakePasteIngest = () => {
    const txt = pasteText.trim();
    if (!txt) return;
    setUploadMeta({
      icon: "✍️",
      name: "Pasted text",
      size: `${txt.length} chars`,
      note: "Processing · extracting segments…",
    });
    setUploadStatusHtml(
      `<svg width="12" height="12" viewBox="0 0 12 12" fill="none"><circle cx="6" cy="6" r="4.5" stroke="#3b6d11" stroke-width="1.1"/></svg> Ingesting…`,
    );
    setUploadPreviewVisible(true);
    setUpAnimKey((v) => v + 1);
    setUploadType(null);
    setPasteText("");
    window.setTimeout(() => {
      setUploadStatusHtml("✓ Indexed");
      setUploadMeta((prev) => ({ ...prev, note: "Done · text stored in memory." }));
      setUploaded(true);
    }, 1800);
  };

  const copyConfig = async () => {
    if (!selectedConfig) return;
    const text = selectedConfig.config.replace(/<[^>]+>/g, "").trim();
    try {
      await navigator.clipboard.writeText(text);
      toast("Config copied");
    } catch {
      toast("Copy failed");
    }
  };

  const skipAll = () => {
    toast("Taking you to the dashboard…");
  };

  const stepClass = (i: number) => {
    if (i < cur) return "prog-step done";
    if (i === cur) return "prog-step active";
    return "prog-step";
  };

  return (
    <>
      <div className="layout">
        <div className="sidebar">
          <div className="logo">
            <div className="logo-icon">
              <svg width="16" height="16" viewBox="0 0 16 16" fill="none">
                <circle cx="4" cy="8" r="2" fill="white" opacity=".9" />
                <circle cx="12" cy="4" r="1.5" fill="white" opacity=".6" />
                <circle cx="12" cy="12" r="1.5" fill="white" opacity=".6" />
                <line x1="6" y1="8" x2="10.5" y2="4.5" stroke="white" strokeWidth=".8" opacity=".5" />
                <line x1="6" y1="8" x2="10.5" y2="11.5" stroke="white" strokeWidth=".8" opacity=".5" />
              </svg>
            </div>
            <span className="logo-name">Mnemoniqa</span>
          </div>
          <div className="nav">
            <span className="nav-item active">Overview</span>
            <span className="nav-item">Instances <span className="nav-badge">0</span></span>
            <span className="nav-item">Agents</span>
            <div className="nav-label">Data</div>
            <span className="nav-item">Files</span>
            <span className="nav-item">Tasks</span>
            <div className="nav-label">Developer</div>
            <span className="nav-item">API Keys</span>
            <span className="nav-item">API Docs</span>
            <span className="nav-item">MCP Connect</span>
            <span className="nav-item">Webhooks</span>
            <div className="nav-label">Account</div>
            <span className="nav-item">Billing</span>
            <span className="nav-item">Settings</span>
          </div>
          <div className="sidebar-footer">
            <div className="avatar">{avatar}</div>
            <div>
              <div style={{ fontSize: "12px", fontWeight: 500 }}>{userLabel}</div>
              <div style={{ fontSize: "11px", color: "var(--text3)" }}>Free plan</div>
            </div>
          </div>
        </div>

        <div className="main">
          <div className="welcome-banner">
            <div className="wb-dot" />
            <span><strong>Welcome preview</strong> — Superadmin-only; new accounts without instances see this automatically.</span>
            <span className="wb-skip" onClick={skipAll}>Skip to overview →</span>
          </div>

          <div className="progress-bar">
            <div className="prog-step done"><span className="ps-ico">✓</span><span>Signed up</span></div>
            <span className="prog-arrow">›</span>
            <div className={stepClass(2)}><span className="ps-ico">{cur > 2 ? "✓" : "2"}</span><span>Use case</span></div>
            <span className="prog-arrow">›</span>
            <div className={stepClass(3)}><span className="ps-ico">{cur > 3 ? "✓" : "3"}</span><span>See it work</span></div>
            <span className="prog-arrow">›</span>
            <div className={stepClass(4)}><span className="ps-ico">{cur > 4 ? "✓" : "4"}</span><span>Add your data</span></div>
            <span className="prog-arrow">›</span>
            <div className={stepClass(5)}><span className="ps-ico">5</span><span>Start building</span></div>
            <div className="prog-right">
              <span className="prog-counter">{STEP_LABELS[cur] ?? "Step 2 of 5"}</span>
              <div className="prog-track"><div className="prog-fill" style={{ width: STEP_WIDTHS[cur] ?? "20%" }} /></div>
            </div>
          </div>

          {cur === 2 ? (
            <div className="page">
              <div className="s2-wrap">
                <div style={{ textAlign: "center", marginBottom: "24px" }}>
                  <div style={{ fontSize: "28px", marginBottom: "10px" }}>👋</div>
                  <div className="onb-title">What are you building?</div>
                  <div className="onb-sub">We&apos;ll pick the right memory layers and pre-fill a demo so you can see real results immediately.<br />You can always change the setup later.</div>
                </div>

                <div className="seg-grid">
                  {[
                    ["game", "🎮", "Game / Interactive story", "NPCs that remember the player, dynamic dialogue, world state across sessions.", ["Episodic", "Working", "Reflective"]],
                    ["assistant", "🧠", "Personal assistant / Coach", "AI that grows with the user — preferences, history, goals, emotional patterns.", ["Core memory", "Episodic", "Reflective"]],
                    ["support", "🎧", "Customer support bot", "Knows your product, remembers each customer's history and past issues.", ["RAG", "Episodic", "Working"]],
                    ["knowledge", "📚", "Knowledge base / Docs bot", "Answer questions from your docs with citations. Concepts evolve as docs change.", ["RAG", "Wiki"]],
                    ["edtech", "🎓", "EdTech / Tutor agent", "Remembers what each student learned, where they struggled, adapts over time.", ["Episodic", "Reflective", "RAG"]],
                    ["sales", "💼", "Sales / CRM agent", "Every touchpoint remembered. Interests, objections, deal stage per contact.", ["Episodic", "Graph", "Working"]],
                    ["research", "🔬", "Research assistant", "Indexes papers, extracts concepts, finds connections across sources.", ["Wiki", "Graph", "RAG"]],
                    ["hr", "🤝", "HR / Onboarding bot", "Company policies + tracks each employee's onboarding progress and questions.", ["RAG", "Episodic", "Wiki"]],
                    ["custom", "⚙️", "Build from scratch", "I know what I need — let me configure memory types manually.", ["Custom layers"]],
                  ].map(([key, emoji, title, description, layers]) => (
                    <div key={String(key)} className={`seg-card ${seg === key ? "sel" : ""} ${key === "custom" ? "seg-custom" : ""}`} onClick={() => pickSeg(String(key))}>
                      <span className="sc-emoji">{emoji}</span>
                      <div className="sc-title">{title}</div>
                      <div className="sc-desc">{description}</div>
                      <div className="sc-layers">
                        {(layers as string[]).map((layer) => (
                          <span
                            key={layer}
                            className={`sl ${
                              layer === "RAG" ? "l-rag" :
                              layer === "Wiki" ? "l-wiki" :
                              layer === "Episodic" ? "l-ep" :
                              layer === "Working" || layer === "Core memory" ? "l-wk" :
                              layer === "Reflective" ? "l-rf" :
                              layer === "Graph" ? "l-gr" : ""
                            }`}
                            style={layer === "Custom layers" ? { background: "var(--bg3)", color: "var(--text3)" } : undefined}
                          >
                            {layer}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>

                <div className="onb-footer">
                  <span style={{ fontSize: "12px", color: "var(--text3)" }}>Not sure? Pick the closest one — everything is adjustable.</span>
                  <button className="btn btn-primary btn-lg" onClick={() => goTo(3)} disabled={!seg || creatingAgent}>
                    {creatingAgent ? "Creating agent…" : "Continue"}
                    <svg width="13" height="13" viewBox="0 0 12 12" fill="none"><path d="M2 6h8M7 3l3 3-3 3" stroke="white" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                  </button>
                </div>
              </div>
            </div>
          ) : null}

          {cur === 3 && selectedConfig ? (
            <div className="page">
              <div className="s3-wrap">
                <div>
                  <div className="tmpl-card">
                    <div className="tc-eyebrow">
                      Your agent · <span>{selectedConfig.name}</span>
                      <span className="badge b-demo">DEMO DATA</span>
                    </div>
                    <div className="tc-title">{selectedConfig.agent}</div>
                    <div className="tc-desc">{selectedConfig.desc}</div>

                    <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--text3)", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: "8px", marginTop: "4px" }}>Memory layers</div>
                    <div className="layers-list">
                      {selectedConfig.layers.map((layer) => (
                        <div className="li" key={layer.n}>
                          <div className="li-dot" style={{ background: layer.c }} />
                          <div className="li-name">{layer.n}</div>
                          <div className="li-role">{layer.r}</div>
                          <div className="li-w">weight: {layer.w}</div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="what-youll-do">
                    <div className="wyd-title">
                      <svg width="13" height="13" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.2" /><path d="M7 6v4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /><circle cx="7" cy="4.5" r=".7" fill="currentColor" /></svg>
                      What&apos;s included vs what you&apos;ll set up
                    </div>
                    <div className="wyd-row">
                      <span className="wyd-step done-step">✓ Done</span>
                      <div><div className="wyd-text">Agent created with pre-configured layers and weights</div><div className="wyd-sub">Optimised for your use case. You can tune weights later.</div></div>
                    </div>
                    <div className="wyd-row">
                      <span className="wyd-step done-step">✓ Done</span>
                      <div><div className="wyd-text">Demo data pre-loaded — try the chat →</div><div className="wyd-sub">Sample interactions so you see real responses immediately. Marked as DEMO, deletable any time.</div></div>
                    </div>
                    <div className="wyd-row">
                      <span className="wyd-step">Step 4</span>
                      <div><div className="wyd-text">Upload your own data</div><div className="wyd-sub">Files, docs, conversations — this is what makes the agent useful for your actual product.</div></div>
                    </div>
                    <div className="wyd-row">
                      <span className="wyd-step">You do</span>
                      <div><div className="wyd-text">{selectedConfig.youDo}</div><div className="wyd-sub">Takes ~15 min. Quickstart guide is ready for your use case.</div></div>
                    </div>
                  </div>

                  <div className="tmpl-card" style={{ padding: "14px 16px" }}>
                    <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--text3)", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: "8px" }}>Agent config (already applied)</div>
                    <div className="code-block">
                      <button className="cb-copy" onClick={copyConfig}>Copy</button>
                      <span dangerouslySetInnerHTML={{ __html: selectedConfig.config }} />
                    </div>
                    <div style={{ fontSize: "11px", color: "var(--text3)", marginTop: "6px" }}>This agent exists in your workspace. Layers and weights are adjustable in Settings → Agent.</div>
                  </div>

                  <div className="onb-footer">
                    <button className="btn btn-ghost" onClick={() => goTo(2)}>← Change use case</button>
                    <button className="btn btn-primary btn-lg" onClick={() => goTo(4)}>
                      Add my own data
                      <svg width="13" height="13" viewBox="0 0 12 12" fill="none"><path d="M2 6h8M7 3l3 3-3 3" stroke="white" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </button>
                  </div>
                </div>

                <div>
                  <div className="demo-panel">
                    <div className="dp-head">
                      <div className="dp-dot" />
                      <div className="dp-title">{selectedConfig.demoChar}</div>
                      <div className="dp-tag"><span className="badge b-demo">DEMO DATA</span></div>
                    </div>
                    <div className="dp-notice">
                      <svg width="13" height="13" viewBox="0 0 14 14" fill="none" style={{ flexShrink: 0, marginTop: "1px" }}><path d="M7 1.5L12.5 11H1.5L7 1.5z" stroke="#d97706" strokeWidth="1.1" strokeLinejoin="round" /><path d="M7 5.5v3" stroke="#d97706" strokeWidth="1.1" strokeLinecap="round" /><circle cx="7" cy="9.8" r=".7" fill="#d97706" /></svg>
                      <span>This demo uses <strong>sample data</strong>, not yours. Responses come from pre-loaded demo interactions. Doesn&apos;t use your token balance.</span>
                    </div>
                    <div className="dp-body">
                      {demoMessages.map((msg, idx) => (
                        <div className={`dm ${msg.role}`} key={`${msg.role}-${idx}`}>
                          {msg.role === "agent" ? <div className="dm-role">assistant</div> : null}
                          <div className="dm-bub" dangerouslySetInnerHTML={{ __html: msg.html }} />
                          {msg.tags?.length ? (
                            <div className="dm-tags">
                              {msg.tags.map((tag) => (
                                <span key={`${idx}-${tag}`} className={`dm-tag sl ${tagClass(tag)}`}>{tag}</span>
                              ))}
                            </div>
                          ) : null}
                        </div>
                      ))}
                      {showTyping ? (
                        <div className="dm agent">
                          <div className="dm-bub" style={{ color: "var(--text3)" }}>
                            <span style={{ display: "inline-flex", gap: "3px" }}>
                              <span style={{ animation: "blink .8s infinite", display: "inline-block" }}>●</span>
                              <span style={{ animation: "blink .8s .15s infinite", display: "inline-block" }}>●</span>
                              <span style={{ animation: "blink .8s .3s infinite", display: "inline-block" }}>●</span>
                            </span>
                          </div>
                        </div>
                      ) : null}
                    </div>
                    <div className="dp-input">
                      <input value={demoInput} onChange={(e) => setDemoInput(e.target.value)} placeholder="Ask something…" onKeyDown={(e) => e.key === "Enter" && sendDemo()} />
                      <button className="dp-send" onClick={sendDemo}>Send</button>
                    </div>
                  </div>
                  <div style={{ marginTop: "10px", fontSize: "11px", color: "var(--text3)", textAlign: "center", padding: "0 4px" }}>
                    Colored tags show which memory layer answered. <span className="sl l-ep">Ep</span> <span className="sl l-rf">Rf</span> <span className="sl l-wk">Wk</span> <span className="sl l-rag">RAG</span>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {cur === 4 ? (
            <div className="page">
              <div className="s4-wrap">
                <div style={{ textAlign: "center", marginBottom: "8px" }}>
                  <div style={{ fontSize: "26px", marginBottom: "10px" }}>📂</div>
                  <div className="onb-title">Add your data</div>
                  <div className="onb-sub">{selectedConfig?.s4sub ?? "Upload something real so the agent learns from your content — not the demo samples."}</div>
                </div>

                <div className="box box-amber">
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 1.5L12.5 11H1.5L7 1.5z" stroke="#d97706" strokeWidth="1.1" strokeLinejoin="round" /><path d="M7 5.5v3" stroke="#d97706" strokeWidth="1.1" strokeLinecap="round" /><circle cx="7" cy="9.8" r=".7" fill="#d97706" /></svg>
                  <div><strong>Demo data ≠ your data.</strong> The agent currently answers from pre-loaded samples. Upload your own files to make it useful for your actual product. Demo data is labelled <span className="badge b-demo" style={{ verticalAlign: "middle" }}>DEMO</span> everywhere and can be deleted in one click from Files.</div>
                </div>

                <div className="upload-options">
                  <div className={`uo-card ${uploadType === "file" ? "sel" : ""}`} onClick={() => pickUpload("file")}>
                    <div className="uo-icon">📄</div>
                    <div className="uo-title">Upload a file</div>
                    <div className="uo-desc">Docs, transcripts, notes — anything your agent should know about.</div>
                    <div className="uo-formats"><span className="fmt">PDF</span><span className="fmt">DOCX</span><span className="fmt">MD</span><span className="fmt">TXT</span><span className="fmt">MP3</span><span className="fmt">MP4</span></div>
                  </div>
                  <div className={`uo-card ${uploadType === "text" ? "sel" : ""}`} onClick={() => pickUpload("text")}>
                    <div className="uo-icon">✍️</div>
                    <div className="uo-title">Paste text directly</div>
                    <div className="uo-desc">Copy-paste a conversation, article, product description, or any text.</div>
                    <div className="uo-formats"><span className="fmt">Any plain text</span></div>
                  </div>
                </div>

                <div className={`drop-zone ${uploadType === "file" ? "show" : ""}`}>
                  <div className="dz-icon">📁</div>
                  <div className="dz-title">Drop a file here or click to browse</div>
                  <div className="dz-sub">Max 100 MB · PDF, DOCX, MD, TXT, MP3, MP4, JPG, PNG</div>
                  <label className="btn btn-ghost" style={{ marginTop: "12px" }}>
                    Browse files
                    <input type="file" style={{ display: "none" }} onChange={(e) => fakeUpload(e.target.files?.[0] ?? null)} />
                  </label>
                </div>

                {uploadType === "text" ? (
                  <div style={{ marginBottom: "12px" }}>
                    <textarea
                      style={{ width: "100%", height: "120px", border: "1px solid var(--border2)", borderRadius: "var(--r)", padding: "10px 12px", fontSize: "12px", fontFamily: "var(--font)", resize: "vertical", background: "var(--bg)" }}
                      placeholder="Paste your text here — a conversation log, product description, knowledge article…"
                      value={pasteText}
                      onChange={(e) => setPasteText(e.target.value)}
                    />
                    <div style={{ display: "flex", justifyContent: "flex-end", marginTop: "6px" }}>
                      <button className="btn btn-primary" onClick={fakePasteIngest}>Ingest this text</button>
                    </div>
                  </div>
                ) : null}

                {uploadPreviewVisible ? (
                  <div className="upload-preview" style={{ display: "block" }}>
                    <div className="up-row">
                      <span className="up-icon">{uploadMeta.icon}</span>
                      <span className="up-name">{uploadMeta.name}</span>
                      <span className="up-size">{uploadMeta.size}</span>
                      <span className="up-status" dangerouslySetInnerHTML={{ __html: uploadStatusHtml }} />
                    </div>
                    <div className="up-bar"><div key={upAnimKey} className="up-fill" /></div>
                    <div style={{ fontSize: "11px", color: "var(--text3)", marginTop: "6px" }}>{uploadMeta.note}</div>
                  </div>
                ) : null}

                <div className="box box-gray" style={{ marginTop: "4px" }}>
                  <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><circle cx="7" cy="7" r="5.5" stroke="currentColor" strokeWidth="1.2" /><path d="M7 6v4" stroke="currentColor" strokeWidth="1.2" strokeLinecap="round" /><circle cx="7" cy="4.5" r=".7" fill="currentColor" /></svg>
                  <div>You can add more files later in <strong>Files</strong>. Large datasets (100+ files) are best ingested via API or bulk upload — the docs have a quickstart for that.</div>
                </div>

                <div className="onb-footer">
                  <button className="btn btn-ghost" onClick={() => goTo(3)}>← Back</button>
                  <div style={{ display: "flex", gap: "8px" }}>
                    <button className="btn btn-ghost" onClick={() => goTo(5)}>{uploaded ? "Done, go to dashboard" : "Skip for now — use demo data"}</button>
                    <button className="btn btn-primary btn-lg" onClick={() => goTo(5)} disabled={!uploaded}>
                      Done, let&apos;s go
                      <svg width="13" height="13" viewBox="0 0 12 12" fill="none"><path d="M2 6h8M7 3l3 3-3 3" stroke="white" strokeWidth="1.3" strokeLinecap="round" strokeLinejoin="round" /></svg>
                    </button>
                  </div>
                </div>
              </div>
            </div>
          ) : null}

          {cur === 5 && selectedConfig ? (
            <div className="page">
              <div className="s5-wrap">
                <div className="done-hero">
                  <div className="done-icon">{uploaded ? "🚀" : "🎉"}</div>
                  <div className="done-title">{uploaded ? "Ready to ship" : "Your agent is ready"}</div>
                  <div className="done-desc" dangerouslySetInnerHTML={{ __html: uploaded ? `<strong>${selectedConfig.agent}</strong> has your data ingested and is ready to query. Connect via API or MCP and you're live.` : `A <strong>${selectedConfig.agent}</strong> is live in your workspace with ${selectedConfig.layers.length} memory layers. The demo data is labelled — replace it with your own as you go.` }} />
                </div>

                <div className="state-card">
                  <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--text3)", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: "10px" }}>Your workspace right now</div>
                  <div className="state-row"><span className="state-label">Agent</span><span className="state-val">{selectedConfig.agent}</span><span className="badge b-yours" style={{ marginLeft: "8px" }}>Created</span></div>
                  <div className="state-row"><span className="state-label">Memory layers</span><span className="state-val">{selectedConfig.layers.map((layer) => layer.n).join(" · ")}</span></div>
                  <div className="state-row"><span className="state-label">Data in memory</span><span className="state-val">{uploaded ? "Demo data + your upload" : "Demo samples"}</span><span className="badge b-demo" style={{ marginLeft: "8px" }}>{uploaded ? "MIXED" : "DEMO"}</span></div>
                  <div className="state-row"><span className="state-label">Token balance</span><span className="state-val">9.7M · Free plan</span></div>
                  <div className="state-row" style={{ borderBottom: "none" }}><span className="state-label">What&apos;s left to do</span><span style={{ fontSize: "12px", color: "#854f0b", fontWeight: 500 }}>{uploaded ? "Connect to your app" : "Upload your data + connect to your app"}</span></div>
                </div>

                {!uploaded ? (
                  <div className="box box-amber">
                    <svg width="14" height="14" viewBox="0 0 14 14" fill="none"><path d="M7 1.5L12.5 11H1.5L7 1.5z" stroke="#d97706" strokeWidth="1.1" strokeLinejoin="round" /><path d="M7 5.5v3" stroke="#d97706" strokeWidth="1.1" strokeLinecap="round" /><circle cx="7" cy="9.8" r=".7" fill="#d97706" /></svg>
                    <div><strong>Demo data is still active.</strong> Your agent will answer from sample data until you replace it. Go to <strong>Files</strong> to upload your content, or delete demo data from there. This warning disappears once your real data is ingested.</div>
                  </div>
                ) : null}

                <div style={{ fontSize: "11px", fontWeight: 600, color: "var(--text3)", textTransform: "uppercase", letterSpacing: ".05em", marginBottom: "10px" }}>What to do next</div>
                <div className="next-steps">
                  <div className="ns-card primary-next" onClick={() => toast("Opening Files…")}><div className="ns-icon">📂</div><div className="ns-title">Upload your data</div><div className="ns-desc">Replace demo samples with real content. Your agent becomes useful from the first file.</div></div>
                  <div className="ns-card" onClick={() => toast("Opening API Keys…")}><div className="ns-icon">🔑</div><div className="ns-title">Get your API key</div><div className="ns-desc">Copy your key and make the first real query in minutes.</div></div>
                  <div className="ns-card" onClick={() => toast("Opening MCP Connect…")}><div className="ns-icon">⚡</div><div className="ns-title">Connect to Cursor / Claude</div><div className="ns-desc">One config line — your AI tools gain memory.</div></div>
                  <div className="ns-card" onClick={() => toast("Opening Playground…")}><div className="ns-icon">🧪</div><div className="ns-title">Try in Playground</div><div className="ns-desc">Query your agent interactively before writing any code.</div></div>
                </div>

                <Link
                  href={seg && createdAgentsBySeg[seg] ? `/agents/${createdAgentsBySeg[seg]}` : "/"}
                  className="btn btn-primary btn-lg"
                  style={{ width: "100%", justifyContent: "center", marginTop: "4px" }}
                  onClick={(e) => {
                    if (seg && createdAgentsBySeg[seg]) {
                      e.preventDefault();
                      router.push(`/agents/${createdAgentsBySeg[seg]}`);
                    }
                  }}
                >
                  Go to dashboard →
                </Link>
                <div style={{ marginTop: "10px", fontSize: "11px", color: "var(--text3)", textAlign: "center" }}>
                  The DEMO badge will disappear from your instances once you replace demo data with your own.
                </div>
              </div>
            </div>
          ) : null}
        </div>
      </div>

      {toastText ? (
        <div style={{ position: "fixed", bottom: "22px", right: "22px", background: "#1a1a1a", color: "#fff", padding: "9px 16px", borderRadius: "8px", fontSize: "12px", zIndex: 200, boxShadow: "0 4px 14px rgba(0,0,0,.18)" }}>
          {toastText}
        </div>
      ) : null}

      <style jsx global>{`
        *{box-sizing:border-box;margin:0;padding:0}
        :root{
          --bg:#fff;--bg2:#f8f8f7;--bg3:#f3f2ef;
          --text:#1a1a1a;--text2:#5f5e5a;--text3:#888780;
          --border:#e8e7e3;--border2:#d3d1c7;
          --r:8px;--rl:12px;
          --font:-apple-system,BlinkMacSystemFont,'Segoe UI',sans-serif;
          --mono:'SF Mono','Fira Mono',monospace;
        }
        body{font-family:var(--font);font-size:13px;background:var(--bg3);color:var(--text);min-height:100vh}
        .layout{display:flex;min-height:100vh}
        .sidebar{width:220px;flex-shrink:0;background:var(--bg);border-right:1px solid var(--border);display:flex;flex-direction:column;position:fixed;top:0;left:0;height:100vh;z-index:20}
        .logo{padding:20px 20px 16px;border-bottom:1px solid var(--border);display:flex;align-items:center;gap:8px}
        .logo-icon{width:28px;height:28px;background:#1a1a1a;border-radius:6px;display:flex;align-items:center;justify-content:center;flex-shrink:0}
        .logo-name{font-size:14px;font-weight:500}
        .nav{flex:1;padding:12px 8px;overflow-y:auto}
        .nav-label{font-size:10px;font-weight:500;color:var(--text3);letter-spacing:.08em;text-transform:uppercase;padding:10px 12px 4px}
        .nav-item{display:flex;align-items:center;gap:8px;padding:7px 12px;border-radius:var(--r);font-size:13px;color:var(--text2);cursor:pointer}
        .nav-item:hover{background:var(--bg2);color:var(--text)}
        .nav-item.active{background:var(--bg2);color:var(--text);font-weight:500}
        .nav-badge{margin-left:auto;font-size:10px;background:#e6f1fb;color:#185fa5;padding:2px 6px;border-radius:10px;font-weight:500}
        .sidebar-footer{padding:12px 16px 16px;border-top:1px solid var(--border);display:flex;align-items:center;gap:8px}
        .avatar{width:28px;height:28px;border-radius:50%;background:#1a1a1a;display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;color:#fff;flex-shrink:0}
        .main{margin-left:220px;flex:1;display:flex;flex-direction:column;min-height:100vh}
        .welcome-banner{background:#1a1a1a;color:#fff;padding:8px 24px;font-size:12px;display:flex;align-items:center;gap:8px}
        .wb-dot{width:6px;height:6px;border-radius:50%;background:#639922;flex-shrink:0}
        .wb-skip{margin-left:auto;font-size:11px;color:rgba(255,255,255,.5);cursor:pointer;text-decoration:underline}
        .wb-skip:hover{color:rgba(255,255,255,.8)}
        .progress-bar{background:var(--bg);border-bottom:1px solid var(--border);padding:0 24px;height:48px;display:flex;align-items:center;gap:0;position:sticky;top:0;z-index:10}
        .prog-step{display:flex;align-items:center;gap:6px;font-size:12px;padding:0 14px;height:100%;border-bottom:2px solid transparent;cursor:pointer;color:var(--text3);white-space:nowrap}
        .prog-step:first-child{padding-left:0}
        .prog-step.done{color:var(--text2)}
        .prog-step.done .ps-ico{background:#eaf3de;border-color:#c0dd97;color:#3b6d11}
        .prog-step.active{color:var(--text);border-bottom-color:#1a1a1a;font-weight:500}
        .prog-step.active .ps-ico{background:#1a1a1a;border-color:#1a1a1a;color:#fff}
        .ps-ico{width:20px;height:20px;border-radius:50%;border:1.5px solid var(--border2);display:flex;align-items:center;justify-content:center;font-size:10px;font-weight:600;flex-shrink:0;transition:all .2s}
        .prog-arrow{color:var(--border2);font-size:13px;padding:0 2px}
        .prog-right{margin-left:auto;display:flex;align-items:center;gap:10px}
        .prog-counter{font-size:11px;color:var(--text3);white-space:nowrap}
        .prog-track{width:100px;height:4px;background:var(--bg3);border-radius:2px;overflow:hidden}
        .prog-fill{height:100%;background:#1a1a1a;border-radius:2px;transition:width .35s}
        .btn{display:inline-flex;align-items:center;gap:6px;padding:8px 18px;border-radius:var(--r);font-size:13px;font-weight:500;cursor:pointer;font-family:var(--font);border:none;transition:opacity .12s,background .12s}
        .btn-primary{background:#1a1a1a;color:#fff}.btn-primary:hover{opacity:.85}
        .btn-ghost{background:var(--bg);border:1px solid var(--border2);color:var(--text2)}.btn-ghost:hover{background:var(--bg2)}
        .btn-lg{padding:10px 26px;font-size:14px}
        .btn:disabled{opacity:.35;cursor:default;pointer-events:none}
        .page{flex:1;padding:32px 28px 60px}
        .onb-footer{display:flex;align-items:center;justify-content:space-between;margin-top:28px;padding-top:20px;border-top:1px solid var(--border)}
        .box{display:flex;gap:9px;padding:11px 14px;border-radius:var(--r);font-size:12px;line-height:1.55;margin-bottom:14px}
        .box svg{flex-shrink:0;margin-top:1px}
        .box-blue{background:#f0f4fb;border:1px solid #c8d8f0;color:#1d3a6b}
        .box-amber{background:#fffbeb;border:1px solid #fde68a;color:#92400e}
        .box-green{background:#f0fdf4;border:1px solid #bbf7d0;color:#14532d}
        .box-gray{background:var(--bg2);border:1px solid var(--border);color:var(--text2)}
        .badge{display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:600;padding:2px 7px;border-radius:4px}
        .b-demo{background:#faeeda;color:#854f0b;border:1px solid #f5ce88}
        .b-yours{background:#eaf3de;color:#3b6d11;border:1px solid #c0dd97}
        .s2-wrap{max-width:780px;margin:0 auto}
        .onb-title{font-size:24px;font-weight:500;letter-spacing:-.03em;margin-bottom:6px;text-align:center}
        .onb-sub{font-size:14px;color:var(--text3);text-align:center;margin-bottom:28px;line-height:1.5}
        .seg-grid{display:grid;grid-template-columns:repeat(3,1fr);gap:10px;margin-bottom:16px}
        .seg-card{border:1.5px solid var(--border);border-radius:var(--rl);padding:16px;cursor:pointer;transition:all .14s;background:var(--bg);position:relative}
        .seg-card:hover{border-color:var(--border2);transform:translateY(-1px)}
        .seg-card.sel{border-color:#1a1a1a}
        .seg-card.sel::after{content:'✓';position:absolute;top:10px;right:12px;width:18px;height:18px;background:#1a1a1a;color:#fff;border-radius:50%;font-size:10px;font-weight:700;display:flex;align-items:center;justify-content:center;line-height:18px;text-align:center}
        .sc-emoji{font-size:22px;margin-bottom:9px;display:block}
        .sc-title{font-size:13px;font-weight:500;margin-bottom:4px}
        .sc-desc{font-size:11px;color:var(--text3);line-height:1.45;margin-bottom:8px}
        .sc-layers{display:flex;flex-wrap:wrap;gap:3px}
        .sl{font-size:9px;font-weight:600;padding:2px 6px;border-radius:3px}
        .l-rag{background:#e6f1fb;color:#185fa5}.l-wiki{background:#eeedfe;color:#534ab7}.l-ep{background:#eaf3de;color:#3b6d11}.l-wk{background:#faeeda;color:#854f0b}.l-rf{background:#fbeaf0;color:#993556}.l-gr{background:#faece7;color:#993c1d}
        .seg-custom{border-style:dashed}
        .s3-wrap{max-width:980px;margin:0 auto;display:grid;grid-template-columns:1fr 340px;gap:16px}
        .tmpl-card{background:var(--bg);border:1px solid var(--border);border-radius:var(--rl);padding:18px 20px;margin-bottom:12px}
        .tc-eyebrow{font-size:10px;font-weight:600;text-transform:uppercase;letter-spacing:.06em;color:var(--text3);margin-bottom:12px;display:flex;align-items:center;gap:8px}
        .tc-title{font-size:18px;font-weight:500;letter-spacing:-.02em;margin-bottom:6px}
        .tc-desc{font-size:13px;color:var(--text2);line-height:1.55;margin-bottom:14px}
        .layers-list{display:flex;flex-direction:column;gap:6px;margin-bottom:14px}
        .li{display:flex;align-items:center;gap:10px;padding:9px 12px;background:var(--bg2);border-radius:var(--r);border:1px solid var(--border)}
        .li-dot{width:8px;height:8px;border-radius:50%;flex-shrink:0}
        .li-name{font-size:12px;font-weight:500;width:110px;flex-shrink:0}
        .li-role{font-size:11px;color:var(--text3);flex:1}
        .li-w{font-size:10px;font-family:var(--mono);color:var(--text3);background:var(--bg3);padding:2px 6px;border-radius:3px;flex-shrink:0}
        .what-youll-do{background:var(--bg2);border:1px solid var(--border);border-radius:var(--r);padding:14px 16px;margin-bottom:12px}
        .wyd-title{font-size:11px;font-weight:600;color:var(--text2);margin-bottom:8px;display:flex;align-items:center;gap:6px}
        .wyd-row{display:flex;align-items:flex-start;gap:8px;padding:5px 0;font-size:12px;border-bottom:1px solid var(--border)}
        .wyd-row:last-child{border-bottom:none;padding-bottom:0}
        .wyd-step{font-size:10px;font-weight:600;background:#1a1a1a;color:#fff;padding:2px 6px;border-radius:3px;flex-shrink:0;margin-top:1px}
        .wyd-step.done-step{background:#eaf3de;color:#3b6d11}
        .wyd-text{color:var(--text2);line-height:1.45}
        .wyd-sub{font-size:11px;color:var(--text3);margin-top:1px}
        .s4-wrap{max-width:760px;margin:0 auto}
        .upload-options{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-bottom:16px}
        .uo-card{border:1.5px solid var(--border);border-radius:var(--rl);padding:18px;cursor:pointer;transition:all .14s;background:var(--bg)}
        .uo-card:hover{border-color:var(--border2)}
        .uo-card.sel{border-color:#1a1a1a}
        .uo-icon{font-size:24px;margin-bottom:10px}
        .uo-title{font-size:14px;font-weight:500;margin-bottom:4px}
        .uo-desc{font-size:12px;color:var(--text3);line-height:1.5;margin-bottom:10px}
        .uo-formats{display:flex;flex-wrap:wrap;gap:4px}
        .fmt{font-size:10px;font-weight:500;padding:2px 6px;border-radius:3px;background:var(--bg2);border:1px solid var(--border);color:var(--text2)}
        .drop-zone{border:2px dashed var(--border2);border-radius:var(--r);padding:24px;text-align:center;cursor:pointer;display:none;margin-bottom:12px;transition:all .14s}
        .drop-zone.show{display:block}
        .drop-zone:hover{border-color:#888;background:var(--bg2)}
        .dz-icon{font-size:28px;margin-bottom:8px}.dz-title{font-size:13px;font-weight:500;margin-bottom:4px}.dz-sub{font-size:11px;color:var(--text3)}
        .upload-preview{background:var(--bg);border:1px solid var(--border);border-radius:var(--r);padding:10px 14px;display:none;margin-bottom:12px}
        .up-row{display:flex;align-items:center;gap:10px;font-size:12px}
        .up-icon{font-size:18px}.up-name{font-weight:500;flex:1}.up-size{color:var(--text3);font-family:var(--mono);font-size:11px}
        .up-status{font-size:11px;color:#3b6d11;display:flex;align-items:center;gap:4px}
        .up-bar{height:3px;background:var(--bg3);border-radius:2px;margin-top:6px;overflow:hidden}
        .up-fill{height:100%;background:#1a1a1a;border-radius:2px;animation:prog 2.5s ease-out forwards}
        @keyframes prog{from{width:0}to{width:100%}}
        .s5-wrap{max-width:660px;margin:0 auto}
        .done-hero{text-align:center;margin-bottom:28px}
        .done-icon{font-size:36px;margin-bottom:12px}.done-title{font-size:24px;font-weight:500;letter-spacing:-.02em;margin-bottom:6px}.done-desc{font-size:14px;color:var(--text3);line-height:1.55}
        .state-card{background:var(--bg);border:1px solid var(--border);border-radius:var(--rl);padding:16px 18px;margin-bottom:14px}
        .state-row{display:flex;align-items:center;gap:10px;padding:7px 0;border-bottom:1px solid var(--border);font-size:12px}
        .state-row:last-child{border-bottom:none;padding-bottom:0}.state-label{color:var(--text2);flex:1}.state-val{font-weight:500;font-family:var(--mono);color:var(--text)}
        .next-steps{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin-bottom:20px}
        .ns-card{background:var(--bg);border:1px solid var(--border);border-radius:var(--r);padding:14px;cursor:pointer;transition:border-color .12s;position:relative}
        .ns-card:hover{border-color:var(--border2)}
        .ns-card.primary-next{border-color:#1a1a1a}
        .ns-card.primary-next::before{content:'Start here';position:absolute;top:-1px;right:12px;background:#1a1a1a;color:#fff;font-size:9px;font-weight:700;padding:2px 7px;border-radius:0 0 4px 4px}
        .ns-icon{font-size:20px;margin-bottom:7px}.ns-title{font-size:12px;font-weight:600;margin-bottom:3px}.ns-desc{font-size:11px;color:var(--text3);line-height:1.4}
        .demo-panel{background:var(--bg);border:1px solid var(--border);border-radius:var(--rl);overflow:hidden;position:sticky;top:64px}
        .dp-head{padding:11px 14px;border-bottom:1px solid var(--border);background:var(--bg2);display:flex;align-items:center;gap:8px}
        .dp-dot{width:7px;height:7px;border-radius:50%;background:#639922}
        .dp-title{font-size:12px;font-weight:500}.dp-tag{margin-left:auto}
        .dp-body{padding:12px;max-height:340px;overflow-y:auto;display:flex;flex-direction:column;gap:8px}
        .dm{display:flex;flex-direction:column;gap:3px}.dm.user{align-items:flex-end}.dm.agent{align-items:flex-start}
        .dm-role{font-size:9px;font-weight:600;text-transform:uppercase;letter-spacing:.05em;color:var(--text3);padding:0 2px}
        .dm-bub{padding:8px 11px;border-radius:9px;font-size:12px;line-height:1.55;max-width:94%}
        .dm.user .dm-bub{background:#1a1a1a;color:#fff;border-radius:9px 9px 2px 9px}
        .dm.agent .dm-bub{background:var(--bg2);border:1px solid var(--border);border-radius:9px 9px 9px 2px;color:var(--text)}
        .dm-cite{display:inline;font-size:9px;font-weight:700;padding:1px 4px;border-radius:2px;vertical-align:middle;margin:0 1px;cursor:pointer}
        .dm-tags{display:flex;flex-wrap:wrap;gap:3px;margin-top:3px}
        .dm-tag{font-size:9px;font-weight:500;padding:1px 6px;border-radius:8px;display:inline-flex;align-items:center;gap:2px}
        .dp-notice{padding:8px 12px;background:#fffbeb;border-top:1px solid #fde68a;font-size:11px;color:#92400e;display:flex;align-items:flex-start;gap:6px}
        .dp-input{border-top:1px solid var(--border);padding:9px 12px;display:flex;gap:7px}
        .dp-input input{flex:1;border:1px solid var(--border2);border-radius:6px;padding:6px 9px;font-size:12px;font-family:var(--font);background:var(--bg2)}
        .dp-input input:focus{outline:none;border-color:#888;background:var(--bg)}
        .dp-send{background:#1a1a1a;color:#fff;border:none;border-radius:6px;padding:6px 12px;font-size:11px;font-weight:500;cursor:pointer}
        .dp-send:hover{opacity:.85}
        .code-block{background:var(--bg3);border:1px solid var(--border);border-radius:var(--r);padding:12px;font-size:11px;font-family:var(--mono);color:var(--text2);line-height:1.7;overflow-x:auto;white-space:pre;position:relative}
        .cb-copy{position:absolute;top:7px;right:8px;font-size:10px;color:var(--text3);cursor:pointer;padding:3px 7px;border:1px solid var(--border);border-radius:4px;background:var(--bg)}
        .cb-copy:hover{background:var(--bg2);color:var(--text)}
        .ck{color:#534ab7}.cs{color:#3b6d11}.cn{color:#993c1d}.cc{color:#888780}
        ::-webkit-scrollbar{width:5px}::-webkit-scrollbar-track{background:transparent}::-webkit-scrollbar-thumb{background:var(--border2);border-radius:3px}
        @keyframes blink{0%,60%,100%{transform:translateY(0)}30%{transform:translateY(-3px)}}
      `}</style>
    </>
  );
}
