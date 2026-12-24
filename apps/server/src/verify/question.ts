import type { ClaimKind, Label, UiLocale, VerifierEngine } from "@fcl/shared";
import { normalize, numbersIn } from "../text.ts";
import { UNDATED_BASE_EN, UNDATED_BASE_SUMMARY } from "./summary-checks.ts";
import { outOfScope } from "./types.ts";

/**
 * A short question for the table about the piece that is missing or disputed: the date, the source, the territory, the
 * measure or the other term of a comparison. It is built from fixed sentences and the claim's own figure, so it names
 * nobody and accuses nobody. With nothing concrete to ask about there is no question.
 */

export interface Questioned {
  locale?: UiLocale;
  claim: string;
  quote: string;
  kind?: ClaimKind;
  about?: "dicho" | "hecho";
  label?: Label;
  summary?: string;
  verifier?: VerifierEngine;
  doubtful?: boolean;
  /** The check that disagreed. */
  second?: { label: Label; summary: string };
}

const MAX_WORDS = 18;

const MONTH = "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre";
const YEAR = /\b(?:19|20)\d\d\b(?![.,]\d|\s*(?:%|€|euros|millones|mil\b|personas|plazas))/g;
const DATED = new RegExp(String.raw`${YEAR.source}|\b(?:${MONTH})\b|\bdos mil (?:\p{L}+)\b(?! (?:millones|euros|personas))`, "iu");

/** A promise, a wish, a supposition, an opinion or a joke: there is no datum to ask about. */
const NOT_A_FACT = new RegExp([
  String.raw`\b(?:voy|vas|va|vamos|vais|van) a \p{L}+[aei]r(?![\p{L}])|\bpromet\p{L}+|\b(?:deber[ií]a|habr[ií]a que|ojal[aá]|me gustar[ií]a|hay que|tenemos que|quiero|queremos|propon(?:go|emos))(?![\p{L}])`,
  String.raw`(?<![\p{L}])\p{L}{3,}(?:ar|er|ir|dr)(?:é|á|emos|án)(?![\p{L}])|\b(?:ser|habr|tendr|podr|estar|costar)[ií]an?(?![\p{L}])|\b(?:ser|estar|habr|tendr|podr|har|dir|cost|subir|bajar)(?:é|á|emos|án)(?![\p{L}])`,
  String.raw`(?:^|[¿¡.,;:]\s*)(?:y |pero |pues |que )?si (?!bien(?![\p{L}]))|\b(?:supon(?:gamos|te|iendo)|imag[ií]n(?:a|ate|emos)|pongamos|por ejemplo)(?![\p{L}])`,
  String.raw`\b(?:jaja\p{L}*|es broma|en broma|no te fastidia|s[ií],? claro|ya,? claro|cre(?:o|es|emos) que|me parece|en mi opini[oó]n)(?![\p{L}])`,
].join("|"), "iu");

const UNIT = "(?:un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)";
const TENS = "(?:treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa)";
const NUMBER_WORD = String.raw`(?:${TENS} y ${UNIT}|${TENS}|dos|tres|cuatro|cinco|seis|siete|ocho|nueve|diez|once|doce|trece|catorce|quince|dieci\p{L}+|veinte|veinti\p{L}+|cien|ciento|\p{L}*cient[oa]s|quinient[oa]s)`;
const DIGITS = String.raw`\d+(?:[.,]\d+)*`;
const FIGURE = new RegExp(
  // A number in words that goes on from the one before ("ciento | ochenta") would be another number: not read at all.
  String.raw`(?<![\p{L}\d.,])(?<!(?:${NUMBER_WORD}|mil|\d)(?: y)? )(?:`
  + String.raw`(?:(?<percent>${DIGITS}) ?%|(?<spoken>(?:${DIGITS}|${NUMBER_WORD}) por ciento))`
  + String.raw`|(?<amount>(?:${DIGITS}|${NUMBER_WORD})(?: mil)? (?:millones|billones)(?: y medio)?)`
  + String.raw`|(?<one>(?:un|1|medio) (?:millón|billón)(?: y medio)?)`
  + String.raw`|(?<count>${DIGITS}(?: mil)?|${NUMBER_WORD} mil) (?<noun>\p{L}{3,})`
  + String.raw`)(?![\p{L}\d])`,
  "giu",
);
/** After a number, not the thing counted: a length of time, the rest of the sentence or of the number. */
const NO_NOUN = new RegExp(String.raw`^(?:años?|mes(?:es)?|días?|semanas?|horas?|minutos?|segundos?|veces|ocasiones|por|del|que|los|las|con|para|como|millones|mil|cuando|donde|mientras|más|menos|pero|hoy|ahora|aunque|porque|según|hasta|desde|sin|sobre|ante|tras|est[ea]|cada|${NUMBER_WORD})$`, "iu");
/** Before a number that names something instead of measuring it. */
const NAMES_IT = /(?:art[ií]culos?|ley|decreto|n[uú]mero|p[aá]gina|apartado|canal|antena|agenda|puesto|años?)\s*$/i;

interface Figure {
  /** "esos 5.000 millones": the demonstrative agrees with it. */
  text: string;
  bare: string;
  /** How much something changed, not where it got to: "subió un 10 %". */
  change: boolean;
  n: string;
}

function figuresOf(claim: string): Figure[] {
  const out: Figure[] = [];
  for (const m of claim.matchAll(FIGURE)) {
    const { percent, spoken, amount, one, count, noun } = m.groups!;
    const before = claim.slice(0, m.index);
    const whole = m[0].replace(/\s+/g, " ");
    // Less than ten of something identifies no statistic.
    if (count && (NO_NOUN.test(noun!) || /^(?:\d|(?:19|20)\d\d)$/.test(count) || NAMES_IT.test(before))) continue;
    const bare = percent ? `${percent} %` : whole;
    const text = percent || spoken ? `ese ${bare}`
      : amount ? `esos ${bare}`
      : one ? `ese ${bare.replace(/^(?:un|1) /i, "")}`
      : `esa cifra de ${bare}`;
    const n = numbersIn(whole)[0] ?? whole;
    if (out.some((f) => f.n === n)) continue;
    out.push({ text, bare, change: !!(percent || spoken) && /(?:\bun|\bel)\s*$/i.test(before) && !/\b(?:en|hasta|sobre) el\s*$/i.test(before), n });
  }
  return out;
}

/** A verb of change that is not denied, as the noun for what it tells. */
function changeNoun(text: string): string | undefined {
  if (/\bno (?:se )?(?:ha|han|he|hemos)? ?(?:sub|baj|aument|crec|ca[ií]|reduc|dismin)/.test(text)) return undefined;
  const up = /(?<!\b(?:un|el|de|del|este|ese) )\b(?:sub(?:e|en|io|ido|ieron|imos)|aument(?:a|an|o|ado|aron|amos)|crec(?:e|en|io|ido|ieron)|increment(?:a|an|o|ado|aron|amos))\b/.test(text);
  const down = /\b(?:baj(?:a|an|o|ado|aron|amos)|ca(?:e|en|yo|ido|yeron)|redu(?:ce|cen|jo|cido|jeron|cimos|jimos)|disminu(?:ye|yen|yo|ido|yeron)|desc(?:iende|ienden|endio|endido))\b/.test(text);
  return up === down ? undefined : up ? "aumento" : "descenso";
}

const RECORD = /\b(?:(record)|(maximo) historico|(minimo) historico)\b/;
const EVER = /\b(?:mas|menos|mayor|menor)\b.*\b(?:de la historia|que nunca|en la historia)\b/;
const RANKING = /\b(?:(?:el|la|los|las) (?:\S+ ){0,3}?(?:que )?(?:mas|menos|mayor|menor|mejor|peor)\b.*\b(?:de|del|en) (?:el |la |toda )?(?:mundo|europa|espana|ue|union europea|eurozona|ocde|pais)\b|(?:lidera|encabeza|a la cabeza|a la cola)\b|(?:primer|segund|tercer|cuart|quint)[oa]? (?:pais|comunidad|economia|region|ciudad|potencia)\b|\b(?:pais|comunidad|region|ciudad) (?:de|del) (?:\S+ ){1,3}con (?:mas|menos)\b)/;
const COMPARED = /\b(?:mas|menos|mayor|menor)\b(?! veces)(?:(?! (?:que|de) (?:\d|nunca))[^.,;])* que (?!nunca|\d)/;
const SOURCED = /\b(?:segun (?:el|la|los|las|un|una)|ine|epa|eurostat|ocde|cis|airef|banco de espana)\b/;
const MEASURE = /\b(?:por habitante|per capita|del pib|en terminos (?:absolutos|reales|relativos))\b/;
const PLACE = /\b(?:espana|nacional|comunidad(?:es)? autonomas?|ue|union europea|europa|eurozona|mundo|mundial)\b/;

/** Whether the claim says where: a known place, or any proper name after its first word. */
function namesPlace(claim: string): boolean {
  return PLACE.test(normalize(claim)) || /\S\s+\p{Lu}[\p{L}]+/u.test(claim);
}

const years = (text: string) => new Set(text.match(YEAR) ?? []);

function build(c: Questioned): string | undefined {
  const { claim, kind } = c;
  if (c.summary === UNDATED_BASE_SUMMARY) return "¿De qué fecha exacta es la cifra de partida?";
  const text = normalize(claim);
  const found = normalize([c.summary, c.second?.summary].filter(Boolean).join(" "));
  const dated = DATED.test(claim);

  // Reported speech is asked about only when the detector took it as that: "lo dice el 97 % de los científicos" is a figure.
  if (c.about === "dicho" || (kind === "cita" && c.about !== "hecho")) {
    if (dated || /\b(?:no|nunca|jamas|nadie)\b/.test(text)) return undefined;
    return /\bvot(?:o|aron|ado|amos)\b/.test(text) ? "¿En qué votación y en qué fecha fue?" : "¿De qué fecha y de qué medio es esa declaración?";
  }
  if (kind === "ley" || /\b(?:la ley|por ley|segun la ley)\b/.test(text)) {
    return /\barticulo \d|\b(?:aprob|derog|anul|tumb)/.test(text) ? undefined : "¿En qué norma y en qué artículo figura eso?";
  }

  const start = /\b(?:pas(?:o|a|aron|ado|amos)|sub(?:io|ido)|baj(?:o|ado)) de (?:\S+ ){1,4}a (?:\S+ )?\d/.test(text);
  if (start && !dated) return "¿De qué fecha es cada cifra, la de partida y la final?";
  const figures = figuresOf(claim);
  // The figure the sources did not repeat is the one in doubt.
  const told = new Set(numbersIn(found));
  const figure = figures.find((f) => !told.has(f.n)) ?? figures[0];
  const n = figure?.text.startsWith("esos") ? "n" : "";

  if (c.second && figure && !dated) {
    const [a, b] = [years(c.summary ?? ""), years(c.second.summary)];
    const [x] = a, [y] = b;
    if (a.size === 1 && b.size === 1 && x !== y) return `¿${cap(figure.text)} ${n ? "son" : "es"} de ${x} o de ${y}?`;
  }

  if (MEASURE.test(found) && !MEASURE.test(text) && (RANKING.test(text) || COMPARED.test(text) || EVER.test(text))) {
    return "¿Esa comparación se hace en cifras totales, por habitante o en porcentaje del PIB?";
  }
  const record = RECORD.exec(text);
  if (record && !/tiempo record/.test(text)) return `¿Desde qué año se mide ese ${record[1] ? "récord" : record[2] ? "máximo" : "mínimo"}?`;
  if (EVER.test(text)) return "¿Con qué indicador y desde qué año se hace esa comparación?";

  if (figure) {
    const noun = figure.change ? changeNoun(text) : undefined;
    if (noun) return dated ? `¿De qué fuente sale ese ${noun} del ${figure.bare}?` : `¿Con qué fecha se compara ese ${noun} del ${figure.bare}?`;
    if (!dated) {
      if (figures.length === 2 && figures[0]!.bare !== figures[1]!.bare) return `¿De qué fecha es cada cifra: ${figures[0]!.bare} y ${figures[1]!.bare}?`;
      return `¿A qué fecha exacta corresponde${n} ${figure.text}?`;
    }
    if (!namesPlace(claim) && PLACE.test(found)) return `¿A qué territorio corresponde${n} ${figure.text}?`;
    if (SOURCED.test(text)) return undefined;
    return `¿De qué fuente sale${n} ${figure.text}?`;
  }
  if (RANKING.test(text)) return MEASURE.test(text) ? (dated ? undefined : "¿De qué año es esa clasificación?")
    : dated ? "¿Con qué indicador se hace esa clasificación?" : "¿De qué año y con qué indicador es esa clasificación?";
  if (COMPARED.test(text)) return dated ? "¿Con qué indicador se hace esa comparación?" : "¿Con qué indicador y de qué fecha es esa comparación?";
  return undefined;
}

const EN_DATE = /\b(?:(?:19|20)\d\d|january|february|march|april|may|june|july|august|september|october|november|december)\b/i;
const EN_PLACE = /\b(?:nationwide|nationally|worldwide|globally|europe|spain|britain|england|america|the (?:united states|united kingdom|us|uk|eu))\b/i;
const EN_MEASURE = /\b(?:per capita|per person|of gdp|in (?:absolute|real) terms)\b/i;
const EN_FIGURE = /(?<![\w.,])[$£€]?\d+(?:[.,]\d+)*(?:\s?%|\s+(?:percent|per cent|thousand|million|billion|trillion)\b)?/gi;

function buildEnglish(c: Questioned): string | undefined {
  const { claim, kind } = c;
  if (c.summary === UNDATED_BASE_EN) return "What date is the starting figure from?";
  if (/\b(?:if|suppose|imagine|will|would|should|might|promise|just kidding|I think|in my opinion)\b/i.test(claim + " " + c.quote)) return undefined;
  const dated = EN_DATE.test(claim);
  if (c.about === "dicho" || (kind === "cita" && c.about !== "hecho")) {
    if (dated || /\b(?:never|nobody)\b/i.test(claim)) return undefined;
    return /\bvoted?\b/i.test(claim) ? "Which vote was that, and when?" : "When and where was that statement made?";
  }
  if (kind === "ley" || /\b(?:by law|the law)\b/i.test(claim)) {
    return /\b(?:section|article) \d/i.test(claim) ? undefined : "Which law and section say that?";
  }
  const found = [c.summary, c.second?.summary].join(" ");
  const comparison = /\b(?:than|highest|lowest|most|least|rank(?:s|ed)?|largest|smallest|biggest|twice|double)\b/i.test(claim);
  if (comparison && EN_MEASURE.test(found) && !EN_MEASURE.test(claim)) return "Are you comparing totals, amounts per person or shares of GDP?";
  if (/\b(?:record|all-time|ever)\b/i.test(claim)) return "How far back do the records go?";
  if (!dated && /\bfrom .+\bto \D*\d/i.test(claim)) return "What dates do the starting and ending figures refer to?";

  const figures = (claim.match(EN_FIGURE) ?? []).filter((n) => !EN_DATE.test(n));
  const figure = figures.find((n) => !found.includes(n)) ?? figures[0];
  if (figure) {
    if (!dated) {
      if (c.second) {
        const a = years(c.summary ?? ""), b = years(c.second.summary);
        const [x] = a, [y] = b;
        if (a.size === 1 && b.size === 1 && x !== y) return `Is the ${figure} figure from ${x} or ${y}?`;
      }
      if (figures.length > 1) return "What date does each figure refer to?";
      if (/\b(?:rose|fell|grew|increased|decreased|dropped) by\b/i.test(claim)) return "What period is that change measured against?";
      return `What date does the ${figure} figure refer to?`;
    }
    if (!EN_PLACE.test(claim) && !/\b(?:in|across|for) (?:the )?[A-Z]/.test(claim) && EN_PLACE.test(found)) {
      return "Which country or region does that figure cover?";
    }
    if (/\b(?:according to|eurostat|oecd|bls|census bureau)\b/i.test(claim)) return undefined;
    return `What’s the source for the ${figure} figure?`;
  }
  if (comparison) return dated ? "What measure are you comparing?" : "Which measure and year are you comparing?";
  return undefined;
}

const cap = (s: string) => s[0]!.toUpperCase() + s.slice(1);

/** The question for a card with a verdict, or undefined. */
export function suggestQuestion(c: Questioned, locale: UiLocale = c.locale ?? "es"): string | undefined {
  if (!c.label || (c.label === "respaldado" && !c.second)) return undefined;
  // The check itself said that there was no datum in it: a promise, an example, a question.
  if (c.label === "sin_datos" && !c.doubtful && !c.second && c.verifier !== "wikipedia") return undefined;
  if (outOfScope({ ...c, locale })) return undefined;
  if (locale === "es" && (NOT_A_FACT.test(c.claim) || NOT_A_FACT.test(c.quote))) return undefined;
  const question = locale === "en" ? buildEnglish(c) : build(c);
  return question && question.split(/\s+/).length <= MAX_WORDS ? question : undefined;
}
