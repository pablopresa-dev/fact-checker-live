import { ThinkingLevel, Type, type Schema } from "@google/genai";
import type { ClaimKind, Speaker } from "@fcl/shared";
import { config } from "./config.ts";
import { gemini, parseJsonObject } from "./gemini.ts";
import { demoteHousekeeping, type Housekeeping } from "./housekeeping.ts";
import { normalize, splitSentences } from "./text.ts";

export interface DetectedClaim {
  quote: string;
  claim: string;
  score: number;
  kind: ClaimKind;
  /** 1-based position in DetectInput.checkedClaims of the claim this one repeats; undefined when it is new. */
  repeatOf?: number;
  /** Set when the claim only runs the programme (introductions, broadcasters, clock, speaking time): see housekeeping.ts. */
  housekeeping?: Housekeeping;
}

/** Falsifiability gate (adapted from careo). Only "falsable" goes on to verification. */
export type Gate = "falsable" | "vaga" | "valoracion" | "mezcla" | "no_afirma";
const GATES: Gate[] = ["falsable", "vaga", "valoracion", "mezcla", "no_afirma"];

export interface DetectInput {
  /** Earlier transcript, only to resolve references. Claims are NOT taken from here. */
  context: string;
  /** New text to scan for claims. */
  fresh: string;
  /** Lookahead from the unscanned tail of the current utterance. */
  following?: string;
  /** Button mode: the user doubts something; return the most checkable claim even if weak. */
  forced?: boolean;
  /** Claims already detected, numbered from 1 in the prompt; the detector says which one a repetition repeats. */
  checkedClaims?: string[];
  today?: string;
  /** Call mode: who says the new text. The context then has one line per turn, starting with "YO:" or "LLAMADA:". */
  speaker?: Speaker;
}

const KINDS: ClaimKind[] = ["cifra", "hecho", "cita", "ley", "ciencia", "otro"];
const REPITE = "Número de AFIRMACIONES YA DETECTADAS que esta repite, o 0 si es nueva";

const SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    claims: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          quote: { type: Type.STRING, description: "Trozo literal del FRAGMENTO NUEVO, copiado carácter a carácter" },
          claim: { type: Type.STRING, description: "Afirmación reescrita para que se entienda sola" },
          repite: { type: Type.INTEGER, description: REPITE },
          gate: { type: Type.STRING, enum: GATES },
          score: { type: Type.NUMBER, description: "0 a 1" },
          kind: { type: Type.STRING, enum: KINDS },
        },
        required: ["quote", "claim", "repite", "gate", "score", "kind"],
        // The gate is decided before the score, so the score can lean on it.
        propertyOrdering: ["quote", "claim", "repite", "gate", "score", "kind"],
      },
    },
  },
  required: ["claims"],
};

// Parts of this prompt (fidelity rules and the falsifiability gate) are adapted from careo
// (https://github.com/BorjaGM1/careo, MIT, (c) 2026 Borja). See THIRD_PARTY_NOTICES.md.
export const DETECTOR_SYSTEM = `Eres el filtro de un verificador de datos que escucha una sobremesa familiar en España.
Recibes una transcripción automática con ruido: sin puntuación fiable, con frases cortadas y sin etiquetas de hablante. Usa los nombres y referencias que aparecen en el diálogo.

Tu tarea: sacar del FRAGMENTO NUEVO las afirmaciones comprobables, cada una por separado: cada hecho concreto (algo que pasó, una ley, una votación, un nombramiento, una sentencia, lo que alguien hizo o dijo) y cada cifra (porcentajes, precios, fechas, rankings, comparaciones medibles). También los datos científicos o de salud.

Recorre todas las frases del fragmento en orden. Si una frase contiene dos hechos comprobables por separado, extrae dos afirmaciones. Si dos cifras expresan el mismo dato (por ejemplo, la subida en euros y en porcentaje), conserva ambas en una sola afirmación. Conserva un hecho que el hablante afirma explícitamente aunque vaya precedido de «creo que» o seguido de una opinión. «Esto ha sido un desastre, el presupuesto cayó un 10 %» contiene un dato comprobable. Distingue un recuerdo personal de un acto público comprobable, como haber presentado una denuncia o entrevistado a una persona en un programa público. Los actos públicos de quien habla cuentan aunque los diga en primera persona y de pasada: un viaje o una visita («la semana pasada estuve en Bruselas», «fui a Lorca tras el terremoto»), lo que dijo en un acto público («en el Congreso dije que no subiríamos el IVA»), lo que inauguró, firmó o votó.
Lo que una persona pública dijo, criticó, pidió o hizo es comprobable (kind cita) aunque quien habla lo cuente para rebatirlo o se lo atribuya a su interlocutor: «como dice el gobernador del Banco de España, que los salarios tienen que subir» (el gobernador lo ha dicho) o «tú votaste en contra de la reforma laboral» (el entrevistado lo hizo). Se comprueba que lo dijo o hizo, no que tenga razón. Una afirmación rematada con «¿no?», «¿verdad?» o «¿eh?» sigue siendo una afirmación, no una pregunta. Una tendencia medible es comprobable aunque sea amplia («el precio de la vivienda sube en casi toda Europa»).
Omite opiniones, deseos, preguntas, promesas, pronósticos, chistes, experiencias privadas y frases ininteligibles. Omite también lo que solo organiza esta conversación (tiempo que queda, turnos, reglas, quién participa, orden de intervención, cadenas que la emiten, a qué hora empieza) y lo que alguien acaba de decir o hacer en ella («usted ha hablado de la vivienda», «X se suma a la condena», «no me ha contestado»): eso se oye, no se comprueba. Si al resumirlo se repite un dato («usted ha dicho que el paro bajó un 10 %»), el dato sí cuenta. Lee el texto anterior y posterior para distinguir un ejemplo o una medida anunciada de un hecho que ya ocurrió. «Un trabajador que cumpla X no pagará la cuota» al enumerar medidas futuras es una promesa; «el decreto aprobado establece que…» es una afirmación sobre el decreto. Si no hay nada comprobable, devuelve {"claims": []}.

Para cada afirmación:
- quote: el trozo del FRAGMENTO NUEVO donde se dice, copiado tal cual, carácter a carácter. Incluye toda la expresión que delimita el dato: población, tipo, unidad, periodo y excepciones si aparecen. Un programa comprobará que está. No metas en la cita otro hecho de la misma frase: «cuando entré en el ministerio en 2018 el paro estaba en el 16 % y ahora está en el 11 %» son dos afirmaciones con dos citas (el paro de 2018; el de ahora). Si el dato va unido a una petición o una propuesta («el déficit está en el 3 %, por eso pido más margen»), la afirmación y la cita son solo el dato.
- claim: eso mismo dicho entero, en una frase que se entienda sin leer nada más: quién, qué, cuándo, dónde. Resuelve «él», «esto», «entonces» o «aquí» con el CONTEXTO, y escribe bien los nombres que la transcripción haya estropeado. No añadas nada que no se haya dicho, ni lo suavices ni lo refuerces: si dicen que le echaron, la afirmación es que le echaron, aunque tú sepas que dimitió. Mantén las cifras, el alcance y el tipo de dato exactamente como se dijeron. Una subcategoría no equivale al total. Si el contexto acota inequívocamente la expresión, conserva ese alcance en la afirmación. Si para concretar tuvieras que suponer algo, déjala tan general como se dijo. Si no se puede saber a qué se refiere, no la saques. Cuando se discuten sucesos repetidos, conserva la ocasión y el año si se pueden deducir de las palabras que se oyeron; evita atribuir una declaración al interlocutor equivocado.
- gate: piensa qué tendría que decir una fuente (un dato oficial, una noticia, un documento) para demostrar que es falsa, y elige:
  - falsable: afirma algo concreto que una fuente podría desmentir.
  - vaga: tan general que casi cualquier noticia relacionada parecería confirmarla y ninguna la desmentiría ("todos los políticos roban", "esto antes no pasaba").
  - valoracion: opinión, juicio, promesa o predicción, aunque lleve un hecho dentro. Lo que alguien promete hacer es valoracion. Una medida propuesta o una condición hipotética sigue siéndolo aunque el hablante enumere sus efectos como si ya estuvieran decididos. No conviertas una frase nominal sin verbo o condición en un hecho consumado.
  - mezcla: junta algo concreto con una valoración o algo vago, y una etiqueta al lado se leería como un juicio sobre todo.
  - no_afirma: es una pregunta de verdad; cuenta lo que dijo alguien sin nombre o en privado para discutirlo ("dice mi cuñado que…, menuda tontería"); es ironía; va dentro de una hipótesis o un ejemplo; o el hecho solo va dado por supuesto dentro de una opinión ("ha hecho bien en subir el salario mínimo" opina; no afirma la subida).
- score: de 0 a 1, cuánto merece comprobarse. Más de 0,8 solo si es falsable y lleva un dato concreto (cifra, fecha, nombre, hecho específico). Si gate no es falsable, score como mucho 0,3.
- kind: cifra, hecho, cita, ley, ciencia u otro.

Una comparación medible cuenta aunque no incluya cifras: «creo que este Gobierno es el que más ha subido las pensiones desde que estamos en democracia» es una afirmación verificable de tipo cifra, aunque se diga de pasada entre opiniones o con muletillas. Prioriza comparaciones y récords históricos sobre hechos mencionados como contexto. Extrae también cada ley, noticia o medida concreta que se afirme en la misma intervención. Si una frase empezaba en el contexto y se completa ahora, reconstruye la afirmación con ambos textos y cita la parte nueva.
Si el mismo dato se repite dentro del FRAGMENTO NUEVO, devuélvelo una vez.
- repite: si la afirmación repite una de AFIRMACIONES YA DETECTADAS (el mismo dato, aunque cambie el orden, un sujeto equivalente o los adjetivos), pon su número: no se vuelve a comprobar, solo se anota que se ha repetido. Si cambia algo comprobable (otra cifra, otro periodo, otra medida o una negación), es nueva: 0.`;

const FORCED_NOTE = `
MODO BOTÓN: alguien en la mesa ha pulsado "¿Es verdad?" porque duda de algo dicho en el último minuto.
Devuelve la afirmación falsable (o las dos) que más probablemente haya provocado la duda. Si de verdad solo hay opiniones o frases vagas, devuelve {"claims": []}.`;

const callNote = (speaker: Speaker) => `

MODO LLAMADA. Esto es una videollamada, no una sobremesa. El CONTEXTO lleva una línea por turno y empieza por quién habla: «YO» es la persona que usa la aplicación; «LLAMADA» es el otro lado, donde puede haber varias personas. Todo el FRAGMENTO NUEVO${speaker === "yo" ? " lo dice YO" : " se oye en LLAMADA"}.
- Usa los turnos para resolver referencias: una respuesta corta («un 10 %») completa la pregunta del otro lado, y «tú» o «usted» suele ser alguien del otro lado.
- No atribuyas a un lado lo que dijo el otro. Si un lado niega o corrige el dato del otro, es una afirmación nueva: repite = 0.
- «YO» y «LLAMADA» no son nombres: no los escribas en claim ni en quote.`;

function buildPrompt({ context, fresh, following, today, checkedClaims }: DetectInput): string {
  return `Fecha de hoy: ${today ?? new Date().toISOString().slice(0, 10)} (solo para entender «hoy», «este año» o «el mes pasado»; no la escribas en una afirmación si no se dijo)

CONTEXTO (solo para entender referencias; no saques afirmaciones de aquí):
${context.trim() || "(vacío)"}

AFIRMACIONES YA DETECTADAS:
${checkedClaims?.map((c, i) => `[${i + 1}] ${c}`).join("\n") || "(ninguna)"}

FRAGMENTO NUEVO:
${fresh.trim()}

TEXTO POSTERIOR PROVISIONAL (solo aclara el alcance, las correcciones o si se trata de una propuesta; no extraigas afirmaciones ni citas de aquí):
${following?.trim() || "(vacío)"}`;
}

const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** Ways to write one day: «14 de diciembre (de 2026)», «el 14 de diciembre», «14/12/2026», «2026-12-14». */
function dayPattern(today: string): string | undefined {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(today);
  const month = m ? MONTHS[Number(m[2]) - 1] : undefined;
  if (!m || !month) return undefined;
  const [, y, mo, d] = m as unknown as [string, string, string, string];
  const day = String(Number(d));
  return `(?:(?:el|d[ií]a|del) )?0?${day} de ${month}(?:,? (?:de|del) ${y})?`
    + `|0?${day}[/.-]0?${Number(mo)}(?:[/.-](?:${y}|${y.slice(2)}))?|${y}-${mo}-${d}`;
}

/**
 * The detector is told today's date so it can resolve «hoy» or «este año», and it sometimes writes that date into the
 * claim («desde la fecha de hoy, 14 de diciembre de 2026, …») although nobody said it. Such a claim is checked
 * against the wrong day and is not recognized as a repetition. When neither the quote nor its context mention that
 * day, the code takes it out again; a claim that cites a date somebody did say is left alone.
 */
export function stripInjectedDate(claim: string, heard: string, today: string): string {
  const day = dayPattern(today);
  if (!day) return claim;
  const date = `(?<![\\p{L}\\p{N}])(?:${day})(?![\\p{N}])`;
  const said = new RegExp(date, "iu");
  if (!said.test(claim) || said.test(heard) || said.test(normalize(heard))) return claim;
  const out = claim
    // «desde la fecha de hoy, 14 de diciembre de 2026» → «desde hoy»
    .replace(new RegExp(`(?:la fecha de |el d[ií]a de )?hoy,?\\s*\\(?${date}\\)?`, "giu"), "hoy")
    // «a fecha de 14 de diciembre de 2026», «a día 14 de diciembre», «(14/12/2026)», «, el 14 de diciembre de 2026,»
    .replace(new RegExp(
      `\\s*,?\\s*\\(?(?:(?:a|con|en|hasta|desde) (?:la )?fecha (?:de |del )?|a d[ií]a (?:de )?|(?:a|en|hasta|desde) )?${date}\\)?(?=[\\s,.;:)]|$)`,
      "giu",
    ), "")
    .replace(/\(\s*\)/g, "")
    .replace(/\s+([,.;:])/g, "$1")
    .replace(/,\s*(?=[,.;:]|$)/g, "")
    .replace(/^[\s,]+/, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (!out) return claim;
  const capital = claim.charAt(0) !== claim.charAt(0).toLocaleLowerCase("es");
  return capital ? out.charAt(0).toLocaleUpperCase("es") + out.slice(1) : out;
}

// ------------------------------------------------------------------ per-sentence mode
// Careo marks candidate sentences first and decomposes them afterwards. A small model asked to
// "list the claims" lists only the most salient ones; asked to judge every numbered sentence,
// it cannot silently skip one. The code splits the sentences, so the quote is always literal.

const SENTENCE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    frases: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          n: { type: Type.INTEGER, description: "Número de la frase" },
          tipo: { type: Type.STRING, enum: ["hecho", "opinion", "promesa", "pregunta", "hipotesis", "relleno"] },
          afirmaciones: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                quote: { type: Type.STRING, description: "Trozo literal de ESA frase, copiado carácter a carácter" },
                claim: { type: Type.STRING, description: "Afirmación reescrita para que se entienda sola" },
                repite: { type: Type.INTEGER, description: REPITE },
                gate: { type: Type.STRING, enum: GATES },
                score: { type: Type.NUMBER },
                kind: { type: Type.STRING, enum: KINDS },
              },
              required: ["quote", "claim", "repite", "gate", "score", "kind"],
              propertyOrdering: ["quote", "claim", "repite", "gate", "score", "kind"],
            },
          },
        },
        required: ["n", "tipo", "afirmaciones"],
        propertyOrdering: ["n", "tipo", "afirmaciones"],
      },
    },
  },
  required: ["frases"],
};

const SENTENCE_NOTE = `

MODO FRASE A FRASE. El FRAGMENTO NUEVO viene partido en frases numeradas [1], [2]… Devuelve una entrada por CADA frase, en orden, sin saltarte ninguna:
- tipo: hecho si quien habla afirma como cierto al menos un hecho o una cifra (aunque vaya mezclado con opinión, aunque sea fácil de confirmar o parezca poco importante: un viaje, una reunión, una petición, un cargo, una medida en vigor, una comparación como «más que nunca» o «el doble», lo que una persona pública dijo o criticó aunque se cuente para rebatirlo). Una frase rematada con «¿no?» o «¿verdad?» que afirma algo es hecho, no pregunta. opinion, promesa, pregunta, hipotesis (ejemplo o supuesto) o relleno en otro caso. Organizar la conversación (tiempos, turnos, quién habla) o contar lo que alguien acaba de decir en ella es relleno.
- afirmaciones: solo si tipo es hecho; una por hecho comprobable de esa frase (normalmente una, como mucho tres). quote es un trozo literal de esa misma frase. Las reglas de claim, gate, score y kind son las de arriba.
Las afirmaciones del entrevistador cuentan igual que las del entrevistado.`;

async function detectBySentence(input: DetectInput, signal?: AbortSignal): Promise<DetectedClaim[]> {
  const sentences = splitSentences(input.fresh);
  if (!sentences.length) return [];
  const numbered = sentences.map((s, i) => `[${i + 1}] ${s}`).join("\n");
  const res = await gemini().models.generateContent({
    model: config.detectorModel,
    contents: buildPrompt({ ...input, fresh: numbered }),
    config: {
      systemInstruction: DETECTOR_SYSTEM + SENTENCE_NOTE + (input.speaker ? callNote(input.speaker) : ""),
      responseMimeType: "application/json",
      responseSchema: SENTENCE_SCHEMA,
      temperature: 0,
      maxOutputTokens: Math.max(2500, 220 * sentences.length),
      thinkingConfig: { thinkingLevel: thinkingLevel() },
      abortSignal: signal,
    },
  });
  type Row = { n?: number; tipo?: string; afirmaciones?: RawClaim[] };
  const parsed = parseJsonObject<{ frases?: Row[] }>(res.text ?? "");
  const out: DetectedClaim[] = [];
  for (const row of parsed?.frases ?? []) {
    if (row.tipo !== "hecho") continue;
    const sentence = sentences[(row.n ?? 0) - 1] ?? "";
    for (const c of row.afirmaciones ?? []) {
      if (typeof c.claim !== "string" || !c.claim.trim() || c.gate !== "falsable") continue;
      let quote = String(c.quote ?? "").trim();
      let score = clamp01(Number(c.score));
      if (!quoteInText(quote, sentence)) {
        if (quoteInText(quote, input.fresh)) {
          // Quote from another sentence: keep it, it is still literal.
        } else if (sentence) quote = sentence; // the code knows the literal sentence it came from
        else score = Math.max(0, score - 0.25);
      }
      out.push({
        quote,
        claim: c.claim.trim(),
        score,
        kind: KINDS.includes(c.kind as ClaimKind) ? (c.kind as ClaimKind) : "otro",
        repeatOf: repeatIndex(c.repite, input.checkedClaims),
      });
    }
  }
  return demoteAutomatic(out, input);
}

export async function detectClaims(input: DetectInput, signal?: AbortSignal): Promise<DetectedClaim[]> {
  if (!input.fresh.trim()) return [];
  if (!input.forced && config.detectorStyle === "sentences") return detectBySentence(input, signal);
  // A long final transcript can contain several minutes of speech. Leave room for
  // more independent facts in that response without making another detector call.
  const maxClaims = input.forced ? 2 : Math.min(12, Math.max(6, Math.ceil(input.fresh.length / 330)));
  const systemInstruction = (input.forced
    ? DETECTOR_SYSTEM + FORCED_NOTE
    : DETECTOR_SYSTEM + `
Devuelve hasta ${maxClaims} afirmaciones, dando prioridad a las más relevantes si hay más.`) + (input.speaker ? callNote(input.speaker) : "");
  const res = await gemini().models.generateContent({
    model: config.detectorModel,
    contents: buildPrompt(input),
    config: {
      systemInstruction,
      responseMimeType: "application/json",
      responseSchema: SCHEMA,
      temperature: 0,
      maxOutputTokens: Math.max(1200, 200 * maxClaims),
      thinkingConfig: { thinkingLevel: thinkingLevel() },
      abortSignal: signal,
    },
  });
  const parsed = parseJsonObject<{ claims?: RawClaim[] }>(res.text ?? "");
  const found: DetectedClaim[] = (parsed?.claims ?? [])
    .filter((c) => typeof c.claim === "string" && c.claim.trim().length > 0 && c.gate === "falsable")
    .map((c) => {
      const quote = String(c.quote ?? "").trim();
      let score = clamp01(Number(c.score));
      // The quote must really be in what was heard; if the model paraphrased it, trust the claim less.
      if (!quoteInText(quote, input.fresh)) score = Math.max(0, score - 0.25);
      return {
        quote,
        claim: c.claim!.trim(),
        score,
        kind: KINDS.includes(c.kind as ClaimKind) ? (c.kind as ClaimKind) : "otro",
        repeatOf: repeatIndex(c.repite, input.checkedClaims),
      };
    })
    .slice(0, maxClaims);
  return demoteAutomatic(found, input);
}

/**
 * The prompt asks to skip what only runs the programme, but the model still scores it as a concrete fact. On the
 * automatic path such a claim stays a candidate below the automatic threshold, so the button can still check it.
 */
function demoteAutomatic(found: DetectedClaim[], input: DetectInput): DetectedClaim[] {
  if (input.forced) return found;
  return demoteHousekeeping(found, input.fresh, { button: config.buttonThreshold, detect: config.detectThreshold });
}

type RawClaim = Partial<Omit<DetectedClaim, "repeatOf">> & { gate?: string; repite?: number };

/** The model numbers already-detected claims from 1; anything else means "new". */
function repeatIndex(v: unknown, list: string[] | undefined): number | undefined {
  const n = Number(v);
  return Number.isInteger(n) && n >= 1 && n <= (list?.length ?? 0) ? n : undefined;
}

function stripFillers(s: string): string {
  return normalize(s)
    .replace(/\b(eh+|em+|mm+|ah+|este)\b/g, " ")
    .replace(/\b(\w+)( \1\b)+/g, "$1")
    .replace(/\s+/g, " ")
    .trim();
}

function quoteInText(quote: string, text: string): boolean {
  const q = normalize(quote);
  if (!q) return false;
  if (normalize(text).includes(q)) return true;
  const qClean = stripFillers(quote);
  if (qClean.length >= 12 && stripFillers(text).includes(qClean)) return true;
  // Token overlap fallback: if >= 80% of content words from quote appear in text, accept it.
  const qTokens = qClean.split(" ").filter((w) => w.length >= 3);
  if (qTokens.length >= 3) {
    const tSet = new Set(stripFillers(text).split(" "));
    const hits = qTokens.filter((w) => tSet.has(w)).length;
    return hits / qTokens.length >= 0.8;
  }
  return false;
}

function thinkingLevel(): ThinkingLevel {
  switch (config.detectorThinking) {
    case "low": return ThinkingLevel.LOW;
    case "medium": return ThinkingLevel.MEDIUM;
    case "high": return ThinkingLevel.HIGH;
    default: return ThinkingLevel.MINIMAL;
  }
}

function clamp01(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.max(0, Math.min(1, n));
}
