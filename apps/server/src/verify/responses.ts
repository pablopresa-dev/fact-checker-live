import { isPublicUrl } from "./safe-url.ts";
import { chargeSearch } from "../limits.ts";
/**
 * Verifies with a model behind an OpenAI-style Responses API and its provider's own web search: OpenAI (with a
 * ChatGPT plan or an API key), Meta's Model API or Amazon Bedrock. Same rules and answer format as the Google
 * verifier. Sources come from the answer's url_citation annotations (and the search results when the provider sends
 * them), never from the model's text.
 */
import type { Source, UiLocale } from "@fcl/shared";
import { config } from "../config.ts";
import { chatgptAccessToken, hasChatgptLogin } from "./chatgpt-auth.ts";
import { finishVerdict, verifierInstructions, verifierRequest } from "./google.ts";
import { classifySource } from "./lean.ts";
import { EFFORTS, isEffortRejection } from "./openrouter.ts";
import type { VerifyInput, VerifyResult } from "./types.ts";

export type ResponsesEngine = "openai" | "meta" | "bedrock";

const SEARCH_ENGINE = "internet";

interface Endpoint {
  url: string;
  token: string;
  model: string;
  /** A ChatGPT-plan request: it must stream, must not be stored and may not set sampling fields. */
  planFunded: boolean;
  tool: Record<string, unknown>;
}

async function endpoint(engine: ResponsesEngine): Promise<Endpoint> {
  if (engine === "openai") {
    const base = { url: "https://api.openai.com/v1/responses", model: config.openaiVerifierModel, tool: { type: "web_search" } };
    if (config.openaiApiKey) return { ...base, token: config.openaiApiKey, planFunded: false };
    if (!hasChatgptLogin()) {
      throw new Error("VERIFIER=openai necesita OPENAI_API_KEY o tu plan de ChatGPT: ejecuta npm run login:chatgpt.");
    }
    return { ...base, token: await chatgptAccessToken(), planFunded: true };
  }
  if (engine === "meta") {
    if (!config.metaApiKey) throw new Error("VERIFIER=meta necesita META_API_KEY (clave del Meta Model API).");
    return {
      url: "https://api.meta.ai/v1/responses",
      token: config.metaApiKey,
      model: config.metaVerifierModel,
      planFunded: false,
      tool: { type: "web_search" },
    };
  }
  if (!config.bedrockApiKey) throw new Error("VERIFIER=bedrock necesita AWS_BEARER_TOKEN_BEDROCK (clave de API de Bedrock).");
  return {
    url: `https://bedrock-runtime.${config.bedrockRegion}.amazonaws.com/openai/v1/responses`,
    token: config.bedrockApiKey,
    model: config.bedrockVerifierModel,
    planFunded: false,
    // Search without fetching whole pages: fetching needs an extra IAM permission.
    tool: { type: "web_search", external_web_access: false },
  };
}

export async function verifyWithResponses(engine: ResponsesEngine, input: VerifyInput, signal?: AbortSignal): Promise<VerifyResult> {
  const ep = await endpoint(engine);
  const key = `${engine}:${ep.model}`;
  const start = EFFORTS.indexOf(acceptedEffort.get(key) ?? config.responsesReasoning);
  for (let i = Math.max(0, start); i < EFFORTS.length; i++) {
    const effort = EFFORTS[i]!;
    const body: Record<string, unknown> = {
      model: ep.model,
      instructions: verifierInstructions(SEARCH_ENGINE, input.locale),
      // A list of messages: the ChatGPT-plan route rejects a bare string.
      input: [{ type: "message", role: "user", content: [{ type: "input_text", text: verifierRequest(input, SEARCH_ENGINE) }] }],
      tools: [ep.tool],
      reasoning: { effort },
      store: false,
    };
    if (ep.planFunded) body.stream = true;
    chargeSearch();
    const res = await fetch(ep.url, {
      method: "POST",
      headers: { Authorization: `Bearer ${ep.token}`, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal,
    });
    const raw = await res.text();
    // A model that rejects this effort gets the next one down.
    if (isEffortRejection(res.status, raw) && i < EFFORTS.length - 1) continue;
    if (!res.ok) throw new Error(`${engine} ${res.status}: ${raw.slice(0, 300)}`);
    acceptedEffort.set(key, effort);
    const response = ep.planFunded ? completedFromStream(raw) : JSON.parse(raw);
    const { text, sources, usage } = readResponse(response, input.locale);
    return { ...finishVerdict(text, sources, engine, input), usage: { ...usage, effort } };
  }
  throw new Error(`${engine}: ${ep.model} no aceptó ningún esfuerzo de razonamiento.`);
}

/** The effort each model accepted, so the ladder is walked once per model. */
const acceptedEffort = new Map<string, string>();

/**
 * The final response object of a streamed Responses call, or the error that ended it. Without storage the final event
 * can come with an empty output: then the output is rebuilt from the items streamed as they finished.
 */
export function completedFromStream(sse: string): ResponsesBody {
  let completed: ResponsesBody | undefined;
  const items: OutputItem[] = [];
  for (const line of sse.split(/\r?\n/)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (!data || data === "[DONE]") continue;
    let event: {
      type?: string;
      item?: OutputItem;
      response?: ResponsesBody & { error?: { code?: string; message?: string } };
      message?: string;
      code?: string;
    };
    try {
      event = JSON.parse(data);
    } catch {
      continue;
    }
    if (event.type === "response.output_item.done" && event.item) items.push(event.item);
    if (event.type === "response.completed" && event.response) completed = event.response;
    if (event.type === "response.failed" || event.type === "response.incomplete") {
      const err = event.response?.error;
      throw new Error(`${event.type}: ${err?.code ?? ""} ${err?.message ?? ""}`.trim());
    }
    if (event.type === "error") throw new Error(`error: ${event.code ?? ""} ${event.message ?? ""}`.trim());
  }
  if (!completed) throw new Error("La respuesta terminó sin response.completed.");
  return completed.output?.length ? completed : { ...completed, output: items };
}

interface Citation {
  url?: string;
  title?: string;
}

interface OutputItem {
  type?: string;
  content?: { type?: string; text?: string; annotations?: (Citation & { type?: string })[] }[];
  results?: Citation[];
  action?: { sources?: Citation[] };
}

export interface ResponsesBody {
  output?: OutputItem[];
  usage?: { input_tokens?: number; output_tokens?: number };
}

/** The answer text without inline citation links, its sources (cited first, at most 4 sites) and what it spent. */
export function readResponse(response: ResponsesBody, locale: UiLocale = "es"): { text: string; sources: Source[]; usage: VerifyResult["usage"] } {
  let text = "";
  const cited: Citation[] = [];
  const found: Citation[] = [];
  let searches = 0;
  for (const item of response.output ?? []) {
    if (item.type === "web_search_call") {
      searches++;
      found.push(...(item.results ?? []), ...(item.action?.sources ?? []));
    }
    if (item.type !== "message") continue;
    for (const part of item.content ?? []) {
      if (part.type !== "output_text") continue;
      text += part.text ?? "";
      for (const a of part.annotations ?? []) if (a.type === "url_citation") cited.push(a);
    }
  }
  const sources: Source[] = [];
  const seen = new Set<string>();
  for (const c of [...cited, ...found]) {
    if (!isPublicUrl(c.url)) continue;
    const host = hostOf(c.url);
    if (!host || seen.has(host)) continue;
    seen.add(host);
    const cls = classifySource(host, locale);
    sources.push({ title: host, url: c.url!, lean: cls.lean, tag: cls.tag });
    if (sources.length === 4) break;
  }
  return {
    text: stripInlineLinks(text),
    sources,
    usage: { inputTokens: response.usage?.input_tokens, outputTokens: response.usage?.output_tokens, searches },
  };
}

function hostOf(url?: string): string | undefined {
  if (!url) return undefined;
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return undefined;
  }
}

/** Models with web search cite inline: «… ([elpais.com](https://…))». The card shows sources apart, so drop them. */
export function stripInlineLinks(text: string): string {
  return text
    .replace(/\s*\(\s*\[[^\]]*\]\([^)]*\)(?:\s*,\s*\[[^\]]*\]\([^)]*\))*\s*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1");
}
