/** Shared types for the browser and the server. Everything crossing the WebSocket lives here. */

/** How the app decides what to show.
 * - radar: checks in the background; only claims the sources contradict or qualify get a big card. Default.
 * - auto: every verified claim gets a big card.
 * - manual: detects claims but verifies nothing until the button is pressed (cheapest).
 */
export type Mode = "radar" | "auto" | "manual";

/** Closed label set. No "true"/"false": the label says what the sources show. */
export type Label = "respaldado" | "en_parte" | "contradicho" | "sin_datos";

export type ClaimStatus = "candidate" | "checking" | "done" | "skipped" | "error";

/** Who is heard in call mode: the microphone ("yo") or the shared audio of the call ("llamada"). */
export type Speaker = "yo" | "llamada";

export type ClaimKind = "cifra" | "hecho" | "cita" | "ley" | "ciencia" | "otro";

export type SourceLean = "oficial" | "izquierda" | "centro" | "derecha" | "local" | "especializado" | "otro";

export interface Source {
  title: string;
  url: string;
  /** Literal quote from the page, when the verifier could check it in the page text. */
  quote?: string;
  /** Editorial / institutional classification (Ground News style). */
  lean?: SourceLean;
  /** Short human-readable badge (e.g. 'Vocento · Der', 'Prensa local', 'Cine'). */
  tag?: string;
}

/** Durations in ms, measured on the server. */
export interface StageTimings {
  /** Waiting for the detector to be free (coalescing, rate limits). */
  queueMs?: number;
  detectMs?: number;
  verifyMs?: number;
}

export interface Claim {
  id: string;
  /** Self-contained rewrite of the claim, the thing that is checked. */
  claim: string;
  /** What was heard, literally, from the transcript. */
  quote: string;
  /** Detector's 0–1 score that this is a concrete, checkable factual claim. */
  score: number;
  kind: ClaimKind;
  /** Who said it, in call mode. Missing in in-person mode. */
  speaker?: Speaker;
  status: ClaimStatus;
  label?: Label;
  /** One short sentence for the table, ≤ 25 words. */
  summary?: string;
  /** Concise 2-3 sentence comparative explanation backing the verdict. */
  explanation?: string;
  /** Ground News style editorial contrast / consensus note. */
  consensus?: string;
  sources: Source[];
  /** Which verifier produced the result. */
  verifier?: VerifierEngine;
  trigger: "auto" | "button";
  /** True when the UI should interrupt (big card + vibration). */
  surface: boolean;
  /** Transcript segment sequence numbers the claim came from (for client-side latency). */
  segSeq: number;
  /** True when it was detected on interim (not yet final) text. */
  speculative: boolean;
  timings: StageTimings;
  createdAt: number;
  note?: string;
  /** Later times the same claim was said in other words. They share this card and are not checked again. */
  repeats?: { quote: string; segSeq: number; at: number; speaker?: Speaker }[];
}

/** The search behind a verdict: Gemini with Google Search, Wikipedia, or a Responses-API model with web search. */
export type VerifierEngine = "google" | "wikipedia" | "openai" | "meta" | "bedrock" | "openrouter";

export interface PublicConfig {
  transcribeModel: string;
  detectorModel: string;
  verifierModel: string;
  verifier: VerifierEngine | "auto";
  languageCodes: string[];
  maxVerifyPerMin: number;
}

// ---------- client -> server ----------
export type ClientMsg =
  | { type: "hello"; mode: Mode }
  | { type: "set_mode"; mode: Mode }
  /** kind=final: append a finalized segment. kind=interim: current partial hypothesis (replaces the previous one). */
  /** Each speaker has their own partial hypothesis. `seq` is unique and increasing across the whole session, shared by both. */
  | { type: "transcript"; kind: "final" | "interim"; text: string; seq: number; speaker?: Speaker }
  /** Typed text, handled exactly like a final transcript segment (for testing without a mic). */
  | { type: "text_input"; text: string; seq: number }
  /** The "¿Es verdad?" button: check what was said in the last windowMs. */
  | { type: "check_recent"; windowMs: number }
  | { type: "check_claim"; claimId: string }
  | { type: "reset" };

// ---------- server -> client ----------
export type ServerMsg =
  | { type: "ready"; config: PublicConfig; mode: Mode }
  | { type: "claim"; claim: Claim }
  /** Answer to check_recent: which claims to bring to the front. */
  | { type: "focus"; claimIds: string[]; message?: string }
  | { type: "notice"; level: "info" | "warn" | "error"; text: string }
  | { type: "detector_state"; busy: boolean };

export const LABEL_TEXT: Record<Label, string> = {
  respaldado: "Verdadero",
  en_parte: "Debatible",
  contradicho: "Falso",
  sin_datos: "Sin datos",
};
