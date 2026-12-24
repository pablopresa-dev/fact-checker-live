import { GoogleGenAI } from "@google/genai";
import { config } from "./config.ts";

let client: GoogleGenAI | undefined;

export function gemini(): GoogleGenAI {
  if (!config.apiKey) {
    throw new Error("Falta GEMINI_API_KEY. Cópiala en apps/server/.env (ver .env.example).");
  }
  client ??= new GoogleGenAI({ apiKey: config.apiKey, httpOptions: { retryOptions: { attempts: 1 } } });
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

/** The project has no prepaid balance left: every call fails until someone tops it up, so retrying is pointless. */
export function isOutOfCredit(msg: string): boolean {
  return /"code":\s*402\b|prepayment credits|credits are depleted/i.test(msg);
}

export const OUT_OF_CREDIT_TEXT = "Se ha agotado el saldo del servicio. Puedes seguir consultando los resultados anteriores.";

export const OUT_OF_CREDIT_EN = "The service is out of credit. You can still view earlier results.";

/** Provider messages can contain the request. Log only the stage and a bounded status, never the message. */
export function logFailure(stage: string, err: unknown) {
  const status = err && typeof err === "object" && "status" in err ? err.status : undefined;
  const code = typeof status === "number" && Number.isInteger(status) && status >= 400 && status < 600
    ? status : errorMessage(err).match(/"code":\s*([45]\d\d)\b/)?.[1];
  console.warn("[service]", stage, code ?? (err instanceof SyntaxError ? "parse" : "failed"));
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  return String(err);
}
