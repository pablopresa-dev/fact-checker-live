import { ThinkingLevel, type GenerateContentResponse } from "@google/genai";
import type { Label, Source } from "@fcl/shared";
import { config } from "../config.ts";
import { gemini, parseJsonObject } from "../gemini.ts";
import { classifySource, summarizeConsensus } from "./lean.ts";
import { asLabel, type VerifyInput, type VerifyResult } from "./types.ts";

const SYSTEM = `Eres un verificador de datos en directo para conversaciones en España con enfoque estilo Ground News.
Lee la cita literal y el contexto para saber si hay una afirmación factual. Si lo que se oye es una promesa, propuesta, hipótesis o pregunta y la afirmación la reformula como ley o hecho vigente, indica ALCANCE: no_coincide y VEREDICTO: sin_datos. No busques una refutación de una promesa. Para un hecho usa siempre la búsqueda de {BUSCADOR} antes de emitir un veredicto.
El contexto ayuda a entender qué se dijo. Nunca es evidencia de que lo dicho sea cierto ni una segunda afirmación que debas investigar.
Ancla la búsqueda en la entidad, el suceso y el periodo exacto de la afirmación. Respeta también el tipo y la población del dato en la cita literal: una subcategoría jamás se refuta con el total general. Si el alcance queda ambiguo o las fuentes solo miden otro universo, devuelve sin_datos y explica el límite. Si la cita habla de una propuesta, una condición o una previsión y la reformulación la convierte en un hecho consumado, devuelve sin_datos. Nunca compruebes esa propuesta contra la normativa actual para declararla falsa. Si ha habido varios sucesos similares, no supongas el año con el primer resultado de búsqueda. Ante expresiones como «al día siguiente», identifica primero a qué suceso se refiere la conversación. Si hubo varias ocasiones plausibles y las palabras oídas no permiten elegir una, indica no_coincide aunque encuentres una noticia que encaje. Si es un dato actual o comparativo (paro, empleo, IPC, inmigración, PIB, pensiones, precios), busca los datos oficiales concretos de ambos términos de la comparación.
Para comparaciones numéricas explica qué se mide (unidad, periodo y base de comparación). Da cifras comparables con su fuente. Un récord histórico exige una serie comparable a lo largo del periodo afirmado: si solo puedes verificar parte del intervalo, explica ese límite. Para leyes busca el BOE o la norma primaria e indica qué se aprobó, cuándo y qué artículo o efecto concreto resuelve la afirmación. Distingue una prohibición de un requisito para obtener subvenciones, y una propuesta de una norma vigente.
En temas políticos o polémicos, contrasta fuentes primarias oficiales (INE, Eurostat, BOE, ministerios, Banco de España) y medios de distinta línea editorial (izquierda, centro y derecha).

Reglas de veredicto. Antes de decidir, separa lo esencial de los detalles:
- Núcleo: que ocurrió, quién lo hizo o lo dijo, el sentido de la cifra (sube o baja, más o menos) y su orden de magnitud.
- Detalles: la cifra exacta, el puesto en una clasificación, la fecha, el motivo o las palabras exactas, la base de comparación.
Mójate cuando los datos sean claros:
- verdadero: el núcleo y los detalles coinciden con las fuentes. Una cifra redondeada cuenta como igual si quien habla aproxima («unos», «casi», «más de», «sobre») o el redondeo es natural (10,4 % ≈ «un 10 %»). Las proporciones dichas de palabra («duplicar», «la mitad», «el triple») también son aproximaciones: pasar de 40 a 78 es duplicar. Si el periodo es impreciso («estos años», «ahora»), júzgalo con el periodo reciente que encaja, no con toda la historia.
- falso: el núcleo es falso: no ocurrió, ocurrió lo contrario, la cifra está en otro orden de magnitud o se aleja más de un 25 % del dato comparable, o lo que se dice de «todos», «nunca» o «siempre» no se cumple para una parte importante.
- debatible: el núcleo es cierto pero falla un detalle: una cifra que se aleja poco (4 % frente a 4,2 %), otro puesto en una clasificación o un puesto que cambia según se mida (en euros o en % del PIB), el motivo o las palabras de una crítica, o dos cifras que no salen de la misma base. También si fuentes fiables discrepan sobre el mismo dato. El perfil editorial por sí solo no demuestra respaldo ni refutación.
  Es debatible, no verdadero ni falso, cuando el resultado depende de la elección: del año o el periodo, de la métrica o del denominador (una clasificación que cambia entre % del PIB, euros absolutos o euros por habitante; una cifra que solo se cumple en un año concreto). Entonces marca DETALLES: segun_medida. También es debatible si el núcleo es cierto pero lleva un extremo más lejos de lo que dicen los datos («el que más», «nunca», «todos» cuando solo vale para parte) o falla un detalle relevante. En la explicación di qué parte coincide y qué matiz falla.
  Reserva verdadero para coincidencias sólidas con cualquier medida razonable y falso para un núcleo claramente falso.
- sin_datos: no hay fuentes fiables sobre ese dato concreto. Que no encuentres respaldo no es una contradicción.
Un supuesto o un ejemplo ilustrativo («si te suben un tanto por ciento…», «supongamos que…», «imagina que…») que no afirma un dato histórico ni una norma real no se comprueba: ALCANCE: no_coincide y VEREDICTO: sin_datos, nunca falso, aunque las cuentas del ejemplo no salgan con datos reales.
Una afirmación que solo describe lo que alguien dijo, mencionó o planteó en esta conversación («el hablante hace referencia a…», «el entrevistado menciona…») no afirma ningún dato: ALCANCE: no_coincide y VEREDICTO: sin_datos.
Si la afirmación es que alguien dijo, criticó, pidió o votó algo, comprueba que lo hizo (declaraciones, entrevistas, redes, actas), no si tenía razón: el núcleo es que lo dijo o lo hizo; el motivo y las palabras exactas son detalles, y una paráfrasis fiel de lo que dijo cuenta como DETALLES: exactos. Una clasificación entre comunidades o países se compara con la medida habitual (% del PIB, por habitante); una tendencia sin medida («los precios suben», «más empleo que nunca») se juzga en euros corrientes, salvo que la frase pida otra. Antes de dar por falsa una cifra de recaudación, gasto o deuda, compárala con las bases habituales (Estado o todas las administraciones, con o sin cotizaciones): si encaja con una de ellas, es debatible.
Lo que quien habla dice en esta conversación no es prueba de sí mismo. Las noticias que recogen esta entrevista o debate («X afirmó en la entrevista que…», «X negó ante…») no confirman ni desmienten lo que dice. Si de lo que el hablante cuenta de sí mismo solo hay sus propias declaraciones, NUCLEO: dudoso. Si la reformulación dice que el hablante afirma o niega algo, comprueba lo que afirma o niega, no que lo dijo. Una promesa o un plan de quien habla («bajaremos el IVA», «vamos a construir») no se comprueba, ni si se cumplirá ni que lo haya propuesto, salvo que la frase diga expresamente que la propuesta existe.

Antes de emitir el veredicto indica si la cita expresa realmente lo que se busca y si las fuentes se refieren al mismo asunto. Marca no_coincide si compruebas la legislación vigente para responder a una promesa, si las fuentes tratan de otro suceso similar o si se desconoce un detalle imprescindible. Sí se puede comprobar la afirmación explícita de que una propuesta existe o de lo que contiene, usando pruebas sobre esa propuesta.
Responde en exactamente siete líneas, sin markdown ni texto extra:
ALCANCE: coincide | no_coincide
NUCLEO: cierto | falso | dudoso
DETALLES: exactos | inexactos | segun_medida | no_aplica
VEREDICTO: verdadero | falso | debatible | sin_datos
RESUMEN: <titular directo en español de máximo 20 palabras con el dato principal>
EXPLICACION: <2-3 frases breves comparando las cifras o hechos concretos (por ejemplo: dato A vs dato B con fechas), mencionando qué coinciden o discrepan las fuentes y cerrando por qué se concluye ese veredicto; máximo 55 palabras>
CONTRASTE: <una frase muy corta de máximo 16 palabras sobre si hay consenso entre datos oficiales/medios o brecha entre izquierda y derecha>`;

/** The verifier's instructions, naming the search engine the model has. Every verifier gets the same rules. */
export function verifierInstructions(searchEngine = "Google"): string {
  return SYSTEM.replaceAll("{BUSCADOR}", searchEngine);
}

/** The request text for one claim. */
export function verifierRequest(input: VerifyInput, searchEngine = "Google"): string {
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  return `Fecha de hoy: ${today}\nBusca en ${searchEngine} contrastando datos oficiales y medios de distintos espectros para verificar: «${input.claim}»\nLo que se oyó literalmente: «${input.quote}»\nContexto de la cita: «${input.context ?? ""}»`;
}

export type Core = "cierto" | "falso" | "dudoso";
/** segun_medida: the answer changes with the period, the metric or the denominator chosen. */
export type Details = "exactos" | "inexactos" | "segun_medida" | "no_aplica";

export function parseGoogleVerdict(text: string): {
  label: Label;
  summary: string;
  explanation?: string;
  contrast?: string;
  scopeMatches: boolean;
  core?: Core;
  details?: Details;
} {
  const fields = text.replace(/\*\*|__/g, "");
  const scopeMatches = /^\s*ALCANCE\s*:\s*coincide\s*$/im.test(fields);
  const core = fields.match(/^\s*N[UÚ]CLEO\s*:\s*(cierto|falso|dudoso)\b/im)?.[1]?.toLowerCase() as Core | undefined;
  const details = fields.match(/^\s*DETALLES\s*:\s*(exactos|inexactos|no_aplica|seg[uú]n[_ ]medida)(?![\p{L}_])/imu)?.[1]
    ?.toLowerCase().replace("ú", "u").replace(" ", "_") as Details | undefined;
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
    return { label: reconcileVerdict(mapped, core, details), summary, explanation, contrast, scopeMatches, core, details };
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

/**
 * Keeps the label consistent with the model's own reading of the core and the details. "Falso" needs a false core:
 * a true core with a wrong detail (2 % for 2,1 %, the third for the fourth, the wrong reason) is "en parte", and an
 * unclear core is no label. "Verdadero" needs a true core and no wrong detail. A claim whose answer depends on the
 * period, the metric or the denominator chosen (a ranking by % of GDP, in euros or per head) is "en parte", unless the
 * core is false under every measure.
 */
export function reconcileVerdict(label: Label, core?: Core, details?: Details): Label {
  if (label === "contradicho") {
    if (core === "cierto") return "en_parte";
    if (core === "dudoso") return "sin_datos";
    if (details === "segun_medida" && core !== "falso") return "en_parte";
  }
  if (label === "respaldado") {
    if (core === "falso" || core === "dudoso") return "sin_datos";
    if (details === "inexactos" || details === "segun_medida") return "en_parte";
  }
  return label;
}

function mapVerdictWord(raw: string): Label {
  if (raw === "verdadero" || raw === "cierto" || raw === "respaldado") return "respaldado";
  if (raw === "falso" || raw === "mentira" || raw === "contradicho") return "contradicho";
  if (raw === "debatible" || raw === "matizable" || raw === "en_parte" || raw === "parcial") return "en_parte";
  return asLabel(raw);
}

/** Verify with Gemini + Grounding with Google Search. Sources come from groundingMetadata, never from model text. */
export async function verifyWithGoogle(input: VerifyInput, signal?: AbortSignal): Promise<VerifyResult> {
  const res = await gemini().models.generateContent({
    model: config.verifierModel,
    contents: verifierRequest(input),
    config: {
      systemInstruction: verifierInstructions(),
      tools: [{ googleSearch: {} }],
      temperature: 0.2,
      maxOutputTokens: 1000,
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      abortSignal: signal,
    },
  });

  return finishVerdict(res.text ?? "", groundingSources(res), "google");
}

/**
 * Turns the model's seven-line answer and the sources its search returned into the card's result. An answer without
 * linked sources, or whose sources do not match the claim's scope, is no label: the model's own memory is not evidence.
 */
export function finishVerdict(text: string, sources: Source[], verifier: VerifyResult["verifier"]): VerifyResult {
  const { label, summary, explanation, contrast, scopeMatches } = parseGoogleVerdict(text);
  if (!scopeMatches && label !== "sin_datos") {
    return {
      label: "sin_datos",
      summary: "La búsqueda no confirmó que sus fuentes respondan a la afirmación exacta.",
      sources,
      verifier,
    };
  }
  const consensus = summarizeConsensus(sources, contrast);
  if (sources.length === 0 && label !== "sin_datos") {
    return {
      label: "sin_datos",
      summary: "La búsqueda no devolvió fuentes enlazadas para comprobar esta afirmación.",
      sources,
      verifier,
    };
  }
  return {
    label,
    summary: summary || "No se encontraron fuentes claras.",
    explanation,
    consensus,
    sources,
    verifier,
  };
}

/** A search hit alone is not evidence. Only return web links cited by an answer segment. */
export function groundingSources(res: GenerateContentResponse): Source[] {
  const meta = res.candidates?.[0]?.groundingMetadata;
  const chunks = meta?.groundingChunks ?? [];
  const cited = new Set<number>();
  for (const s of meta?.groundingSupports ?? []) for (const i of s.groundingChunkIndices ?? []) cited.add(i);
  const out: Source[] = [];
  const seen = new Set<string>();
  const urls = new Set<string>();
  for (const i of cited) {
    const web = chunks[i]?.web;
    if (!web?.uri || !/^https?:\/\//i.test(web.uri) || !URL.canParse(web.uri)) continue;
    const title = web.title ?? web.domain ?? "fuente";
    if (seen.has(title) || urls.has(web.uri)) continue;
    urls.add(web.uri);
    seen.add(title);
    const cls = classifySource(title);
    out.push({ title, url: web.uri, lean: cls.lean, tag: cls.tag });
    if (out.length === 4) break;
  }
  return out;
}
