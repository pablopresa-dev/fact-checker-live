import type { UiLocale } from "@fcl/shared";
import { conflictingDetails } from "../text.ts";

/**
 * Strict comparison of claims, for reusing a verdict that was not reached for these exact words. text.ts is tolerant
 * on purpose (it groups what one table says in a few minutes); here a wrong match shows a wrong verdict, and a missed
 * match only costs one more check.
 */

/**
 * The words of a claim in order. Only case, spacing, quotation marks and the way of writing a figure are unified
 * («10,4 %», «10,4%» and «10,4 por ciento»). Accents («aumento», «aumentó»), signs («-3 %»), currencies and the
 * comma of «no, subió» are kept.
 */
export function claimTokens(claim: string): string[] {
  const text = claim.normalize("NFC").toLowerCase().replace(/\bpor ciento\b/g, "%").replace(/−/g, "-");
  const tokens = text.match(/(?<![\p{L}\p{N}])-(?=\s?\d)|\d+(?:[.,]\d+)*|[\p{L}\p{M}]+(?:(?<=\b(?:no|sí)),)?|[\p{S}%/&?]/gu) ?? [];
  return tokens.map((t) => (/^\d/.test(t) ? figure(t) : t));
}

/** «1.500» and «1500» are the same figure, and «3,5» is «3.5», but «3.500» and «3,500» are not. */
function figure(token: string): string {
  const plain = /^[1-9]\d{0,2}(?:\.\d{3})+(?:,\d+)?$/.test(token) ? token.replaceAll(".", "") : token;
  return plain.replace(",", ".");
}

export function claimKey(claim: string, locale: UiLocale = "es"): string {
  // Keep English punctuation: 1,500 and 1.500 are different quantities.
  if (locale === "en") return claim.normalize("NFC").trim().toLowerCase().replace(/\s+/g, " ");
  return claimTokens(claim).join(" ");
}

/** Words that people add or drop without changing the fact. Prepositions stay: «ganó a España» is not «ganó España». */
const FILLER = new Set(["el", "la", "los", "las", "un", "una", "unos", "unas", "ha", "han", "se"]);

/** Whether somebody else's wording (a fact-checker's) states exactly the same fact: same words, same order. */
export function sameFact(a: string, b: string, locale: UiLocale = "es"): boolean {
  if (locale === "en") {
    const key = (s: string) => claimKey(s, locale).replace(/\.$/, "");
    return !!key(a) && key(a) === key(b);
  }
  const words = (s: string) => claimTokens(s).filter((t) => !FILLER.has(t)).map((t) => (t === "del" ? "de" : t)).join(" ");
  const x = words(a);
  return x !== "" && x === words(b) && !conflictingDetails(a, b);
}

const list = (words: string) => new Set(words.split(/\s+/));

/** First and second person, and the roles of a conversation. */
const SPEAKER = list(
  `yo mi mis me mío mía nosotros nosotras nuestro nuestra nuestros nuestras nos hemos he tú tu tus te ti vosotros
  vosotras vuestro vuestra vuestros vuestras os habéis has usted ustedes hablante orador oradora interlocutor
  interlocutora participante entrevistado entrevistada entrevistador entrevistadora presentador presentadora moderador
  moderadora candidato candidata invitado invitada tertuliano tertuliana quien`,
);
/** What somebody said: whether they said it and whether it is true are two facts, and a short claim mixes them. */
const REPORTED = list(
  `dijo dice dijeron decía afirmó afirma afirmaron aseguró asegura aseguraron declaró declara declararon prometió
  promete prometieron criticó critica criticaron pidió pide pidieron negó niega negaron anunció anuncia anunciaron
  reconoció reconoce reconocieron admitió admite admitieron sostuvo sostiene explicó explica escribió escribe llamó llama
  acusó acusa acusaron respondió responde señaló señala comentó comenta advirtió advierte defendió defiende propuso
  propone propusieron denunció denuncia según declaraciones entrevista`,
);
/** Anything that ties the claim to the day it is said, or compares it with a figure that keeps moving. */
const MOMENT = list(
  `hoy ayer anoche anteayer mañana ahora actual actuales actualmente reciente recientes recientemente último última
  últimos últimas próximo próxima próximos próximas todavía aún ya sigue siguen continúa continúan desde siempre nunca
  jamás récord récords histórico histórica este esta estos estas ese esa esos esas esto eso aquí allí acá hace lleva
  llevan es son está están hay tiene tienen va van puede pueden debe deben existe existen supera superan cuesta cuestan
  cobra cobran gana ganan más menos mayor mayores menor menores mejor peor que cuando mientras`,
);
const MONTHS = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

export function dependsOnSpeaker(claim: string, locale: UiLocale = "es"): boolean {
  if (locale === "en") return /[«»"“”]|\b(?:i|me|my|mine|we|our|ours|you|your|speaker|caller|guest|interviewer|said|says?|claimed|claims|stated|promised|reported|according to)\b/i.test(claim);
  return /[«»"“”]/.test(claim) || claimTokens(claim).some((t) => SPEAKER.has(t) || REPORTED.has(t));
}

/** «en marzo de 2023», «el 3 de marzo de 2023», just before the year. */
const MONTH_BEFORE = new RegExp(String.raw`(?:(?:^|\s)(?:en|durante)(?: el mes de)?|(?:^|\D)\d{1,2} de) (${MONTHS.join("|")}) del? $`);
const YEAR_BEFORE = /(?:^|\s)(?:en|durante)(?: el año)? $/;
/** A noun after the year («en 2000 euros») means it is a quantity. */
const YEAR_AFTER = /^(?:$|[,.;:)]|\s+(?:el|la|los|las|un|una|se|no|y|a|al|hubo|fue|fueron|en|de|del|por|con)\s|\s+\p{Lu})/u;

/**
 * Whether the claim means the same whoever says it and whenever: a past fact dated in the sentence itself. Every year
 * in it must be over (or, this year, a month that is over), and at least one must date the fact.
 */
export function isStableClaim(claim: string, today: string, locale: UiLocale = "es"): boolean {
  const en = locale === "en";
  if (dependsOnSpeaker(claim, locale)) return false;
  if (en ? /\?|\b(?:now|current(?:ly)?|this|last|next|today|yesterday|tomorrow|recent(?:ly)?|latest|still|since|ago|here|there|is|are|has|have|always|never|ever|record|than)\b/i.test(claim)
    : claimTokens(claim).some((t) => t === "?" || MOMENT.has(t))) return false;
  const [year, month] = today.split("-").map(Number) as [number, number];
  let dated = false;
  for (const m of claim.matchAll(/(?<![\p{N}.,])(?:1[89]|20)\d\d(?![\p{N}]|[.,]\d)/gu)) {
    const y = Number(m[0]);
    const before = claim.slice(0, m.index).toLowerCase();
    if (en) {
      if (y >= year) return false;
      if (/\b(?:in|during) $/.test(before) && /^(?:$|[,.;:)]|\s+(?:the|a|an|and|in|by)\s|\s+\p{Lu})/u.test(claim.slice(m.index + 4))) dated = true;
      continue;
    }
    const saidMonth = MONTH_BEFORE.exec(before)?.[1];
    const over = y < year || (y === year && !!saidMonth && MONTHS.indexOf(saidMonth) + 1 < month);
    if (!over) return false;
    if ((saidMonth || YEAR_BEFORE.test(before)) && YEAR_AFTER.test(claim.slice(m.index + 4))) dated = true;
  }
  return dated;
}

/** A promise, a condition or a question: the rewritten claim may state as a fact what was not said as one. */
const NOT_ASSERTED = list(
  "si vamos voy propongo proponemos propuesta prometo prometemos ojalá quiero queremos imagina imagínate supongamos pongamos ejemplo ?",
);
const FUTURE = /(?:[aei]r|dr)(?:é|ás|á|emos|éis|án|ía|ías|íamos|íais|ían)$/;

/** Whether what was heard supports reusing a verdict about the claim, without the model reading it again. */
export function assertedAsFact(claim: string, quote: string, locale: UiLocale = "es"): boolean {
  if (locale === "en" && /\b(?:if|would|could|will|might|imagine|suppose|example|promise|proposal)\b/i.test(quote)) return false;
  return !claimTokens(quote).some((t) => NOT_ASSERTED.has(t) || FUTURE.test(t)) && !conflictingDetails(claim, quote);
}
