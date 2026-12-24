import { isPublicUrl } from "./safe-url.ts";
import { chargeSearch } from "../limits.ts";
/**
 * Verifies through OpenRouter (Chat Completions) with its web plugin, so one key reaches many models. Same rules and
 * answer format as the Google verifier; sources come from the answer's url_citation annotations, never from its text.
 */
import type { Source, UiLocale } from "@fcl/shared";
import { config } from "../config.ts";
import { finishVerdict, verifierInstructions, verifierRequest } from "./google.ts";
import { classifySource } from "./lean.ts";
import { stripInlineLinks } from "./responses.ts";
import type { VerifyInput, VerifyResult } from "./types.ts";

const ENDPOINT = "https://openrouter.ai/api/v1/chat/completions";
const SEARCH_ENGINE = "internet";

/** Reasoning efforts from most to least. A model that rejects one is retried with the next. */
export const EFFORTS = ["max", "xhigh", "high", "medium", "low", "minimal"];

/** The effort each model accepted, so the ladder is walked once per model. */
const acceptedEffort = new Map<string, string>();

export function isEffortRejection(status: number, body: string): boolean {
  return status === 400 && /effort|reasoning/i.test(body);
}

export async function verifyWithOpenRouter(input: VerifyInput, signal?: AbortSignal): Promise<VerifyResult> {
  if (!config.openrouterApiKey) throw new Error("VERIFIER=openrouter necesita OPENROUTER_API_KEY.");
  const model = config.openrouterVerifierModel;
  const start = EFFORTS.indexOf(acceptedEffort.get(model) ?? config.openrouterReasoning);
  for (let i = Math.max(0, start); i < EFFORTS.length; i++) {
    const effort = EFFORTS[i]!;
    chargeSearch();
    const res = await fetch(ENDPOINT, {
      method: "POST",
      headers: { Authorization: `Bearer ${config.openrouterApiKey}`, "Content-Type": "application/json", "X-Title": "fact-checker-live" },
      body: JSON.stringify({
        model,
        messages: [
          { role: "system", content: verifierInstructions(SEARCH_ENGINE, input.locale) },
          { role: "user", content: verifierRequest(input, SEARCH_ENGINE) },
        ],
        plugins: [{ id: "web" }],
        reasoning: { effort },
        usage: { include: true },
      }),
      signal,
    });
    const raw = await res.text();
    if (isEffortRejection(res.status, raw) && i < EFFORTS.length - 1) continue;
    if (!res.ok) throw new Error(`openrouter ${res.status}: ${raw.slice(0, 300)}`);
    acceptedEffort.set(model, effort);
    const { text, sources, usage } = readChatCompletion(JSON.parse(raw) as ChatCompletion, input.locale);
    return { ...finishVerdict(text, sources, "openrouter", input), usage: { ...usage, effort } };
  }
  throw new Error(`openrouter: ${model} no aceptó ningún esfuerzo de razonamiento.`);
}

interface ChatCompletion {
  choices?: {
    message?: {
      content?: string | null;
      annotations?: { type?: string; url_citation?: { url?: string; title?: string } }[];
    };
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number; cost?: number; server_tool_use?: { web_search_requests?: number } };
  error?: { message?: string };
}

/** The answer text without inline links, one source per site (at most 4) and what the call spent. */
export function readChatCompletion(body: ChatCompletion, locale: UiLocale = "es"): { text: string; sources: Source[]; usage: VerifyResult["usage"] } {
  if (body.error) throw new Error(`openrouter: ${body.error.message ?? "error"}`);
  const message = body.choices?.[0]?.message;
  const sources: Source[] = [];
  const seen = new Set<string>();
  for (const a of message?.annotations ?? []) {
    const url = a.type === "url_citation" ? a.url_citation?.url : undefined;
    if (!isPublicUrl(url)) continue;
    let host: string | undefined;
    try {
      host = url ? new URL(url).hostname.replace(/^www\./, "") : undefined;
    } catch {
      host = undefined;
    }
    if (!url || !host || seen.has(host)) continue;
    seen.add(host);
    const cls = classifySource(host, locale);
    sources.push({ title: host, url, lean: cls.lean, tag: cls.tag });
    if (sources.length === 4) break;
  }
  return {
    text: stripInlineLinks(message?.content ?? ""),
    sources,
    usage: {
      inputTokens: body.usage?.prompt_tokens,
      outputTokens: body.usage?.completion_tokens,
      searches: body.usage?.server_tool_use?.web_search_requests,
      costUsd: body.usage?.cost,
    },
  };
}
