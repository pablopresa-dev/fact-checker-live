import { isPublicUrl } from "./safe-url.ts";
import { chargeSearch } from "../limits.ts";
import { ThinkingLevel, type GenerateContentParameters, type GenerateContentResponse, type GroundingMetadata } from "@google/genai";
import type { Label, Source, UiLocale } from "@fcl/shared";
import { config, type Thinking } from "../config.ts";
import { gemini, parseJsonObject } from "../gemini.ts";
import { classifySource, isFactChecker, isBlockedSource, normalizeHost, sourceTier, summarizeConsensus, type SourceTier } from "./lean.ts";
import type { StreamMarks } from "./lanes.ts";
import { HeadlineWatcher } from "./stream.ts";
import { settleVerdict, type Checked } from "./summary-checks.ts";
import { asLabel, type VerifyInput, type VerifyPartial, type VerifyResult } from "./types.ts";

const SYSTEM = `Eres un verificador de datos en directo para conversaciones en España con enfoque estilo Ground News.
Lee la cita literal y el contexto para saber si hay una afirmación factual. Si lo que se oye es una promesa, propuesta, hipótesis o pregunta y la afirmación la reformula como ley o hecho vigente, indica ALCANCE: no_coincide y VEREDICTO: sin_datos. No busques una refutación de una promesa. Para un hecho usa siempre la búsqueda de {BUSCADOR} antes de emitir un veredicto.
El contexto solo ayuda a entender qué se dijo: no es evidencia ni una segunda afirmación que debas investigar.
Ancla la búsqueda en la entidad, el suceso y el periodo exacto de la afirmación. Respeta también el tipo y la población del dato en la cita literal: una subcategoría jamás se refuta con el total general. Si el alcance queda ambiguo o las fuentes solo miden otro universo, devuelve sin_datos y explica el límite. Si la cita habla de una propuesta, una condición o una previsión y la reformulación la convierte en un hecho consumado, devuelve sin_datos. Nunca compruebes esa propuesta contra la normativa actual para declararla falsa. Si ha habido varios sucesos similares, no supongas el año con el primer resultado de búsqueda. Ante expresiones como «al día siguiente», identifica primero a qué suceso se refiere la conversación. Si hubo varias ocasiones plausibles y las palabras oídas no permiten elegir una, indica no_coincide aunque encuentres una noticia que encaje. Si es un dato actual o comparativo, busca los datos oficiales concretos, de ambos términos si es una comparación.
En una comparación coteja indicador, unidad, denominador, ámbito y periodo, y la cifra inicial y la final, cada una en su fecha. Si el cambio se atribuye a una gestión o a una ley, aunque la cita no diga de cuánto partía, compara con el dato de cuando empezó y ponlo fechado en el RESUMEN; un mínimo o un cierre posterior es otro dato. Si no lo encuentras, NUCLEO: dudoso. Un récord histórico exige una serie comparable a lo largo del periodo afirmado: si solo puedes verificar parte del intervalo, explica ese límite. Para leyes busca el BOE o la norma primaria e indica qué se aprobó, cuándo y qué artículo o efecto concreto resuelve la afirmación. Distingue una prohibición de un requisito para obtener subvenciones, y una propuesta de una norma vigente.
En temas políticos o polémicos, contrasta también medios de distinta línea editorial (izquierda, centro y derecha).
Prioriza fuentes primarias oficiales (BOE, INE, ministerios, OCDE, Eurostat, sentencias) y medios o verificadores humanos consolidados frente a vídeos de YouTube, foros o resumidores automáticos de IA.

Reglas de veredicto. Antes de decidir, separa lo esencial de los detalles:
- Núcleo: que ocurrió, quién lo hizo o lo dijo, el sentido de la cifra (sube o baja, más o menos) y su orden de magnitud; también ser «el que más» de un ámbito, o de cuánto partía un cambio que se atribuye a alguien.
- Detalles: la cifra exacta, el puesto en una clasificación, la fecha, el motivo o las palabras exactas, si no son el núcleo.
Mójate cuando los datos sean claros:
- verdadero: el núcleo y los detalles coinciden con las fuentes. Una cifra redondeada cuenta como igual si quien habla aproxima («unos», «casi», «más de», «sobre») o el redondeo es natural (10,4 % ≈ «un 10 %»). Las proporciones dichas de palabra («duplicar», «la mitad», «el triple») también son aproximaciones: pasar de 40 a 78 es duplicar. Si el periodo es impreciso («estos años», «ahora»), júzgalo con el periodo reciente que encaja, no con toda la historia.
- falso: el núcleo es falso: no ocurrió, ocurrió lo contrario, la cifra está en otro orden de magnitud o se aleja más de un 25 % del dato comparable, o lo que se dice de «todos», «nunca» o «siempre» no se cumple para una parte importante. También si se dice «el que más» de un ámbito y una fuente muestra que otro lo supera en el mismo indicador, ámbito y periodo: liderar solo una parte no basta.
- debatible: el núcleo es cierto pero falla un detalle: una cifra que se aleja poco (4 % frente a 4,2 %), otro puesto en una clasificación, un «todos» o «nunca» con pocas excepciones, el motivo o las palabras de una crítica, o dos cifras que no salen de la misma base. También si fuentes fiables discrepan sobre el mismo dato. El perfil editorial por sí solo no demuestra respaldo ni refutación.
  Es debatible cuando el resultado depende del periodo, la métrica o el denominador elegidos (una clasificación que cambia entre % del PIB, euros absolutos o euros por habitante; una cifra que solo se cumple en un año concreto). Entonces marca DETALLES: segun_medida. En la explicación di qué parte coincide y qué matiz falla.
  Reserva verdadero para coincidencias sólidas con cualquier medida razonable y falso para un núcleo claramente falso.
- sin_datos: no hay fuentes fiables sobre ese dato concreto. Que no encuentres respaldo, o que solo tengas el dato de una parte del ámbito, no es una contradicción.
Un supuesto o un ejemplo ilustrativo («si te suben un tanto por ciento…», «supongamos que…», «imagina que…») que no afirma un dato histórico ni una norma real no se comprueba: ALCANCE: no_coincide y VEREDICTO: sin_datos, nunca falso, aunque las cuentas del ejemplo no salgan con datos reales.
Una afirmación que solo describe lo que alguien dijo, mencionó o planteó en esta conversación («el hablante hace referencia a…», «el entrevistado menciona…») no afirma ningún dato: ALCANCE: no_coincide y VEREDICTO: sin_datos.
Si la afirmación es que alguien dijo, criticó, pidió o votó algo, comprueba que lo hizo (declaraciones, entrevistas, redes, actas), no si tenía razón: el núcleo es que lo dijo o lo hizo; el motivo y las palabras exactas son detalles, y una paráfrasis fiel de lo que dijo cuenta como DETALLES: exactos. Una clasificación entre comunidades o países se compara con la medida habitual (% del PIB, por habitante); una tendencia sin medida («los precios suben», «más empleo que nunca») se juzga en euros corrientes, salvo que la frase pida otra. Antes de dar por falsa una cifra de recaudación, gasto o deuda, compárala con las bases habituales (Estado o todas las administraciones, con o sin cotizaciones): si encaja con una de ellas, es debatible.
Lo que quien habla dice en esta conversación no es prueba de sí mismo. Las noticias que recogen esta entrevista o debate («X afirmó en la entrevista que…», «X negó ante…») no confirman ni desmienten lo que dice. Si la afirmación es un hecho y solo encuentras que esa frase se pronunció («X pronunció esta frase en el debate»), eso no prueba nada: NUCLEO: dudoso. Si de lo que el hablante cuenta de sí mismo solo hay sus propias declaraciones, NUCLEO: dudoso. Si la reformulación dice que el hablante afirma o niega algo, comprueba lo que afirma o niega, no que lo dijo. Una promesa o un plan de quien habla («bajaremos el IVA», «vamos a construir») no se comprueba, ni si se cumplirá ni que lo haya propuesto, salvo que la frase diga expresamente que la propuesta existe.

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
export function verifierInstructions(searchEngine = "Google", locale: UiLocale = "es"): string {
  const instructions = SYSTEM.replaceAll("{BUSCADOR}", searchEngine);
  if (locale !== "en") return instructions;
  return instructions.replace("conversaciones en España", "conversaciones").replace("en español", "en inglés")
    .replace("Responde en exactamente", "Write all user-facing prose (summary, explanation and consensus when requested) in clear, concise, natural English, even for a non-English claim or source. Keep the field names and closed verdict values exactly as specified. Use primary sources for the relevant jurisdiction.\nResponde en exactamente");
}

/**
 * The same rules and the same seven lines, with the two that come after the headline cut short: the links arrive with
 * the last piece of the answer, so every word written there delays the card. The explanation still gives the date of
 * a starting figure, which settleVerdict looks for. A test fails if the wording above changes and this stops cutting.
 */
export function briefInstructions(locale: UiLocale = "es"): string {
  return verifierInstructions("Google", locale)
    .replace(/(\nEXPLICACION: )<[^>]*>/, "$1<una sola frase de máximo 20 palabras con el dato que decide y su fecha; si hay una cifra de partida, también la suya; no repitas el RESUMEN>")
    .replace(/(\nCONTRASTE: )<[^>]*>/, "$1<máximo 6 palabras: si hay consenso o discrepancia>");
}

/** The request text for one claim. */
export function verifierRequest(input: VerifyInput, searchEngine = "Google"): string {
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  return `Fecha de hoy: ${today}\nBusca en ${searchEngine} contrastando datos oficiales y medios de distintos espectros para verificar: «${input.claim}»\nLo que se oyó literalmente: «${input.quote}»\nContexto de la cita: «${input.context ?? ""}»`;
}

/**
 * The request for the single retry, after an answer that could not be read or that gave a verdict without citing the
 * search. It insists on the search and on the seven plain lines.
 */
export function verifierRetryRequest(input: VerifyInput, searchEngine = "Google"): string {
  return `${verifierRequest(input, searchEngine)}

IMPORTANTE: tu respuesta anterior no se pudo usar. Usa obligatoriamente la búsqueda de ${searchEngine} y basa el veredicto solo en las fuentes que encuentres, no en tu memoria. Responde estrictamente en las siete líneas pedidas (ALCANCE, NUCLEO, DETALLES, VEREDICTO, RESUMEN, EXPLICACION, CONTRASTE), sin bloques de código, sin JSON y sin escribir llamadas a herramientas como texto.`;
}

/** Shown on the card when the verifier's answer cannot be read. Raw model output never reaches the card. */
export const MALFORMED_SUMMARY = "No se pudo interpretar la respuesta del verificador.";

/** Tool calls, code or JSON leaking into a field that the card shows as prose. */
const TECHNICAL_TEXT = /\bcall\s*:|[{}]|```|\btool_code\b|\bprint\s*\(|\bgoogle_search\b|\bgoogle:search\b/i;

export function looksTechnical(text: string | undefined): boolean {
  return !!text && TECHNICAL_TEXT.test(text);
}

/** Drops a prose field that carries code or a tool call. */
function cleanProse(text: string | undefined): string | undefined {
  const t = text?.trim();
  return t && !looksTechnical(t) ? t : undefined;
}

export type Core = "cierto" | "falso" | "dudoso";
/** segun_medida: the answer changes with the period, the metric or the denominator chosen. */
export type Details = "exactos" | "inexactos" | "segun_medida" | "no_aplica";

export interface ParsedVerdict {
  label: Label;
  summary: string;
  explanation?: string;
  contrast?: string;
  scopeMatches: boolean;
  core?: Core;
  details?: Details;
  /** The code changed the model's own verdict to fit its reading of the core and the details. */
  adjusted?: boolean;
  /** The answer follows neither the seven lines nor JSON, or carries code or a tool call where prose belongs. */
  malformed?: boolean;
}

export function parseGoogleVerdict(text: string): ParsedVerdict {
  const fields = text.replace(/\*\*|__/g, "");
  // «coincide.» or a short remark after the word counts; «no_coincide» and the echoed template «coincide | no_coincide» do not.
  const scopeMatches = /^\s*ALCANCE\s*:\s*coincide\b(?![^\r\n]*no_coincide)/im.test(fields);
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
    const rawSummary = (summaryMatch?.[1] ?? "").trim();
    if (looksTechnical(verdictMatch[1]) || looksTechnical(rawSummary)) return malformedVerdict();
    return {
      label: reconcileVerdict(mapped, core, details),
      summary: rawSummary,
      explanation: cleanProse(explanationMatch?.[1]),
      contrast: cleanProse(contrastMatch?.[1]),
      scopeMatches,
      core,
      details,
      adjusted: reconcileVerdict(mapped, core, details) !== mapped,
    };
  }
  const parsed = parseJsonObject<{ scope?: unknown; label?: unknown; summary?: unknown; explanation?: unknown; contrast?: unknown }>(text);
  if (parsed && typeof parsed === "object" && (typeof parsed.label === "string" || typeof parsed.summary === "string")) {
    const summary = typeof parsed.summary === "string" ? parsed.summary.trim() : "";
    if (looksTechnical(summary)) return malformedVerdict();
    return {
      label: mapVerdictWord(typeof parsed.label === "string" ? parsed.label.toLowerCase().trim() : ""),
      summary,
      explanation: typeof parsed.explanation === "string" ? cleanProse(parsed.explanation) : undefined,
      contrast: typeof parsed.contrast === "string" ? cleanProse(parsed.contrast) : undefined,
      scopeMatches: parsed.scope === "coincide",
    };
  }
  return malformedVerdict();
}

function malformedVerdict(): ParsedVerdict {
  return { label: "sin_datos", summary: MALFORMED_SUMMARY, scopeMatches: false, malformed: true };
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
export async function verifyWithGoogle(input: VerifyInput, signal?: AbortSignal, opts: GoogleOptions = {}): Promise<VerifyResult> {
  return verifyWithRetry(async (retry) => {
    const request: GenerateContentParameters = {
      model: config.verifierModel,
      contents: retry ? verifierRetryRequest(input) : verifierRequest(input),
      config: {
        systemInstruction: config.verifyBrief ? briefInstructions(input.locale) : verifierInstructions("Google", input.locale),
        tools: [{ googleSearch: {} }],
        temperature: 0.2,
        maxOutputTokens: 1000,
        thinkingConfig: { thinkingLevel: thinkingLevel(config.verifierThinking) },
        abortSignal: signal,
      },
    };
    chargeSearch();
    if (retry && opts.marks) opts.marks.retried = true;
    // The retry is not streamed: it only runs when the stream was cut or its answer was unusable.
    if (!retry && opts.onPartial) return streamAttempt(request, opts.onPartial, opts.marks, signal, input);
    const res = await gemini().models.generateContent(request);
    return { text: res.text ?? "", sources: groundingSources(res, input.locale), suggestions: searchSuggestions(res) };
  }, "google", signal, input);
}

export interface GoogleOptions {
  /** Streams the call and reports the headline as soon as its label is settled. */
  onPartial?: (partial: VerifyPartial) => void;
  marks?: StreamMarks;
}

export function thinkingLevel(level: Thinking): ThinkingLevel {
  return ThinkingLevel[level.toUpperCase() as Uppercase<Thinking>];
}

/**
 * One streamed call. A stream that breaks after the headline was shown still ends with that headline: the complete
 * lines and the sources received are enough for it. One that breaks earlier counts as an unusable answer, which
 * verifyWithRetry asks again.
 */
async function streamAttempt(
  request: GenerateContentParameters,
  onPartial: (partial: VerifyPartial) => void,
  marks: StreamMarks | undefined,
  signal?: AbortSignal,
  input?: VerifyInput,
): Promise<VerifierAttempt> {
  const t0 = performance.now();
  const elapsed = () => Math.round(performance.now() - t0);
  const stream = await gemini().models.generateContentStream(request);
  const watcher = new HeadlineWatcher(onPartial, input);
  const candidates: SourceCandidate[] = [];
  let text = "";
  let sources: Source[] = [];
  let finished = false;
  let suggestions: string | undefined;
  // Supports point into the list of links that came with them. If the API sends the two halves apart, they are paired.
  let links: GroundingMetadata["groundingChunks"];
  let early: GroundingMetadata["groundingSupports"];
  try {
    for await (const res of stream) {
      text += res.text ?? "";
      if (text && marks) marks.firstTextMs ??= elapsed();
      const meta = res.candidates?.[0]?.groundingMetadata;
      suggestions = searchSuggestions(res) ?? suggestions;
      const own = meta?.groundingChunks?.length ? meta.groundingChunks : undefined;
      const supports = meta?.groundingSupports?.length ? meta.groundingSupports : own && !links ? early : undefined;
      links = own ?? links;
      if (supports && !links) early = supports;
      const cited = citedLinks({ groundingChunks: links, groundingSupports: supports });
      if (cited.length) {
        candidates.push(...cited);
        sources = selectSources(candidates, 4, input?.locale);
        if (sources.length && marks) marks.sourcesMs ??= elapsed();
      }
      finished ||= !!res.candidates?.[0]?.finishReason;
      watcher.update(text, sources);
      if (watcher.written && marks) marks.headlineTextMs ??= elapsed();
      if (watcher.sent && marks) marks.headlineMs ??= elapsed();
    }
  } catch (err) {
    if (signal?.aborted) throw err;
    finished = false;
  }
  signal?.throwIfAborted();
  if (finished) return { text, sources, suggestions };
  if (marks) marks.cut = true;
  // A headline held for the explanation is decided with what arrived, so holding it never costs another call.
  if (watcher.waiting) watcher.update(text, sources, true);
  // Only whole lines: a sentence cut in half must not reach the card.
  return watcher.sent ? { text: text.slice(0, text.lastIndexOf("\n") + 1), sources, suggestions } : { text: "", sources: [], broken: true };
}

export interface VerifierAttempt {
  text: string;
  sources: Source[];
  /** See searchSuggestions. */
  suggestions?: string;
  /** The connection broke before there was an answer, so there is nothing to keep if the retry fails too. */
  broken?: boolean;
}

/**
 * An answer worth one more call: it could not be read, or it gave a verdict that matches the claim without citing a
 * single search result (the model answered from memory).
 */
export function shouldRetryVerdict(text: string, sources: Source[]): boolean {
  const parsed = parseGoogleVerdict(text);
  if (parsed.malformed) return true;
  return parsed.label !== "sin_datos" && parsed.scopeMatches && sources.length === 0;
}

/**
 * Runs one verifier call and, when its answer is unusable (see shouldRetryVerdict), at most one retry with the
 * stricter request. An aborted signal stops before the retry. When the retry fails or comes back malformed after a
 * readable first answer, the first answer is kept.
 */
export async function verifyWithRetry(
  attempt: (retry: boolean) => Promise<VerifierAttempt>,
  verifier: VerifyResult["verifier"],
  signal?: AbortSignal,
  input?: VerifyInput,
): Promise<VerifyResult> {
  const finish = ({ text, sources, suggestions }: VerifierAttempt): VerifyResult =>
    ({ ...finishVerdict(text, sources, verifier, input), ...(suggestions && { searchSuggestions: suggestions }) });
  const first = await attempt(false);
  if (!shouldRetryVerdict(first.text, first.sources)) return finish(first);
  signal?.throwIfAborted();
  let second: VerifierAttempt;
  try {
    second = await attempt(true);
  } catch (err) {
    if (signal?.aborted || first.broken) throw err;
    return finish(first);
  }
  const keepFirst = parseGoogleVerdict(second.text).malformed && !parseGoogleVerdict(first.text).malformed;
  return finish(keepFirst ? first : second);
}

/**
 * Turns the model's seven-line answer and the sources its search returned into the card's result. An answer without
 * linked sources, or whose sources do not match the claim's scope, is no label: the model's own memory is not evidence.
 * With the claim in `input`, a summary that does not support its own verdict corrects it (see summary-checks.ts).
 *
 * No source gets a quote here: these searches give links, and the text around them is the model's, not the page's.
 */
export function finishVerdict(
  text: string,
  sources: Source[],
  verifier: VerifyResult["verifier"],
  input?: Checked,
): VerifyResult {
  return { ...readVerdict(text, sources, verifier, input), ...(sources.length && { passageGap: "buscador" as const }) };
}

function readVerdict(text: string, sources: Source[], verifier: VerifyResult["verifier"], input?: Checked): VerifyResult {
  const en = input?.locale === "en";
  const parsed = parseGoogleVerdict(text);
  const { explanation, contrast, scopeMatches, core, adjusted, malformed } = parsed;
  const { label, summary, changed } = settleVerdict(input, parsed);
  if (!scopeMatches && parsed.label !== "sin_datos") {
    return {
      label: "sin_datos",
      summary: en ? "The sources may not address this exact claim." : "La búsqueda no confirmó que sus fuentes respondan a la afirmación exacta.",
      sources,
      verifier,
      doubtful: true,
    };
  }
  const consensus = summarizeConsensus(sources, contrast, input?.locale);
  if (sources.length === 0 && parsed.label !== "sin_datos") {
    return {
      label: "sin_datos",
      summary: en ? "The search returned no links to verify this claim." : "La búsqueda no devolvió fuentes enlazadas para comprobar esta afirmación.",
      sources,
      verifier,
      doubtful: true,
    };
  }
  if (changed) return { label, summary, sources, verifier, doubtful: true };
  // Out of scope (a promise, an example) is settled; missing data on a real claim is not. "En parte" is doubtful when
  // the model contradicted itself or when neither an official record nor a human fact-checker backs it.
  const primary = sources.some((s) => s.lean === "oficial" || isFactChecker(s.tag));
  const doubtful = label === "sin_datos" ? scopeMatches || !!malformed
    : label === "en_parte" ? !!adjusted || core !== "cierto" || !primary : false;
  return {
    label,
    summary: en && malformed ? "Could not read the verifier’s response." : summary || (en ? "No clear sources were found." : "No se encontraron fuentes claras."),
    explanation,
    consensus,
    sources,
    verifier,
    ...(doubtful ? { doubtful } : {}),
  };
}

/** Above this the suggestions are left out whole: cut HTML could show anything. Google's are a few KB. */
const MAX_SUGGESTIONS = 30_000;

/** Google's search suggestions of an answer, exactly as they came. */
export function searchSuggestions(res: GenerateContentResponse): string | undefined {
  const html = res.candidates?.[0]?.groundingMetadata?.searchEntryPoint?.renderedContent;
  return html && html.length <= MAX_SUGGESTIONS ? html : undefined;
}

/** A search hit alone is not evidence. Only return web links cited by an answer segment, the best four of them. */
export function groundingSources(res: GenerateContentResponse, locale: UiLocale = "es"): Source[] {
  return selectSources(citedCandidates(res), 4, locale);
}

/** Every web link cited by an answer segment, before choosing the ones for the card. */
export function citedCandidates(res: GenerateContentResponse): SourceCandidate[] {
  return citedLinks(res.candidates?.[0]?.groundingMetadata);
}

function citedLinks(meta: GroundingMetadata | undefined): SourceCandidate[] {
  const chunks = meta?.groundingChunks ?? [];
  const cited = new Set<number>();
  for (const s of meta?.groundingSupports ?? []) for (const i of s.groundingChunkIndices ?? []) cited.add(i);
  const candidates: SourceCandidate[] = [];
  for (const i of cited) {
    const web = chunks[i]?.web;
    if (!web?.uri || !isPublicUrl(web.uri)) continue;
    candidates.push({ title: web.title ?? web.domain ?? "fuente", url: web.uri, domain: web.domain });
  }
  return candidates;
}

export interface SourceCandidate {
  title: string;
  url: string;
  /** The site, when the search reports it apart from the title. */
  domain?: string;
}

const HOST_LIKE = /^[a-z0-9-]+(?:\.[a-z0-9-]+)*\.[a-z]{2,}$/;
/** Gemini links through its own redirect: that host says nothing about the source. */
const REDIRECT_HOST = /(^|\.)vertexaisearch\.cloud\.google\.com$/;

/** The source's site: the reported domain, else a title that is a site name (Gemini's usual), else the link's host. */
export function candidateHost(c: SourceCandidate): string {
  for (const raw of [c.domain, c.title, c.url]) {
    if (!raw) continue;
    const host = normalizeHost(raw);
    if (HOST_LIKE.test(host) && !REDIRECT_HOST.test(host)) return host;
  }
  return "";
}

/**
 * Chooses up to `max` sources for the card, Ground News style, from every cited candidate. Spam, forums and social
 * networks are dropped. Official records and human fact-checkers come first; then established press, one of each
 * editorial line (left and right before centre) before repeating a line; then local, specialized and encyclopedic
 * sites. Videos, automated AI checkers and party websites only fill the card up to two sources when fewer than two
 * better ones were cited, so they never crowd out solid evidence but an official video can still back a claim alone.
 */
export function selectSources(candidates: SourceCandidate[], max = 4, locale: UiLocale = "es"): Source[] {
  const ranked: { source: Source; tier: SourceTier }[] = [];
  const titles = new Set<string>();
  const urls = new Set<string>();
  const hosts = new Set<string>();
  for (const c of candidates) {
    if (!isPublicUrl(c.url)) continue;
    const host = candidateHost(c);
    if (isBlockedSource(host) || isBlockedSource(c.title)) continue;
    if (titles.has(c.title) || urls.has(c.url) || (host && hosts.has(host))) continue;
    titles.add(c.title);
    urls.add(c.url);
    if (host) hosts.add(host);
    const cls = classifySource(host || c.title, locale);
    ranked.push({ source: { title: locale === "en" && c.title === "fuente" ? "Source" : c.title, url: c.url, lean: cls.lean, tag: cls.tag }, tier: sourceTier(cls) });
  }
  const ofTier = (tier: SourceTier) => ranked.filter((r) => r.tier === tier).map((r) => r.source);

  const out: Source[] = [...ofTier(1)];
  // Press: one per editorial line in turn, so the card shows the spread before it repeats a side.
  const byLean = new Map<string, Source[]>();
  for (const s of ofTier(2)) {
    const lean = s.lean ?? "otro";
    byLean.set(lean, [...(byLean.get(lean) ?? []), s]);
  }
  const lines = [...byLean.keys()].sort((a, b) => Number(a === "centro") - Number(b === "centro"));
  for (let round = 0; lines.some((l) => (byLean.get(l)?.length ?? 0) > round); round++) {
    for (const l of lines) {
      const s = byLean.get(l)?.[round];
      if (s) out.push(s);
    }
  }
  out.push(...ofTier(3));
  const solid = out.slice(0, max);
  if (solid.length >= 2) return solid;
  return [...solid, ...ofTier(4)].slice(0, Math.min(max, 2));
}
