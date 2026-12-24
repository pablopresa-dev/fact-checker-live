import type { PublicConfig, VerifierEngine } from "@fcl/shared";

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

/** A switch: on/true/1 or off/false/0. */
function flag(name: string, fallback: boolean): boolean {
  const v = str(name, "").trim().toLowerCase();
  if (v === "") return fallback;
  if (["on", "true", "1", "yes", "si"].includes(v)) return true;
  if (["off", "false", "0", "no"].includes(v)) return false;
  throw new Error(`${name} must be on or off, got "${v}"`);
}

/** Exact origins separated by commas. A typo stops the start: otherwise the web would be refused without a reason. */
export function originList(value: string): string[] {
  const origins = value.split(",").map((s) => s.trim()).filter(Boolean);
  for (const origin of origins) {
    if (!/^https?:/.test(origin) || !URL.canParse(origin) || new URL(origin).origin !== origin) {
      throw new Error(`ALLOWED_ORIGINS must list exact origins such as https://example.com (no path or final slash), got "${origin}"`);
    }
  }
  return origins;
}

const THINKING = ["minimal", "low", "medium", "high", "xhigh"] as const;
export type Thinking = (typeof THINKING)[number];

function thinking(name: string, fallback: Thinking): Thinking {
  const v = str(name, fallback).trim().toLowerCase() as Thinking;
  if (!THINKING.includes(v)) throw new Error(`${name} must be one of ${THINKING.join(", ")}, got "${v}"`);
  return v;
}

export const config = {
  apiKey: process.env.GEMINI_API_KEY ?? "",
  accessCode: str("ACCESS_CODE", "").trim(),
  staticDir: str("STATIC_DIR", "").trim(),
  /** Origins, besides its own, whose pages may use /ws and /api/token. Empty: only its own. */
  allowedOrigins: originList(str("ALLOWED_ORIGINS", "")),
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
  /** Thinking level of the Gemini verifier. gemini-3.8-flash and Gemini 4 reject "minimal" with an error. */
  verifierThinking: thinking("VERIFIER_THINKING", "low"),
  /** Fast lane next to the Google verifier (verify/fast.ts). Each check then makes two searches. */
  verifyFast: flag("VERIFY_FAST", false),
  fastModel: str("VERIFY_FAST_MODEL", "gemini-3.6-flash"),
  fastThinking: thinking("VERIFY_FAST_THINKING", "low"),
  /** After this long the fast lane is given up and only the usual check counts. */
  fastTimeoutMs: num("VERIFY_FAST_TIMEOUT_MS", 12_000),
  /** Streams the Gemini verifier, so `onPartial` can deliver the headline first. Only used when a caller passes it. */
  verifyStream: flag("VERIFY_STREAM", false),
  /** Asks the Gemini verifier for a very short explanation, so the answer (and the links that come at its end) ends sooner. */
  verifyBrief: flag("VERIFY_BRIEF", false),
  /** In-memory cache of verdicts shared by every session (verify/cache.ts). */
  verifyCache: flag("VERIFY_CACHE", false),
  /**
   * Also caches verdicts grounded with Google Search. Off on its own: the Gemini API terms forbid caching grounded
   * results, so turning it on is a decision for whoever answers for the deployment.
   */
  verifyCacheGoogle: flag("VERIFY_CACHE_GOOGLE", false),
  verifyCacheMax: num("VERIFY_CACHE_MAX", 500),
  verifyCacheTtlMs: num("VERIFY_CACHE_TTL_MS", 6 * 60 * 60_000),
  /** Google Fact Check Tools API, asked in parallel with the verifier. It also needs a key. */
  factCheck: flag("FACTCHECK", false),
  factCheckApiKey: str("FACTCHECK_API_KEY", "").trim(),
  factCheckTimeoutMs: num("FACTCHECK_TIMEOUT_MS", 1500),
  /** Second level: reads whole pages instead of search snippets (verify/deep.ts). */
  verifyDeep: flag("VERIFY_DEEP", false),
  deepThinking: thinking("DEEP_THINKING", "medium"),
  /** Keep it under the session's own limit for a check (45 s). */
  deepTimeoutMs: num("DEEP_TIMEOUT_MS", 40_000),
  /** For AutoDeepBudget, which the session does not use: deep checks only run when a person asks. */
  deepAutoPerSession: num("DEEP_AUTO_PER_SESSION", 5),
  /** Log lines with the time of each lane and of each stage of a card, never the claim. */
  verifyTimings: flag("VERIFY_TIMINGS", true),
  /** Model that reads Wikipedia extracts in the free fallback. */
  readerModel: str("READER_MODEL", "gemini-3.5-flash-lite"),
  /**
   * google: Gemini + Google Search grounding (needs billing). wikipedia: free fallback. auto: google, falling back to
   * wikipedia. openai, meta, bedrock: a Responses-API model with its provider's web search (verify/responses.ts).
   */
  verifier: str("VERIFIER", "auto") as VerifierEngine | "auto",
  /** VERIFIER=openai: with a ChatGPT plan (npm run login:chatgpt) or OPENAI_API_KEY. */
  openaiVerifierModel: str("OPENAI_VERIFIER_MODEL", "gpt-6-luna"),
  openaiApiKey: process.env.OPENAI_API_KEY ?? "",
  /** VERIFIER=meta: Meta Model API key (starts with LLM_). */
  metaVerifierModel: str("META_VERIFIER_MODEL", "muse-ember-1.1"),
  metaApiKey: process.env.META_API_KEY ?? "",
  /** VERIFIER=bedrock: Bedrock API key and a cross-Region model id (web search needs one). */
  bedrockVerifierModel: str("BEDROCK_VERIFIER_MODEL", "global.amazon.ergo-1.0"),
  bedrockApiKey: process.env.AWS_BEARER_TOKEN_BEDROCK ?? "",
  bedrockRegion: str("BEDROCK_REGION", "us-east-1"),
  /** VERIFIER=openrouter: any OpenRouter model id, with OpenRouter's web plugin. */
  openrouterVerifierModel: str("OPENROUTER_VERIFIER_MODEL", "amazon/ergo-1.0"),
  openrouterApiKey: process.env.OPENROUTER_API_KEY ?? "",
  /** max, xhigh, high, medium, low or minimal; a model that rejects it gets the next one down. */
  openrouterReasoning: str("OPENROUTER_REASONING", "max"),
  /** Reasoning effort for the Responses-API verifiers: low keeps a live card fast. */
  responsesReasoning: str("RESPONSES_REASONING", "low"),
  /** Empty = automatic language detection (88 languages, code-switching). */
  languageCodes: str("LANGUAGE_CODES", "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
  /** Detector score needed to verify a claim in the background. */
  detectThreshold: num("DETECT_THRESHOLD", 0.55),
  /** Detector score used when the button is pressed (more permissive). */
  buttonThreshold: num("BUTTON_THRESHOLD", 0.35),
  /** Obvious facts and biographical filler wait as candidates instead of spending an automatic check. */
  interestFilter: flag("INTEREST_FILTER", true),
  /** Long-run rate of automatic checks. Each one is a paid Google Search grounding call. */
  maxVerifyPerMin: num("MAX_VERIFY_PER_MIN", 6),
  /** Checks a quiet stretch can save up for a burst. The rate stays MAX_VERIFY_PER_MIN over any long stretch. */
  verifyBurst: num("VERIFY_BURST", 12),
  maxVerifyPerSession: num("MAX_VERIFY_PER_SESSION", process.env.NODE_ENV === "production" ? 750 : 150),
  /** Context window (ms of transcript) sent to the detector. */
  contextMs: num("CONTEXT_MS", 60_000),
  /** An interim hypothesis unchanged for this long triggers a speculative detection. */
  interimStableMs: num("INTERIM_STABLE_MS", 700),
  customVocabulary: str("CUSTOM_VOCABULARY", "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean),
};

/** The model behind a verifier engine. */
export function verifierModelFor(engine: VerifierEngine | "auto"): string {
  if (engine === "openai") return config.openaiVerifierModel;
  if (engine === "meta") return config.metaVerifierModel;
  if (engine === "bedrock") return config.bedrockVerifierModel;
  if (engine === "openrouter") return config.openrouterVerifierModel;
  return config.verifierModel;
}

/** The fast lane and the deep check only exist for the Gemini verifier. */
function usesGoogle(): boolean {
  return config.verifier === "auto" || config.verifier === "google";
}

export function publicConfig(): PublicConfig {
  return {
    transcribeModel: config.transcribeModel,
    detectorModel: config.detectorModel,
    verifierModel: verifierModelFor(config.verifier),
    verifier: config.verifier,
    languageCodes: config.languageCodes,
    maxVerifyPerMin: config.maxVerifyPerMin,
    deep: config.verifyDeep && usesGoogle(),
    ...(config.verifyFast && usesGoogle() && { fastModel: config.fastModel }),
  };
}
