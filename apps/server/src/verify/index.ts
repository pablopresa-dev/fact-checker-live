import { config } from "../config.ts";
import { errorMessage, isOutOfCredit, OUT_OF_CREDIT_TEXT } from "../gemini.ts";
import type { VerifierEngine } from "@fcl/shared";
import { verifyWithGoogle } from "./google.ts";
import { verifyWithOpenRouter } from "./openrouter.ts";
import { verifyWithResponses } from "./responses.ts";
import { verifyWithWikipedia } from "./wikipedia.ts";
import { outOfScope, type VerifyInput, type VerifyResult } from "./types.ts";

export type { VerifyInput, VerifyResult } from "./types.ts";

/** Set once Google grounding turns out to be unavailable for this key (e.g. free tier). */
let googleUnavailable: string | undefined;

/** Errors that mean "this key cannot use Google Search grounding", not "try again later". */
function isCapabilityError(msg: string): boolean {
  return /billing|free tier|not available|not supported|google_search|googleSearch|grounding|PERMISSION_DENIED|"code":\s*40[03]|\b40[03]\b/i.test(
    msg,
  );
}

export interface VerifyOutcome extends VerifyResult {
  /** Set when the verifier switched to the fallback for good, so the UI can say why. */
  switchedReason?: string;
}

export async function verify(input: VerifyInput, signal?: AbortSignal): Promise<VerifyOutcome> {
  // A made-up example or a remark about this conversation is no fact: no search, no label, no quota spent.
  const notAFact = outOfScope(input);
  if (notAFact) return { label: "sin_datos", summary: notAFact, sources: [], verifier: activeVerifier() };
  if (config.verifier === "wikipedia") return verifyWithWikipedia(input, signal);
  // A chosen web-search model is used as is: no silent fallback that would mix engines in one comparison.
  if (config.verifier === "openai" || config.verifier === "meta" || config.verifier === "bedrock") {
    return verifyWithResponses(config.verifier, input, signal);
  }
  if (config.verifier === "openrouter") return verifyWithOpenRouter(input, signal);
  if (config.verifier === "google") return verifyWithGoogle(input, signal);

  // auto
  if (googleUnavailable) return verifyWithWikipedia(input, signal);
  try {
    return await verifyWithGoogle(input, signal);
  } catch (err) {
    if (signal?.aborted) throw err;
    const msg = errorMessage(err);
    // Wikipedia's reader is a Gemini model too: without balance it fails the same way.
    if (isOutOfCredit(msg)) throw new Error(OUT_OF_CREDIT_TEXT);
    const fallback = await verifyWithWikipedia(input, signal);
    if (isCapabilityError(msg)) {
      googleUnavailable = msg;
      return {
        ...fallback,
        switchedReason: `La búsqueda de Google no está disponible con esta API key (${msg.slice(0, 160)}). Uso Wikipedia como alternativa gratuita.`,
      };
    }
    return { ...fallback, note: `Google falló (${msg.slice(0, 120)}); respuesta de Wikipedia.` };
  }
}

export function activeVerifier(): VerifierEngine {
  if (config.verifier === "auto") return googleUnavailable ? "wikipedia" : "google";
  return config.verifier;
}
