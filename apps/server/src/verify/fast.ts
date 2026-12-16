import type { SecondCheck, Source } from "@fcl/shared";
import { config } from "../config.ts";
import { gemini } from "../gemini.ts";
import { finishVerdict, groundingSources, thinkingLevel, verifierInstructions, verifierRequest } from "./google.ts";
import type { VerifyInput, VerifyResult } from "./types.ts";

/**
 * The fast lane: a lighter model with the same rules and the same search, but only the five lines that the verdict
 * needs. It runs next to the usual check, which then completes the card or disagrees with it.
 */

const FORCE_SEARCH = "\n\nOBLIGATORIO: haz siempre al menos una búsqueda antes de escribir nada. Una respuesta sin búsqueda no sirve, aunque creas saber el dato. El RESUMEN debe apoyarse en una fuente encontrada.";

/** The verifier's own instructions, without EXPLICACION and CONTRASTE. A test fails if their wording changes and this stops cutting. */
export function fastInstructions(): string {
  return verifierInstructions()
    .replace("exactamente siete líneas", "exactamente cinco líneas")
    .replace(/\nEXPLICACION:[\s\S]*$/, "")
    .replace(/En la explicación di qué parte/g, "En el resumen di qué parte")
    + FORCE_SEARCH;
}

/** One call with its own deadline and no retry: when it has nothing to show, the usual check is already on its way. */
export async function verifyFast(input: VerifyInput, signal: AbortSignal): Promise<VerifyResult> {
  const deadline = AbortSignal.timeout(config.fastTimeoutMs);
  const res = await gemini().models.generateContent({
    model: config.fastModel,
    contents: verifierRequest(input),
    config: {
      systemInstruction: fastInstructions(),
      tools: [{ googleSearch: {} }],
      maxOutputTokens: 1000,
      thinkingConfig: { thinkingLevel: thinkingLevel(config.fastThinking) },
      abortSignal: AbortSignal.any([signal, deadline]),
    },
  }).catch((err: unknown) => {
    // The SDK reports both kinds of stop the same way.
    throw deadline.aborted && !signal.aborted ? deadline.reason : err;
  });
  return finishVerdict(res.text ?? "", groundingSources(res), "google");
}

/** A verdict worth showing: it says something, and links say why. */
export function isUseful(r: VerifyResult): boolean {
  return r.label !== "sin_datos" && r.sources.length > 0;
}

/**
 * The card after the usual check ends behind a fast verdict. The verdict on screen never moves: the usual check
 * either explains it or is shown as a second opinion that disagrees, "sin datos" included.
 */
export function joinChecks<T extends VerifyResult>(fast: T, usual: VerifyResult & { related?: Source[] }): T & { second?: SecondCheck } {
  const related = usual.related?.length ? { related: usual.related } : {};
  if (usual.label !== fast.label) {
    const { label, summary, explanation, sources } = usual;
    return { ...fast, ...related, doubtful: true, second: { label, summary, sources, ...(explanation && { explanation }) } };
  }
  // Wikipedia standing in for Google confirms the label, but its links are not mixed into a Google result.
  if (usual.verifier !== fast.verifier) return { ...fast, ...related, note: usual.note };
  const shown = new Set(fast.sources.flatMap((s) => [s.title, s.url]));
  return {
    ...fast,
    ...related,
    explanation: usual.explanation,
    consensus: usual.consensus ?? fast.consensus,
    // The explanation rests on the usual check's links, so they join the ones already on the card.
    sources: [...fast.sources, ...usual.sources.filter((s) => !shown.has(s.title) && !shown.has(s.url))],
    doubtful: usual.doubtful,
    note: usual.note,
  };
}
