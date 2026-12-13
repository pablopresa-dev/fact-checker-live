import type { PublicConfig } from "@fcl/shared";

function num(name: string, fallback: number): number {
  const v = process.env[name];
  if (v === undefined || v === "") return fallback;
  const n = Number(v);
  if (!Number.isFinite(n)) throw new Error(`${name} must be a number, got "${v}"`);
  return n;
}

function str(name: string, fallback: string): string {
  const v = process.env[name];
  return v === undefined || v === "" ? fallback : v;
}

export const config = {
  apiKey: process.env.GEMINI_API_KEY ?? "",
  port: num("PORT", 8787),
  host: str("HOST", "127.0.0.1"),
  transcribeModel: str("TRANSCRIBE_MODEL", "gemini-transcribe-live-1"),
  detectorModel: str("DETECTOR_MODEL", "gemini-3.5-flash-lite"),
  /** Thinking level for the detector: minimal, low, medium or high. */
  detectorThinking: str("DETECTOR_THINKING", "minimal").toLowerCase(),
  /** claims: the model lists the claims. sentences: the code splits sentences and the model judges each one. */
  detectorStyle: str("DETECTOR_STYLE", "sentences") as "claims" | "sentences",
  /** A claim waiting for a free verification slot is dropped after this long: late cards stop being useful. */
  verifyBacklogMs: num("VERIFY_BACKLOG_MS", 90_000),
  verifierModel: str("VERIFIER_MODEL", "gemini-3.8-flash"),
  /** Model that reads Wikipedia extracts in the free fallback. */
  readerModel: str("READER_MODEL", "gemini-3.5-flash-lite"),
  /** google: Gemini + Google Search grounding (needs billing). wikipedia: free fallback. auto: google, falling back to wikipedia. */
  verifier: str("VERIFIER", "auto") as "google" | "wikipedia" | "auto",
  /** Empty = automatic language detection (88 languages, code-switching). */
  languageCodes: str("LANGUAGE_CODES", "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  /** Detector score needed to verify a claim in the background. */
  detectThreshold: num("DETECT_THRESHOLD", 0.55),
  /** Detector score used when the button is pressed (more permissive). */
  buttonThreshold: num("BUTTON_THRESHOLD", 0.35),
  /** Long-run rate of automatic checks. Each one is a paid Google Search grounding call. */
  maxVerifyPerMin: num("MAX_VERIFY_PER_MIN", 6),
  /** Checks a quiet stretch can save up for a burst. The rate stays MAX_VERIFY_PER_MIN over any long stretch. */
  verifyBurst: num("VERIFY_BURST", 12),
  maxVerifyPerSession: num("MAX_VERIFY_PER_SESSION", 150),
  /** Context window (ms of transcript) sent to the detector. */
  contextMs: num("CONTEXT_MS", 60_000),
  /** An interim hypothesis unchanged for this long triggers a speculative detection. */
  interimStableMs: num("INTERIM_STABLE_MS", 700),
  customVocabulary: str("CUSTOM_VOCABULARY", "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};

export function publicConfig(): PublicConfig {
  return {
    transcribeModel: config.transcribeModel,
    detectorModel: config.detectorModel,
    verifierModel: config.verifierModel,
    verifier: config.verifier,
    languageCodes: config.languageCodes,
    maxVerifyPerMin: config.maxVerifyPerMin,
  };
}
