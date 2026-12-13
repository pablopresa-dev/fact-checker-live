import { GoogleGenAI } from "@google/genai";
import { config } from "./config.ts";

let client: GoogleGenAI | undefined;

export function gemini(): GoogleGenAI {
  if (!config.apiKey) {
    throw new Error("Falta GEMINI_API_KEY. Cópiala en apps/server/.env (ver .env.example).");
  }
  client ??= new GoogleGenAI({ apiKey: config.apiKey });
  return client;
}

/** Best-effort extraction of a JSON object from model text (handles ```json fences and surrounding prose). */
export function parseJsonObject<T>(text: string): T | undefined {
  const cleaned = text.replace(/```(?:json)?/gi, "").trim();
  const start = cleaned.indexOf("{");
  const end = cleaned.lastIndexOf("}");
  if (start === -1 || end <= start) return undefined;
  try {
    return JSON.parse(cleaned.slice(start, end + 1)) as T;
  } catch {
    return undefined;
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
