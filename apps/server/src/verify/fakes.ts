/** Test doubles for the network. The real SDK runs on top of them, so its streaming and parsing are exercised too. */
import type { TestContext } from "node:test";
import { config } from "../config.ts";

export type Reply = (url: string, init: RequestInit | undefined) => Response | Promise<Response>;

/** Replaces fetch for one test. Anything that is not answered here fails loudly instead of reaching the network. */
export function fakeNetwork(t: TestContext, routes: { gemini?: Reply; factcheck?: Reply; wikipedia?: Reply }) {
  const calls: { to: "gemini" | "factcheck" | "wikipedia" | "other"; url: string; body: string; headers: Headers }[] = [];
  t.mock.method(globalThis, "fetch", async (target: string | URL | Request, init?: RequestInit) => {
    const url = target instanceof Request ? target.url : String(target);
    const host = new URL(url).hostname;
    const to = host === "generativelanguage.googleapis.com" ? "gemini" : host === "factchecktools.googleapis.com" ? "factcheck"
      : host === "es.wikipedia.org" || host === "en.wikipedia.org" ? "wikipedia" : "other";
    calls.push({ to, url, body: typeof init?.body === "string" ? init.body : "", headers: new Headers(init?.headers) });
    const route = to === "other" ? undefined : routes[to];
    if (!route) throw new Error(`unexpected request to ${host}`);
    return route(url, init);
  });
  return calls;
}

/** Sets configuration for one test and restores it afterwards. */
export function withConfig(t: TestContext, values: Partial<typeof config>): void {
  const before = { ...config };
  Object.assign(config, { apiKey: "test-key", verifier: "google", verifyTimings: false }, values);
  t.after(() => Object.assign(config, before));
}

export const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

/** Waits, but gives up with the signal's reason as a real request would. */
export function later<T>(ms: number, value: () => T, signal?: AbortSignal | null): Promise<T> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => resolve(value()), ms);
    const stop = () => {
      clearTimeout(timer);
      reject(signal!.reason);
    };
    if (signal?.aborted) stop();
    else signal?.addEventListener("abort", stop, { once: true });
  });
}

interface Piece {
  text?: string;
  /** Sites cited by the answer. */
  cites?: string[];
  finish?: string;
  /** Google's search suggestions. */
  suggestions?: string;
}

export function geminiBody({ text, cites, finish, suggestions }: Piece, extra: object = {}): object {
  return {
    candidates: [{
      content: { role: "model", parts: text === undefined ? [] : [{ text }] },
      ...(finish ? { finishReason: finish } : {}),
      ...(cites ? {
        groundingMetadata: {
          ...(suggestions !== undefined && { searchEntryPoint: { renderedContent: suggestions } }),
          groundingChunks: cites.map((site) => ({ web: { title: site, uri: `https://vertexaisearch.cloud.google.com/grounding-api-redirect/${site}` } })),
          groundingSupports: [{ groundingChunkIndices: cites.map((_, i) => i) }],
        },
      } : {}),
      ...extra,
    }],
  };
}

/** A streamed answer. `break` cuts the connection after the last piece. */
export function sse(pieces: Piece[], opts: { break?: boolean; gapMs?: number } = {}): Response {
  const encoder = new TextEncoder();
  let i = 0;
  const body = new ReadableStream<Uint8Array>({
    async pull(controller) {
      if (opts.gapMs) await new Promise((r) => setTimeout(r, opts.gapMs));
      const piece = pieces[i++];
      if (piece) controller.enqueue(encoder.encode(`data: ${JSON.stringify(geminiBody(piece))}\r\n\r\n`));
      else if (opts.break) controller.error(new TypeError("terminated"));
      else controller.close();
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream" } });
}

export const answer = (over: Partial<Record<"scope" | "core" | "details" | "verdict" | "summary" | "explanation", string>> = {}) =>
  `ALCANCE: ${over.scope ?? "coincide"}
NUCLEO: ${over.core ?? "cierto"}
DETALLES: ${over.details ?? "exactos"}
VEREDICTO: ${over.verdict ?? "verdadero"}
RESUMEN: ${over.summary ?? "El INE da un 12,2 % de paro en 2023."}
EXPLICACION: ${over.explanation ?? "Coincide con la EPA."}
CONTRASTE: Hay consenso.`;
