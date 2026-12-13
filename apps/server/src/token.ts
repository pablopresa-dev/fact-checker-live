import { Modality, type LiveConnectConfig } from "@google/genai";
import { config } from "./config.ts";
import { gemini } from "./gemini.ts";

/** The Live config the browser must use. The token locks it, so the browser cannot change model or settings. */
export function liveConfig(): LiveConnectConfig {
  return {
    responseModalities: [Modality.TEXT],
    inputAudioTranscription: {
      ...(config.languageCodes.length ? { languageCodes: config.languageCodes } : {}),
      ...(config.customVocabulary.length ? { customVocabulary: config.customVocabulary } : {}),
    },
  };
}

/**
 * Creates a single-use ephemeral token for one Live transcription session.
 * The real API key never reaches the browser.
 */
export async function createLiveToken(): Promise<{ token: string; model: string; config: LiveConnectConfig }> {
  const now = Date.now();
  const cfg = liveConfig();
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
