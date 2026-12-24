import type { UiLocale } from "@fcl/shared";
import { chargeSearch } from "../limits.ts";
import { ThinkingLevel, Type, type Schema } from "@google/genai";
import { config } from "../config.ts";
import { gemini, parseJsonObject } from "../gemini.ts";
import { contentTokens } from "../text.ts";
import { literalPassage, stanceOf } from "./passage.ts";
import { asLabel, LABEL_RULES, LABELS, type VerifyInput, type VerifyResult } from "./types.ts";

/**
 * Free fallback: search Wikipedia in the selected language (no key needed), let a cheap model read the extracts,
 * and keep the label only if the literal quote it gives really is in the page.
 * Coverage is limited (recent statistics are often missing): it answers "sin_datos" often, by design.
 */

const UA = "fact-checker-live/0.1 (prototype; local development)";
const PAGE_CHARS = 6000;

interface Page {
  title: string;
  url: string;
  text: string;
}

async function wiki(locale: UiLocale, params: Record<string, string>, signal?: AbortSignal): Promise<any> {
  const url = `https://${locale}.wikipedia.org/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
  chargeSearch();
  const res = await fetch(url, { headers: { "User-Agent": UA }, signal });
  if (!res.ok) throw new Error(`Wikipedia respondió ${res.status}`);
  return res.json();
}

async function searchPages(claim: string, locale: UiLocale, signal?: AbortSignal): Promise<Page[]> {
  const words = [...contentTokens(claim)].filter((w) => !/^\d/.test(w) && (locale !== "en" || !/^(?:the|and|was|were|has|had|for|from|with|that|this|are|its)$/.test(w)));
  // Long queries return nothing on Wikipedia search: try 6, then 4, then 2 words.
  for (const n of [6, 4, 2]) {
    if (words.length < n && n !== 2) continue;
    const q = words.slice(0, n).join(" ");
    if (!q) break;
    const found = await wiki(locale, { action: "query", list: "search", srsearch: q, srlimit: "3" }, signal);
    const titles: string[] = (found?.query?.search ?? []).map((r: { title: string }) => r.title);
    if (titles.length === 0) continue;
    const ex = await wiki(locale,
      { action: "query", prop: "extracts", explaintext: "1", titles: titles.join("|"), redirects: "1" },
      signal,
    );
    return (ex?.query?.pages ?? [])
      .filter((p: { extract?: string }) => p.extract)
      .map((p: { title: string; extract: string }) => ({
        title: p.title,
        url: `https://${locale}.wikipedia.org/wiki/${encodeURIComponent(p.title.replace(/ /g, "_"))}`,
        text: p.extract.slice(0, PAGE_CHARS),
      }));
  }
  return [];
}

const SCHEMA = {
  type: Type.OBJECT,
  properties: {
    label: { type: Type.STRING, enum: LABELS },
    summary: { type: Type.STRING },
    explanation: { type: Type.STRING, description: "Dos frases sobre el dato o norma citada y por qué justifica el veredicto" },
    source: { type: Type.INTEGER, description: "Número de la página usada, o 0 si ninguna" },
    quote: { type: Type.STRING, description: "Cita literal exacta copiada de esa página" },
  },
  required: ["label", "summary", "explanation", "source", "quote"],
  propertyOrdering: ["label", "source", "quote", "summary", "explanation"],
} satisfies Schema;

const ENGLISH_SCHEMA: Schema = {
  ...SCHEMA,
  properties: {
    ...SCHEMA.properties,
    consensus: { type: Type.STRING, description: "State the limits of the Wikipedia evidence in at most 16 words. Never imply independent confirmation." },
  },
  required: [...SCHEMA.required, "consensus"],
  propertyOrdering: [...SCHEMA.propertyOrdering, "consensus"],
};

export async function verifyWithWikipedia(input: VerifyInput, signal?: AbortSignal): Promise<VerifyResult> {
  const locale = input.locale ?? "es";
  const en = locale === "en";
  const pages = await searchPages(input.claim, locale, signal);
  if (pages.length === 0) {
    return { label: "sin_datos", summary: en ? "Wikipedia has no information on this." : "No hay nada en Wikipedia sobre esto.", sources: [], verifier: "wikipedia" };
  }
  const docs = pages.map((p, i) => `[${i + 1}] ${p.title}\n${p.text}`).join("\n\n---\n\n");
  chargeSearch();
  const res = await gemini().models.generateContent({
    model: config.readerModel,
    contents: `Fecha de hoy: ${input.today ?? new Date().toISOString().slice(0, 10)}
Afirmación a comprobar: «${input.claim}»
Cita literal: «${input.quote}»
Contexto de la cita (no es evidencia): «${input.context ?? ""}»

PÁGINAS DE WIKIPEDIA:
${docs}`,
    config: {
      systemInstruction: `Compruebas una afirmación usando SOLO las páginas de Wikipedia que se te dan, nunca tu conocimiento.
Si la cita dice una promesa o hipótesis que la afirmación convierte en un hecho vigente, usa sin_datos.
Ten en cuenta que pueden estar desfasadas: si el dato depende del momento y la página es antigua, usa en_parte o sin_datos.

${en ? LABEL_RULES.replace("en español", "en inglés") + "\nWrite summary, explanation (two sentences, up to 55 words) and consensus (up to 16 words) in clear, concise English. Keep the original label values and copy quote verbatim." : LABEL_RULES}

quote: copia literalmente, sin cambiar nada, la frase de la página que lo demuestra. source: el número de esa página (0 si ninguna).`,
      responseMimeType: "application/json",
      responseSchema: en ? ENGLISH_SCHEMA : SCHEMA,
      temperature: 0,
      maxOutputTokens: 400,
      thinkingConfig: { thinkingLevel: ThinkingLevel.MINIMAL },
      abortSignal: signal,
    },
  });
  const parsed = parseJsonObject<{ label?: string; summary?: string; explanation?: string; consensus?: string; source?: number; quote?: string }>(res.text ?? "");
  const page = pages[(parsed?.source ?? 0) - 1];
  const passage = page && literalPassage(parsed?.quote ?? "", page.text);
  let label = asLabel(parsed?.label);
  let note: string | undefined;
  // The code, not the model, decides whether the evidence exists.
  if (label !== "sin_datos" && !passage) {
    label = "sin_datos";
    note = en ? "The quote wasn’t found on the page, so the verdict was discarded." : "La cita del modelo no aparece en la página; se descarta la etiqueta.";
  }
  const shown = page && passage && label !== "sin_datos";
  const stance = shown ? stanceOf(label, input.claim, passage) : undefined;
  return {
    label,
    summary: (parsed?.summary ?? "").trim() || (en ? "No clear evidence was found." : "No se encontraron datos claros."),
    explanation: label !== "sin_datos" ? parsed?.explanation?.trim() : undefined,
    ...(en && shown && typeof parsed?.consensus === "string" && parsed.consensus.trim() && { consensus: parsed.consensus.trim() }),
    // The page's title and address go with its words: its licence (CC BY-SA) asks for the attribution.
    sources: shown ? [{ title: `Wikipedia: ${page.title}`, url: page.url, quote: passage, ...(stance && { stance }) }] : [],
    ...(!shown && { passageGap: "no_encontrado" as const }),
    verifier: "wikipedia",
    note,
  };
}
