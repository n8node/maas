/** Mirrors backend/internal/memory/extract_file.go SupportedIngestExtensions */
export const INGEST_EXTENSIONS = [
  "txt",
  "md",
  "markdown",
  "csv",
  "log",
  "tsv",
  "json",
  "html",
  "htm",
  "docx",
  "doc",
  "pdf",
  "pptx",
  "ppt",
  "xlsx",
  "xls",
  "mp3",
  "mpga",
  "mpeg",
  "mp4",
  "m4a",
  "wav",
  "webm",
  "ogg",
  "oga",
  "flac",
  "aac",
] as const;

export const INGEST_ACCEPT = INGEST_EXTENSIONS.map((ext) => `.${ext}`).join(",");

export const INGEST_EXT_ALLOWED = new Set<string>(INGEST_EXTENSIONS);

export const INGEST_FORMATS_SUMMARY =
  "Text, Markdown, HTML, Office (.docx, .doc, .pptx, .ppt, .xlsx, .xls), PDF, and audio (mp3, wav, m4a, …). Legacy .doc and scanned PDFs use server vision/extraction models; audio uses the server audio model — configure both in Superadmin → Platform LLM.";

export function ingestFileClientGate(filename: string): { ok: true } | { ok: false; reason: string } {
  const parts = filename.split(".");
  const ext = parts.length > 1 ? (parts[parts.length - 1] ?? "").toLowerCase() : "";
  if (!ext) {
    return { ok: true };
  }
  if (INGEST_EXT_ALLOWED.has(ext)) {
    return { ok: true };
  }
  return { ok: false, reason: `Unsupported type .${ext} for file ingest.` };
}
