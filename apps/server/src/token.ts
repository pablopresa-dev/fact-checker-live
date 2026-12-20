import { Modality, type LiveConnectConfig } from "@google/genai";
import { BRIEF_LIMITS } from "@fcl/shared";
import { cleanTerms } from "./brief.ts";
import { config } from "./config.ts";
import { gemini } from "./gemini.ts";

export class InvalidTokenRequest extends Error {}

function validatedCodes(value: unknown): string[] {
  if (!Array.isArray(value) || value.length > 2 ||
      !value.every((code) => typeof code === "string" && /^[a-z]{2}(?:-[A-Z]{2})?$/.test(code))) {
    throw new InvalidTokenRequest("languageCodes debe contener como máximo dos códigos como es-ES o en-US.");
  }
  return [...new Set<string>(value)];
}

/** The documented limit is 1,000 terms, "but best results are typically achieved with up to 100". */
const MAX_VOCABULARY = 100;
/** Names in a brief: participants and vocabulary together. */
const MAX_BRIEF_TERMS = BRIEF_LIMITS.participants + BRIEF_LIMITS.vocabulary;

/** Live models whose documentation lists customVocabulary. Another model keeps only what its operator configured. */
function acceptsVocabulary(model: string): boolean {
  return /^(?:models\/)?gemini-(?:transcribe-live-|4-live)/.test(model);
}

function requestBody(raw: string): object {
  if (!raw.trim()) return {};
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new InvalidTokenRequest("JSON no válido.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new InvalidTokenRequest("Se esperaba un objeto JSON.");
  }
  return body;
}

/** An omitted preference uses the server default. An explicit empty list requests automatic detection. */
export function tokenLanguageCodes(raw: string): string[] | undefined {
  const body = requestBody(raw);
  return "languageCodes" in body ? validatedCodes(body.languageCodes) : undefined;
}

/** Names of the conversation's brief, cut to its limits. They only bias recognition, so an odd one is not an error. */
export function tokenVocabulary(raw: string): string[] {
  const body = requestBody(raw);
  if (!("vocabulary" in body)) return [];
  if (!Array.isArray(body.vocabulary)) throw new InvalidTokenRequest("vocabulary debe ser una lista de nombres.");
  return cleanTerms(body.vocabulary, MAX_BRIEF_TERMS);
}

/** The Live config the browser must use. The token locks it, so the browser cannot change model or settings. */
export function liveConfig(languageCodes?: string[], names: string[] = []): LiveConnectConfig {
  const codes = languageCodes === undefined ? config.languageCodes : validatedCodes(languageCodes);
  // The names of this conversation go first: they are the ones being said.
  const customVocabulary = names.length && acceptsVocabulary(config.transcribeModel)
    ? [...new Set([...names, ...config.customVocabulary])].slice(0, MAX_VOCABULARY)
    : config.customVocabulary;
  return {
    responseModalities: [Modality.TEXT],
    inputAudioTranscription: {
      ...(codes.length ? { languageCodes: codes } : {}),
      ...(customVocabulary.length ? { customVocabulary } : {}),
    },
  };
}

/**
 * Creates a single-use ephemeral token for one Live transcription session.
 * The real API key never reaches the browser.
 */
export async function createLiveToken(
  languageCodes?: string[],
  names: string[] = [],
): Promise<{ token: string; model: string; config: LiveConnectConfig }> {
  const now = Date.now();
  const cfg = liveConfig(languageCodes, names);
  const token = await gemini().authTokens.create({
    config: {
      uses: 1,
      // A Live transcription session lasts at most 10 minutes; the browser rotates sessions before that.
      expireTime: new Date(now + 15 * 60_000).toISOString(),
      newSessionExpireTime: new Date(now + 60_000).toISOString(),
      liveConnectConstraints: { model: config.transcribeModel, config: cfg },
      httpOptions: { apiVersion: "v1beta" },
    },
  });
  if (!token.name) throw new Error("Gemini no devolvió un token temporal");
  return { token: token.name, model: config.transcribeModel, config: cfg };
}
