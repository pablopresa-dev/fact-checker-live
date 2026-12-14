import { Modality, type LiveConnectConfig } from "@google/genai";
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

/** An omitted preference uses the server default. An explicit empty list requests automatic detection. */
export function tokenLanguageCodes(raw: string): string[] | undefined {
  if (!raw.trim()) return undefined;
  let body: unknown;
  try {
    body = JSON.parse(raw);
  } catch {
    throw new InvalidTokenRequest("JSON no válido.");
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    throw new InvalidTokenRequest("Se esperaba un objeto JSON.");
  }
  return "languageCodes" in body ? validatedCodes(body.languageCodes) : undefined;
}

/** The Live config the browser must use. The token locks it, so the browser cannot change model or settings. */
export function liveConfig(languageCodes?: string[]): LiveConnectConfig {
  const codes = languageCodes === undefined ? config.languageCodes : validatedCodes(languageCodes);
  return {
    responseModalities: [Modality.TEXT],
    inputAudioTranscription: {
      ...(codes.length ? { languageCodes: codes } : {}),
      ...(config.customVocabulary.length ? { customVocabulary: config.customVocabulary } : {}),
    },
  };
}

/**
 * Creates a single-use ephemeral token for one Live transcription session.
 * The real API key never reaches the browser.
 */
export async function createLiveToken(languageCodes?: string[]): Promise<{ token: string; model: string; config: LiveConnectConfig }> {
  const now = Date.now();
  const cfg = liveConfig(languageCodes);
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
