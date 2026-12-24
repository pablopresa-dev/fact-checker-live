/** Shared types for the browser and the server. Everything crossing the WebSocket lives here. */
import type { CommonGround, Topic, WrapUpWant } from "./cierre.ts";

/** How the app decides what to show.
 * - radar: checks in the background; only claims the sources contradict or qualify get a big card. What is true stays in the list. Default.
 * - auto: every verified claim gets a big card.
 * - manual: detects claims but verifies nothing until the button is pressed (cheapest).
 */
export type Mode = "radar" | "auto" | "manual";

/** Interface and answer language chosen by the user. Missing defaults to "es". */
export type UiLocale = "es" | "en";

/** Closed label set. No "true"/"false": the label says what the sources show. */
export type Label = "respaldado" | "en_parte" | "contradicho" | "sin_datos";

export type ClaimStatus = "candidate" | "checking" | "done" | "skipped" | "error";

/** Who is heard in call mode: the microphone ("yo") or the shared audio of the call ("llamada"). */
export type Speaker = "yo" | "llamada";

/**
 * Why a claim is not checked on its own, although the button still checks it:
 * - obviedad: true or false, but nobody at the table would doubt it.
 * - biografia: filler about somebody's life that nobody is arguing about.
 * - identidad: it depends on who it is about, and that is not known.
 * - ironia: it sounds like irony, a joke or an exaggeration nobody means literally.
 * - referencia: it depends on something said before («eso», «esa ley», «el doble») that is not clear.
 */
export type ClaimHold = "obviedad" | "biografia" | "identidad" | "ironia" | "referencia";

export type ClaimKind = "cifra" | "hecho" | "cita" | "ley" | "ciencia" | "otro";

export type SourceLean = "oficial" | "izquierda" | "centro" | "derecha" | "local" | "especializado" | "otro";

/** What the quoted passage does to the claim. */
export type QuoteStance = "apoya" | "contradice" | "matiza";

export interface Source {
  title: string;
  url: string;
  /** Literal quote from the page, when the verifier could check it in the page text. */
  quote?: string;
  /** What `quote` does to the claim. Only with a quote that was checked in the page. */
  stance?: QuoteStance;
  /** Editorial / institutional classification (Ground News style). */
  lean?: SourceLean;
  /** Short human-readable badge (e.g. 'Izquierda', 'Prensa local', 'Cine'). Missing when nothing is known about the site. */
  tag?: string;
}

/** Why a verdict shows no literal passage. Never set together with a quoted source.
 * - buscador: the search gives links, not the pages' text, and its terms do not allow fetching them to copy it.
 * - no_encontrado: the page was read and no passage could be checked in it. */
export type PassageGap = "buscador" | "no_encontrado";

/** The lane of a check that gave the verdict on the card. */
export type VerdictLane = "usual" | "fast" | "cache" | "factcheck";

/**
 * Durations in ms, measured on the server, in the order they happen. They never hold what was said. A stage that
 * could not be measured is missing.
 */
export interface StageTimings {
  /** End of the sentence in the audio (the browser's estimate) until its text arrived. Only when that end is known. */
  transcribeMs?: number;
  /** The first text with the whole sentence arrived, until the detector call that found the claim started. */
  settleMs?: number;
  /** Waiting for the detector to be free (coalescing, rate limits). Part of settleMs. */
  queueMs?: number;
  detectMs?: number;
  /** The claim was ready to be checked (or somebody asked for it) until its check started. */
  waitMs?: number;
  /** Start of the check until the first verdict. */
  verifyMs?: number;
  /** Start of the check until the slower lane ended too. Only when the fast lane gave the verdict. */
  completeMs?: number;
  /** The sentence's text arrived until the first verdict. Missing when a person asked for the check later. */
  totalMs?: number;
  /** End of the sentence in the audio until the card with sources was sent. Only when that end is known. */
  speechToCardMs?: number;
  /** Who gave the first verdict. */
  lane?: VerdictLane;
}

/** Who gave a verdict when it was not the usual check of the engine in `verifier`. */
export type VerdictFrom = "cache" | "factcheck" | "fast" | "deep";

/** The check that ended second, when it also reached a verdict with links and it is another one. Never "sin_datos". */
export interface SecondCheck {
  label: Label;
  summary: string;
  explanation?: string;
  sources: Source[];
}

/** Why a fast verdict stands alone: the usual check failed, or found nothing, which neither confirms nor denies it. */
export type Unconfirmed = "failed" | "no_data";

/** «Profundizar»: a check that reads whole pages, only when a person asks for it. */
export interface DeepCheck {
  /** kept: it ended without a better answer, so the previous verdict stays. error: it failed, and the verdict stays too. */
  status: "running" | "done" | "kept" | "error";
  note?: string;
  /** done: what the card said before, the second check's verdict included when it disagreed. */
  before?: Label[];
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
  /** How sure the attribution in `speaker` is. "dudosa": both channels may have heard the same voice. Missing: no doubt known. */
  attribution?: "dudosa";
  /** For reported speech: whether the check is about somebody having said it ("dicho") or about it being true ("hecho"). */
  about?: "dicho" | "hecho";
  /** Set while the claim waits as a candidate for one of these reasons; `note` explains it. */
  hold?: ClaimHold;
  /** A short neutral question that would clear up the doubt. Built without another model call. */
  question?: string;
  /** The id of the earlier claim that this one corrects («perdón, eran tres mil»). */
  corrects?: string;
  /** The id of the later claim that corrects this one. What was said is kept: it only says that it was rectified. */
  correctedBy?: string;
  status: ClaimStatus;
  label?: Label;
  /** One short sentence for the table, ≤ 25 words. */
  summary?: string;
  /** Concise 2-3 sentence comparative explanation backing the verdict. */
  explanation?: string;
  /** Ground News style editorial contrast / consensus note. */
  consensus?: string;
  sources: Source[];
  passageGap?: PassageGap;
  /** Google's own search suggestions for this verdict (HTML, as received), which must be shown with the result. */
  searchSuggestions?: string;
  /** Which verifier produced the result. */
  verifier?: VerifierEngine;
  /** Who gave the verdict, when it was not the usual check. */
  from?: VerdictFrom;
  /** Reviews by human fact-checkers about the same matter. Never mixed with `sources`: they are shown as their own block. */
  related?: Source[];
  /** The sources do not settle it: reading whole pages could. */
  doubtful?: boolean;
  /** There is a verdict and the other lane, usual or fast, has not ended yet. */
  completing?: boolean;
  /** The other lane disagrees with the verdict shown. The card must say so. */
  second?: SecondCheck;
  unconfirmed?: Unconfirmed;
  deep?: DeepCheck;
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
  /** The model of the fast lane, when it is on. */
  fastModel?: string;
  /** Whether «Profundizar» can be offered. */
  deep: boolean;
}

/** Somebody in the conversation, as written by the person using the app. */
export interface BriefParticipant {
  name: string;
  /** Who they are: "presidenta del Banco Central Europeo", "mi cuñado". */
  role?: string;
  /** Call mode: the side they are heard on. The detector takes the only participant of a side as the one speaking there. */
  speaker?: Speaker;
}

/** Optional card about the conversation. It helps with names and references; it is never a source of claims. */
export interface SessionBrief {
  topic?: string;
  participants?: BriefParticipant[];
  /** Names and terms that are easy to mishear. */
  vocabulary?: string[];
}

/** What the server keeps of a brief: anything longer is cut. Characters, except where it says how many. */
export const BRIEF_LIMITS = {
  topic: 200,
  participants: 12,
  name: 60,
  role: 100,
  /** Terms in `vocabulary`. */
  vocabulary: 40,
  term: 60,
} as const;

/** Names and terms of a brief as vocabulary for the transcription, without repetitions. */
export function briefVocabulary(brief: SessionBrief | null | undefined): string[] {
  const terms = [...(brief?.participants ?? []).map((p) => p.name), ...(brief?.vocabulary ?? [])];
  return [...new Set(terms.map((t) => t.trim()).filter(Boolean))];
}

// ---------- client -> server ----------
export type ClientMsg =
  | { type: "hello"; mode: Mode; locale?: UiLocale }
  | { type: "set_mode"; mode: Mode }
  | { type: "set_locale"; locale: UiLocale }
  /** kind=final: append a finalized segment. kind=interim: current partial hypothesis (replaces the previous one). */
  /** Each speaker has their own partial hypothesis. `seq` is unique and increasing across the whole session, shared by both. */
  /** `speechAgoMs`: how long ago the speech of this text ended, when the browser knows it. Only for measuring. */
  | { type: "transcript"; kind: "final" | "interim"; text: string; seq: number; speaker?: Speaker; speechAgoMs?: number }
  /** Typed text, handled exactly like a final transcript segment (for testing without a mic). */
  | { type: "text_input"; text: string; seq: number }
  /** The "¿Es verdad?" button: check what was said in the last windowMs. */
  | { type: "check_recent"; windowMs: number }
  | { type: "check_claim"; claimId: string }
  /** «Profundizar»: read whole pages about a claim that already has a verdict. */
  | { type: "check_deep"; claimId: string }
  /** The card was taken off the screen: whatever is still being checked for it stops. */
  | { type: "dismiss_claim"; claimId: string }
  /** Sets or replaces the whole brief; null removes it. Answered with "brief". */
  | { type: "set_brief"; brief: SessionBrief | null }
  /** The close of the conversation. One at a time: each request gets exactly one "done" or "error", in the order they were sent. */
  | { type: "wrap_up"; want: WrapUpWant[] }
  /** Forgets the transcript, the claims and the brief. */
  | { type: "reset" };

// ---------- server -> client ----------
export type ServerMsg =
  | { type: "ready"; config: PublicConfig; mode: Mode }
  | { type: "claim"; claim: Claim }
  /** Answer to check_recent: which claims to bring to the front. */
  | { type: "focus"; claimIds: string[]; message?: string }
  | { type: "notice"; level: "info" | "warn" | "error"; text: string }
  | { type: "detector_state"; busy: boolean }
  /** The brief in use, already cut to BRIEF_LIMITS, or null: after set_brief, and after a reset that removed one. */
  | { type: "brief"; brief: SessionBrief | null }
  /** Answer to wrap_up. With "done", a part that was asked for and is missing failed, and `note` says why. */
  | { type: "wrap_up"; status: "running" | "done" | "error"; topics?: Record<string, Topic>; ground?: CommonGround; note?: string };

export const LABEL_TEXT: Record<Label, string> = {
  respaldado: "Verdadero",
  en_parte: "Debatible",
  contradicho: "Falso",
  sin_datos: "Sin datos",
};

export * from "./cierre.ts";
