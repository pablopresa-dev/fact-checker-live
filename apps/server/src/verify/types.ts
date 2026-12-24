import type { Label, PassageGap, Source, UiLocale, VerifierEngine } from "@fcl/shared";

export interface VerifyInput {
  locale?: UiLocale;
  claim: string;
  quote: string;
  context?: string;
  today?: string;
  /** Whether the claim is that somebody said it or the fact itself, when the detector settled it. */
  about?: "dicho" | "hecho";
}

/**
 * What `verify` can say before it finishes. `progress` carries no label and no text: the model is writing, but nothing
 * is certain yet. `headline` is sent at most once, and the final result always has that label and summary.
 */
export type VerifyPartial =
  | { kind: "progress"; stage: "redactando" }
  | { kind: "headline"; label: Label; summary: string };

export interface VerifyResult {
  label: Label;
  summary: string;
  explanation?: string;
  consensus?: string;
  sources: Source[];
  verifier: VerifierEngine;
  note?: string;
  /** Why none of the sources has a literal passage. */
  passageGap?: PassageGap;
  /** Google's search suggestions (HTML, as received): its terms ask to show them with a grounded result. */
  searchSuggestions?: string;
  /** "sin_datos" or "en_parte" that reading whole pages could settle (see deep.ts). */
  doubtful?: boolean;
  /** What the call spent, when the provider reports it (for evals). */
  usage?: { inputTokens?: number; outputTokens?: number; searches?: number; costUsd?: number; effort?: string };
}

export const LABELS: Label[] = ["respaldado", "en_parte", "contradicho", "sin_datos"];

export function asLabel(v: unknown): Label {
  return LABELS.includes(v as Label) ? (v as Label) : "sin_datos";
}

/** Shared rules for the label, used by every verifier prompt. Scope and contradiction rules adapted from careo (MIT). */
export const LABEL_RULES = `Antes de etiquetar, comprueba el alcance de cada fuente: que hable del MISMO dato (mismo lugar, mismo periodo, misma unidad y mismo denominador) y del mismo suceso, no de otro parecido ni de otra fecha. Una fuente que solo repite lo que dijo alguien no prueba que sea cierto. Varias webs que republican la misma nota cuentan como una sola fuente.

Etiquetas (elige una):
- respaldado: las fuentes establecen TODO lo afirmado. Las cifras redondeadas cuentan como iguales (10,4 % ≈ «un 10 %»).
- en_parte: una parte queda establecida y otra no, o el fondo es cierto pero está exagerado, desfasado o le falta un matiz importante: una cifra que se aleja poco (4 % frente a 4,2 %), otro puesto en una clasificación, el motivo equivocado de una crítica. También cuando el resultado depende del año o periodo, de la métrica o del denominador que se elija (una clasificación que cambia entre % del PIB, euros absolutos o por habitante) o cuando lleva al extremo algo que solo es cierto en parte: di qué parte coincide y qué matiz falla.
- contradicho: una fuente dice algo INCOMPATIBLE con lo esencial del mismo dato (una cifra que se aleja más de un 25 %, otro orden de magnitud, otra fecha, no ocurrió). Que no encuentres respaldo NO es contradicción.
- sin_datos: no hay fuentes claras y fiables sobre ese dato exacto, o las fuentes discrepan entre sí. Ante la duda, sin_datos. Nunca uses tu propio conocimiento sin fuente.
No etiquetes como respaldado ni contradicho un supuesto o un ejemplo ilustrativo («si te suben…», «supongamos que…») que no afirma un dato histórico ni una norma real, ni lo que solo describe de qué habló o qué mencionó alguien en esta conversación: ambos son sin_datos.

summary: una frase en español de 25 palabras como máximo, para leer de un vistazo en la mesa. Da el dato de la fuente con su fecha o periodo («El INE da un 10,6 % en el tercer trimestre de 2026»). Si las fuentes discrepan, dilo. Sin juicios sobre quien lo dijo.`;


const SPEAKER = String.raw`(?:el|la) (?:hablante|orador|oradora|interlocutor|interlocutora|participante|tertuliano|tertuliana|entrevistado|entrevistada|entrevistador|entrevistadora|presentador|presentadora|moderador|moderadora|candidato|candidata|invitado|invitada)|quien habla`;
const MENTIONS = String.raw`(?:hace|hizo|ha hecho) (?:una )?(?:referencia|menci[oó]n|alusi[oó]n)|se (?:refiere|refiri[oó]|ha referido)|(?:menciona|mencion[oó]|ha mencionado|alude|aludi[oó]|ha aludido|cita|cit[oó]|ha citado|saca|sac[oó]|ha sacado|plantea|plante[oó]|ha planteado|trae|trajo|ha tra[ií]do|recuerda|record[oó]|ha recordado|nombra|nombr[oó]|ha nombrado|habla|habl[oó]|ha hablado|pregunta|pregunt[oó]|ha preguntado)`;
/** «El hablante hace referencia al objetivo del 3,5 %»: says what was talked about here, asserts nothing that a source could check. */
const META_CLAIM = new RegExp(String.raw`^\s*(?:${SPEAKER})(?:\s*\([^)]*\))?,?\s+(?:tambi[eé]n\s+|solo\s+|de nuevo\s+)?(?:${MENTIONS})(?=[\s,.;:]|$)(?!\s+(?:a |de |en )?(?:que|c[oó]mo)\s)`, "i");
/** A supposition or an example made up to illustrate («si te suben un 10 %…», «supongamos que…»). */
const HYPOTHETICAL_QUOTE = new RegExp(
  String.raw`^\W*(?:(?:y|pero|pues|bueno|mira|oye|claro),?\s+)*(?:(?:por|pon(?:go|gamos)(?: por)?) (?:un )?ejemplo,?\s+|imag[ií]n(?:a|ate|ese|emos|en)(?: que)?\s+|supon(?:gamos|ga|iendo|go)?(?: que)?\s+|pongamos (?:que|por caso)\s+|en el supuesto de que\s+|hipot[eé]ticamente,?\s+|si (?:a )?(?:te|le|t[uú]|usted|alguien|una persona|un trabajador|una trabajadora|un pensionista|una pensionista|una familia|un aut[oó]nomo|una empresa)\s(?!(?:fij|mir|acuerd|d[aá]s? cuenta|ve[sn]?\s|lee|pregunt)))`,
  "i",
);
/** A year, a date or a named norm in the claim means it states something real, even inside an example. */
const REAL_ANCHOR = /\b(?:1[89]\d\d|20\d\d)\b|\b(?:ley|real decreto|decreto|bo[ea]|reglamento|directiva|art[ií]culo)\b/i;

/**
 * Claims that no search can settle: what someone merely mentioned in this conversation, or a made-up example. They
 * get "sin_datos" without a call, whatever the verifier. Returns the reason, or undefined when the claim is checkable.
 */
export function outOfScope(input: Pick<VerifyInput, "claim" | "quote" | "locale">): string | undefined {
  if (input.locale === "en") {
    if (/^the (?:speaker|interviewer|guest) (?:mentions?|mentioned|refers? to|talks? about)\b/i.test(input.claim)) {
      return "This only describes what came up in the conversation. There’s no fact to check.";
    }
    if (/^(?:suppose|imagine|let[’\x27]s say|hypothetically)\b/i.test(input.quote) && !/\b(?:1[89]\d\d|20\d\d|law|act|article)\b/i.test(input.claim)) {
      return "This is a hypothetical example. There’s no historical fact or law to check.";
    }
    return undefined;
  }
  if (META_CLAIM.test(input.claim)) return "La afirmación solo describe de qué se habló en esta conversación; no afirma un dato comprobable.";
  if (HYPOTHETICAL_QUOTE.test(input.quote) && !REAL_ANCHOR.test(input.claim)) {
    return "Es un supuesto o un ejemplo ilustrativo, no un dato histórico ni una norma real.";
  }
  return undefined;
}
