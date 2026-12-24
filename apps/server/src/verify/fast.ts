import { chargeSearch } from "../limits.ts";
import type { SecondCheck, Source, UiLocale, Unconfirmed, VerdictFrom } from "@fcl/shared";
import { config } from "../config.ts";
import { gemini } from "../gemini.ts";
import { finishVerdict, groundingSources, searchSuggestions, thinkingLevel, verifierInstructions, verifierRequest } from "./google.ts";
import type { VerifyInput, VerifyResult } from "./types.ts";

/**
 * The fast lane: a lighter model with the same rules and the same search, but only the five lines that the verdict
 * needs. It runs next to the usual check: whichever ends first gives the verdict, and the other one
 * completes the card or disagrees with it.
 */

const FORCE_SEARCH = "\n\nOBLIGATORIO: haz siempre al menos una búsqueda antes de escribir nada. Una respuesta sin búsqueda no sirve, aunque creas saber el dato. El RESUMEN debe apoyarse en una fuente encontrada.";

/** The verifier's own instructions, without EXPLICACION and CONTRASTE. A test fails if their wording changes and this stops cutting. */
export function fastInstructions(locale: UiLocale = "es"): string {
  return verifierInstructions("Google", locale)
    .replace("exactamente siete líneas", "exactamente cinco líneas")
    .replace(/\nEXPLICACION:[\s\S]*$/, "")
    .replace(/En la explicación di qué parte/g, "En el resumen di qué parte")
    + FORCE_SEARCH;
}

/** One call with its own deadline and no retry: when it has nothing to show, the usual check is already on its way. */
export async function verifyFast(input: VerifyInput, signal: AbortSignal): Promise<VerifyResult> {
  const deadline = AbortSignal.timeout(config.fastTimeoutMs);
  chargeSearch();
  const res = await gemini().models.generateContent({
    model: config.fastModel,
    contents: verifierRequest(input),
    config: {
      systemInstruction: fastInstructions(input.locale),
      tools: [{ googleSearch: {} }],
      maxOutputTokens: 1000,
      thinkingConfig: { thinkingLevel: thinkingLevel(config.fastThinking) },
      abortSignal: AbortSignal.any([signal, deadline]),
    },
  }).catch((err: unknown) => {
    // The SDK reports both kinds of stop the same way.
    throw deadline.aborted && !signal.aborted ? deadline.reason : err;
  });
  const suggestions = searchSuggestions(res);
  return { ...finishVerdict(res.text ?? "", groundingSources(res, input.locale), "google", input), ...(suggestions && { searchSuggestions: suggestions }) };
}

/** A verdict worth showing: it says something, and links say why. */
export function isUseful(r: VerifyResult): boolean {
  return r.label !== "sin_datos" && r.sources.length > 0;
}

/** What the second lane to end adds to a verdict already on screen. */
export interface Joined {
  second?: SecondCheck;
  unconfirmed?: Unconfirmed;
  /** Whether both lanes reached the same verdict. Missing when only one reached any. */
  agreed?: boolean;
}

/** Each lane searched on its own: a card with the links of both shows the suggestions of both, each as received. */
function bothSuggestions(a: VerifyResult, b: VerifyResult): Pick<VerifyResult, "searchSuggestions"> {
  const all = [...new Set([a.searchSuggestions, b.searchSuggestions])].filter(Boolean);
  return all.length ? { searchSuggestions: all.join("\n") } : {};
}

/**
 * The card after both lanes end, in either order. The verdict on screen never moves. Another verdict with links is
 * shown as a second check that disagrees. One without them is no evidence for or against: it only tells that a fast
 * verdict stands alone.
 */
export function joinChecks<T extends VerifyResult & { from?: VerdictFrom }>(
  first: T,
  other: VerifyResult & { related?: Source[] },
): T & Joined {
  const shown = { ...first, ...(other.related?.length && { related: other.related }) };
  const fastFirst = first.from === "fast";
  if (!isUseful(other)) return fastFirst ? { ...shown, unconfirmed: "no_data" } : shown;
  if (other.label !== first.label) {
    const { label, summary, explanation, sources } = other;
    return { ...shown, ...bothSuggestions(first, other), agreed: false, doubtful: true, second: { label, summary, sources, ...(explanation && { explanation }) } };
  }
  // The usual check already came with its explanation and links.
  if (!fastFirst) return { ...shown, agreed: true };
  // Wikipedia standing in for Google confirms the label, but its links are not mixed into a Google result.
  if (other.verifier !== first.verifier) return { ...shown, agreed: true, note: other.note };
  const known = new Set(first.sources.flatMap((s) => [s.title, s.url]));
  return {
    ...shown,
    ...bothSuggestions(first, other),
    agreed: true,
    explanation: other.explanation,
    consensus: other.consensus ?? first.consensus,
    // The explanation rests on the usual check's links, so they join the ones already on the card.
    sources: [...first.sources, ...other.sources.filter((s) => !known.has(s.title) && !known.has(s.url))],
    doubtful: other.doubtful,
    note: other.note,
  };
}
