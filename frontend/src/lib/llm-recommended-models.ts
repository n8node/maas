/**
 * Picks OpenRouter / OpenAI-compatible model IDs from a provider catalog.
 * Preference lists follow platform guidance: cheap + low reasoning for extraction/triage,
 * capable models for synthesis, gardener refactor, and reflective; 1536-dim-friendly embeddings.
 */

const CHAT_PREFS = [
  "openai/gpt-4o-mini",
  "openai/gpt-4.1-mini",
  "google/gemini-2.0-flash-001",
  "google/gemini-2.5-flash",
  "anthropic/claude-3.5-haiku",
];

const EMBEDDING_PREFS = [
  "openai/text-embedding-3-small",
  "openai/text-embedding-3-large",
  "openai/text-embedding-ada-002",
];

/** SGR / extraction — fast, constrained decoding friendly */
const EXTRACTION_PREFS = [
  "google/gemini-2.5-flash",
  "google/gemini-2.0-flash-001",
  "google/gemini-flash-1.5",
  "openai/gpt-4o-mini",
  "anthropic/claude-3.5-haiku",
];

/** Phase 0 triage — cheap batch proposals */
const GARDENER_TRIAGE_PREFS = [
  "google/gemini-2.5-flash",
  "google/gemini-2.0-flash-001",
  "openai/gpt-4o-mini",
  "anthropic/claude-3.5-haiku",
];

/** Phase 1 refactor / heavy reasoning */
const SMART_PREFS = [
  "anthropic/claude-sonnet-4",
  "anthropic/claude-3.5-sonnet",
  "openai/gpt-4o",
  "openai/gpt-4.1",
  "google/gemini-2.5-pro-preview",
];

/**
 * BYOK stores a single gardener_model used for both triage and refactor — prefer a capable model.
 */
const GARDENER_UNIFIED_PREFS = SMART_PREFS;

const AUDIO_PREFS = ["openai/whisper-1", "openai/whisper-large-v3-turbo", "google/gemini-2.0-flash-001"];

const VISION_PREFS = ["openai/gpt-4o", "google/gemini-2.0-flash-001", "google/gemini-2.5-flash", "anthropic/claude-sonnet-4"];

function pickPreferred(preferences: string[], catalog: string[]): string | null {
  if (!catalog.length) return null;
  const set = new Set(catalog);
  for (const p of preferences) {
    if (set.has(p)) return p;
  }
  for (const p of preferences) {
    const matches = catalog.filter((id) => id === p || id.startsWith(`${p}-`) || id.startsWith(`${p}:`));
    if (matches.length) {
      matches.sort((a, b) => a.length - b.length);
      return matches[0] ?? null;
    }
  }
  return null;
}

export type RecommendedPlatformModels = Partial<{
  chat_model: string;
  embedding_model: string;
  extraction_model: string;
  gardener_triage_model: string;
  gardener_refactor_model: string;
  compilation_model: string;
  reflective_model: string;
  audio_model: string;
  vision_model: string;
}>;

export function resolveRecommendedPlatformModels(catalog: string[]): RecommendedPlatformModels {
  const pick = (prefs: string[]) => pickPreferred(prefs, catalog);
  const out: RecommendedPlatformModels = {};
  const chat = pick(CHAT_PREFS);
  const emb = pick(EMBEDDING_PREFS);
  const ext = pick(EXTRACTION_PREFS);
  const gt = pick(GARDENER_TRIAGE_PREFS);
  const smart = pick(SMART_PREFS);
  const audio = pick(AUDIO_PREFS);
  const vision = pick(VISION_PREFS);
  if (chat) out.chat_model = chat;
  if (emb) out.embedding_model = emb;
  if (ext) out.extraction_model = ext;
  if (gt) out.gardener_triage_model = gt;
  if (smart) {
    out.gardener_refactor_model = smart;
    out.compilation_model = smart;
    out.reflective_model = smart;
  }
  if (audio) out.audio_model = audio;
  if (vision) out.vision_model = vision;
  return out;
}

export type RecommendedUserBYOKModels = Partial<{
  chat_model: string;
  embedding_model: string;
  extraction_model: string;
  gardener_model: string;
  compilation_model: string;
  reflective_model: string;
  audio_model: string;
  vision_model: string;
}>;

export function resolveRecommendedUserBYOKModels(catalog: string[]): RecommendedUserBYOKModels {
  const pick = (prefs: string[]) => pickPreferred(prefs, catalog);
  const out: RecommendedUserBYOKModels = {};
  const chat = pick(CHAT_PREFS);
  const emb = pick(EMBEDDING_PREFS);
  const ext = pick(EXTRACTION_PREFS);
  const gUnified = pick(GARDENER_UNIFIED_PREFS);
  const smart = pick(SMART_PREFS);
  const audio = pick(AUDIO_PREFS);
  const vision = pick(VISION_PREFS);
  if (chat) out.chat_model = chat;
  if (emb) out.embedding_model = emb;
  if (ext) out.extraction_model = ext;
  if (gUnified) out.gardener_model = gUnified;
  if (smart) {
    out.compilation_model = smart;
    out.reflective_model = smart;
  }
  if (audio) out.audio_model = audio;
  if (vision) out.vision_model = vision;
  return out;
}

export function countDefined<T extends Record<string, unknown>>(obj: T): number {
  return Object.values(obj).filter((v) => v != null && String(v).length > 0).length;
}
