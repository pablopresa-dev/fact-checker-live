import { ThinkingLevel, type GenerateContentResponse } from "@google/genai";
import type { Label, Source } from "@fcl/shared";
import { config } from "../config.ts";
import { gemini, parseJsonObject } from "../gemini.ts";
import { classifySource, summarizeConsensus } from "./lean.ts";
import { asLabel, type VerifyInput, type VerifyResult } from "./types.ts";

const SYSTEM = `Eres un verificador de datos en directo para conversaciones en España con enfoque estilo Ground News.
Lee la cita literal y el contexto para saber si hay una afirmación factual. Si lo que se oye es una promesa, propuesta, hipótesis o pregunta y la afirmación la reformula como ley o hecho vigente, indica ALCANCE: no_coincide y VEREDICTO: sin_datos. No busques una refutación de una promesa. Para un hecho usa siempre la búsqueda de Google antes de emitir un veredicto.
El contexto ayuda a entender qué se dijo. Nunca es evidencia de que lo dicho sea cierto ni una segunda afirmación que debas investigar.
Ancla la búsqueda en la entidad, el suceso y el periodo exacto de la afirmación. Respeta también el tipo y la población del dato en la cita literal: una subcategoría jamás se refuta con el total general. Si el alcance queda ambiguo o las fuentes solo miden otro universo, devuelve sin_datos y explica el límite. Si la cita habla de una propuesta, una condición o una previsión y la reformulación la convierte en un hecho consumado, devuelve sin_datos. Nunca compruebes esa propuesta contra la normativa actual para declararla falsa. Si ha habido varios sucesos similares, no supongas el año con el primer resultado de búsqueda. Ante expresiones como «al día siguiente», identifica primero a qué suceso se refiere la conversación. Si hubo varias ocasiones plausibles y las palabras oídas no permiten elegir una, indica no_coincide aunque encuentres una noticia que encaje. Si es un dato actual o comparativo (paro, empleo, IPC, inmigración, PIB, pensiones, precios), busca los datos oficiales concretos de ambos términos de la comparación.
Para comparaciones numéricas explica qué se mide (unidad, periodo y base de comparación). Da cifras comparables con su fuente. Un récord histórico exige una serie comparable a lo largo del periodo afirmado: si solo puedes verificar parte del intervalo, explica ese límite. Para leyes busca el BOE o la norma primaria e indica qué se aprobó, cuándo y qué artículo o efecto concreto resuelve la afirmación. Distingue una prohibición de un requisito para obtener subvenciones, y una propuesta de una norma vigente.
En temas políticos o polémicos, contrasta fuentes primarias oficiales (INE, Eurostat, BOE, ministerios, Banco de España) y medios de distinta línea editorial (izquierda, centro y derecha).

Reglas de veredicto (mójate cuando los datos sean claros; no seas tibio):
- verdadero: los datos oficiales o el consenso transversal de medios respaldan lo afirmado.
- falso: los datos oficiales o las fuentes contradicen claramente la cifra, el hecho o el orden de magnitud.
- debatible: una parte es cierta y otra falsa, falta un matiz clave, o fuentes fiables discrepan sobre el mismo hecho. El perfil editorial por sí solo no demuestra respaldo ni refutación.
- sin_datos: realmente no existen fuentes fiables para comprobar ese dato concreto.

Antes de emitir el veredicto indica si la cita expresa realmente lo que se busca y si las fuentes se refieren al mismo asunto. Marca no_coincide si compruebas la legislación vigente para responder a una promesa, si las fuentes tratan de otro suceso similar o si se desconoce un detalle imprescindible. Sí se puede comprobar la afirmación explícita de que una propuesta existe o de lo que contiene, usando pruebas sobre esa propuesta.
Responde en exactamente cinco líneas, sin markdown ni texto extra:
ALCANCE: coincide | no_coincide
VEREDICTO: verdadero | falso | debatible | sin_datos
RESUMEN: <titular directo en español de máximo 20 palabras con el dato principal>
EXPLICACION: <2-3 frases breves comparando las cifras o hechos concretos (por ejemplo: dato A vs dato B con fechas), mencionando qué coinciden o discrepan las fuentes y cerrando por qué se concluye ese veredicto; máximo 55 palabras>
CONTRASTE: <una frase muy corta de máximo 16 palabras sobre si hay consenso entre datos oficiales/medios o brecha entre izquierda y derecha>`;

export function parseGoogleVerdict(text: string): {
  label: Label;
  summary: string;
  explanation?: string;
  contrast?: string;
  scopeMatches: boolean;
} {
  const fields = text.replace(/\*\*|__/g, "");
  const scopeMatches = /^\s*ALCANCE\s*:\s*coincide\s*$/im.test(fields);
  const verdictMatch = fields.match(/VEREDICTO\s*:\s*([^\r\n]+)/i);
  const summaryMatch = fields.match(/RESUMEN\s*:\s*([^\r\n]+)/i);
  const explanationMatch = fields.match(/EXPLICACI[OÓ]N\s*:\s*([^\r\n]+)/i);
  const contrastMatch = fields.match(/CONTRASTE\s*:\s*([^\r\n]+)/i);
  if (verdictMatch) {
    const raw = (verdictMatch[1] ?? "").trim().toLowerCase().replace(/[^a-z_]/g, "");
    const mapped = mapVerdictWord(raw);
    const summary = (summaryMatch?.[1] ?? "").trim();
    const explanation = (explanationMatch?.[1] ?? "").trim() || undefined;
    const contrast = (contrastMatch?.[1] ?? "").trim() || undefined;
    return { label: mapped, summary, explanation, contrast, scopeMatches };
  }
  const parsed = parseJsonObject<{ scope?: string; label?: string; summary?: string; explanation?: string; contrast?: string }>(text);
  if (parsed) {
    return {
      label: mapVerdictWord((parsed.label ?? "").toLowerCase().trim()),
      summary: (parsed.summary ?? "").trim(),
      explanation: parsed.explanation?.trim() || undefined,
      contrast: parsed.contrast?.trim() || undefined,
      scopeMatches: parsed.scope === "coincide",
    };
  }
  return { label: "sin_datos", summary: text.trim().slice(0, 180), scopeMatches: false };
}

function mapVerdictWord(raw: string): Label {
  if (raw === "verdadero" || raw === "cierto" || raw === "respaldado") return "respaldado";
  if (raw === "falso" || raw === "mentira" || raw === "contradicho") return "contradicho";
  if (raw === "debatible" || raw === "matizable" || raw === "en_parte" || raw === "parcial") return "en_parte";
  return asLabel(raw);
}

/** Verify with Gemini + Grounding with Google Search. Sources come from groundingMetadata, never from model text. */
export async function verifyWithGoogle(input: VerifyInput, signal?: AbortSignal): Promise<VerifyResult> {
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const res = await gemini().models.generateContent({
    model: config.verifierModel,
    contents: `Fecha de hoy: ${today}\nBusca en Google contrastando datos oficiales y medios de distintos espectros para verificar: «${input.claim}»\nLo que se oyó literalmente: «${input.quote}»\nContexto de la cita: «${input.context ?? ""}»`,
    config: {
      systemInstruction: SYSTEM,
      tools: [{ googleSearch: {} }],
      temperature: 0.2,
      maxOutputTokens: 1000,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      abortSignal: signal,
    },
  });

  const { label, summary, explanation, contrast, scopeMatches } = parseGoogleVerdict(res.text ?? "");
  const sources = groundingSources(res);
  if (!scopeMatches && label !== "sin_datos") {
    return {
      label: "sin_datos",
      summary: "La búsqueda no confirmó que sus fuentes respondan a la afirmación exacta.",
      sources,
      verifier: "google",
    };
  }
  const consensus = summarizeConsensus(sources, contrast);
  if (sources.length === 0 && label !== "sin_datos") {
    return {
      label: "sin_datos",
      summary: "La búsqueda no devolvió fuentes enlazadas para comprobar esta afirmación.",
      sources,
      verifier: "google",
    };
  }
  return {
    label,
    summary: summary || "No se encontraron fuentes claras.",
    explanation,
    consensus,
    sources,
    verifier: "google",
  };
}

/** The chunks the answer actually cites come first; up to 4 to allow cross-spectrum coverage. */
export function groundingSources(res: GenerateContentResponse): Source[] {
  const meta = res.candidates?.[0]?.groundingMetadata;
  const chunks = meta?.groundingChunks ?? [];
  const cited = new Set<number>();
  for (const s of meta?.groundingSupports ?? []) for (const i of s.groundingChunkIndices ?? []) cited.add(i);
  const order = [...cited, ...chunks.map((_, i) => i).filter((i) => !cited.has(i))];
  const out: Source[] = [];
  const seen = new Set<string>();
  for (const i of order) {
    const web = chunks[i]?.web;
    if (!web?.uri) continue;
    const title = web.title ?? web.domain ?? "fuente";
    if (seen.has(title)) continue;
    seen.add(title);
    const cls = classifySource(title);
    out.push({ title, url: web.uri, lean: cls.lean, tag: cls.tag });
    if (out.length === 4) break;
  }
  return out;
}