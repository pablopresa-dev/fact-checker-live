/**
 * Recognizes claims that only run the programme being heard: who takes part, who organizes or broadcasts it, how it is
 * staged, what time it is, how much speaking time is left. The detector prompt already asks to skip them, but a small
 * model still scores them as concrete facts, and each one spends an automatic check.
 *
 * Only clear cases are recognized. A claim with anything material in it (a figure, a law, a vote, a death, a year...)
 * is never matched, so a fact said by the moderator, or mixed into the same intervention, is still checked.
 * Pure functions on the detector's own output: no names, channels or parties are listed here.
 */
import type { ClaimKind } from "@fcl/shared";
import { normalize, numbersIn, splitSentences, stripAccents } from "./text.ts";

export type Housekeeping = "presentacion" | "emision" | "horario" | "tiempo";

const ROLE = String.raw`(?:candidat[oa]s?|portavoz|portavoces|representantes?|cabeza de lista|aspirantes?|lider(?:es)?|moderador(?:a|es)?|presentador(?:a|es)?|secretari[oa] general|president[ae]s?)`;
const GREETING = /\b(?:buenas (?:noches|tardes)|buenos dias|bienvenid[oa]s?)\b/;
/** "Name, role of Organization[, good evening]" with nothing else: an introduction, not a statement. */
const APPOSITION = new RegExp(
  String.raw`^[^,.;:]{2,50},\s*(?:muy\s+)?${ROLE}\s+(?:de|del|por)\b[^,.;:]{1,60}[,.]?(?:\s*(?:muy\s+)?(?:buenas\s+(?:noches|tardes)|buenos\s+dias|bienvenid[oa]s?)[.!]?)?$`,
);
/** "X is the candidate of Y [in the elections]": the claim only attributes a role. */
const ROLE_ONLY = new RegExp(String.raw`^[\p{L} .]{2,60}? (?:es|son|sera|seran)(?: actualmente)?(?: el| la| los| las)? ${ROLE}(?: \p{L}+){0,8}$`, "u");
const CLAUSE = /\b(?:que|quien|quienes|cuando|aunque|pero|porque|ha|han|fue|fueron|era|eran|tras|despues)\b/;

const EVENT_NOUN = String.raw`(?:debate|cara a cara|programa(?! de| electoral)|emision|retransmision|plato|atril|atriles|tertulia|gala|cita|entrevista)`;
/** Nouns that name a debate or interview even without "este": "un nuevo debate organizado por…". */
const EVENT = /\b(?:debate|cara a cara|tertulia|entrevista)\b/;
/** The speaker points at the programme itself. */
const EVENT_DEIXIS = new RegExp(String.raw`\b(?:este|esta|estos|estas) ${EVENT_NOUN}\b|\bcomo (?:ven|pueden ver|veis|podeis ver|ustedes ven)\b|\b(?:nos|les) (?:siguen|ven|escuchan|acompanan)\b`);

const ORGANIZER = /\b(?:organizad[oa]s? por|en colaboracion con|producid[oa]s? por|patrocinad[oa]s? por)\b/;
const FORMAT = /\b(?:orden de (?:las )?intervencion(?:es)?|duracion de (?:los )?bloques|temas a tratar|(?:por|mediante) sorteo|reglas del debate)\b/;
const BROADCAST = /\b(?:emit(?:e|en|ido|iendo)|retransmit\w*|conectad[oa]s|en simultaneo)\b/;
/** "siguen" alone is too common ("los precios siguen subiendo"): only "siguiendo este debate" or "nos siguen". */
const FOLLOWING = new RegExp(String.raw`\b(?:siguiendo|siguen|sigue) (?:este|esta|estos|estas|nuestro|nuestra) ${EVENT_NOUN}\b|\b(?:nos|les) (?:siguen|ven|escuchan)\b`);
const STAGING = /\b(?:atril|atriles|plato)\b/;
const PARTICIPANTS = /\b(?:van a (?:explicar|presentar|defender|exponer|debatir|contrastar) sus (?:propuestas|programas|ideas)|participan en (?:el|este) debate|se (?:enfrentan|miden) (?:esta noche|en este debate))\b/;
const NIGHT = /\b(?:esta noche|(?:el|este|un) debate)\b/;

/** The clock right now: "son las 10 y un minuto". */
const CLOCK = /\bson las \d{1,2}\b/;
const CLOCK_CLAIM = /\b(?:comienza|empieza|arranca|son las|hora)\b/;

const TIME_LEFT = /\bquedan? (?:\p{L}+ ){0,3}(?:\d+ )?(?:segundos?|minutos?)\b|\b\d+ (?:segundos?|minutos?)(?: \d+)?(?: y (?:todavia )?\d+ (?:segundos?|minutos?)(?: \d+)?)? para\b|\bse (?:le|les) (?:ha )?(?:acabado|acabo|agotado|agoto) el tiempo\b|\btiene (?:usted )?la palabra\b|\bturno (?:de|para)\b/u;
const TIME_LEFT_CLAIM = /\btiempo (?:asignado|disponible|restante)\b|\b(?:le|les) quedan?\b|\bquedan? (?:\p{L}+ ){0,3}(?:\d+ )?(?:segundos?|minutos?)\b|\bacabo el tiempo\b|\bturno\b|\bla palabra\b/u;

/** Anything that makes it a statement about the world rather than about the programme. */
const MATERIAL = new RegExp(
  [
    String.raw`%|\bpor ciento\b|\beuros?\b|\bdolares?\b|\bmillon(?:es)?\b|\b(?:19|20)\d\d\b|\b\d{4,}\b|\b\d+\.\d+\b`,
    String.raw`\b(?:ley|leyes|decreto\w*|reglamento|constitucion|articulo|sentencia\w*|tribunal\w*|juez\w*|jueza|imputad\w*|investigad\w*|conden(?:a|ado|ada|o|aron)|aprob\w*|vot(?:o|aron|ado|ada|aste|asteis|amos)|firm(?:o|aron|ado)|subi(?:o|da|do|eron)|baj(?:o|ado|ada|aron)|recort\w*|increment\w*|reduj\w*|reducid\w*)\b`,
    String.raw`\b(?:asesin\w*|muert\w*|muri\w*|fallec\w*|dimit\w*|dimision|cesad\w*|cese|detenid\w*|encuesta\w*|sondeo\w*|audiencia\w*|espectador\w*|paro|desempleo|pib|deficit|deuda|inflacion|salario\w*|pension\w*|impuesto\w*|presupuesto\w*|subvencion\w*)\b`,
  ].join("|"),
);

/**
 * Which kind of programme housekeeping this claim is, or undefined when it may say something about the world.
 * `sentence` is the sentence the quote was heard in, if known: it can carry the "este debate" the quote leaves out.
 */
export function housekeepingKind(claim: string, quote: string, sentence = ""): Housekeeping | undefined {
  const q = normalize(quote);
  const c = normalize(claim);
  if (!q || !c) return undefined;
  if (MATERIAL.test(q) || MATERIAL.test(c)) return undefined;
  const around = `${q} ${normalize(sentence)}`;

  // Introductions: the quote greets or introduces someone, and the claim only names their role.
  if (ROLE_ONLY.test(c) && !CLAUSE.test(c) && !/\d/.test(c) && !/\d/.test(q) && q.split(" ").length <= 14) {
    const raw = stripAccents(quote.toLowerCase()).replace(/\s+/g, " ").trim();
    if (GREETING.test(q) || APPOSITION.test(raw)) return "presentacion";
  }

  // Speaking time and turns.
  if (TIME_LEFT.test(q) && TIME_LEFT_CLAIM.test(c)) return "tiempo";

  // The clock right now.
  if (CLOCK.test(q) && CLOCK_CLAIM.test(c)) return "horario";

  // Who organizes, broadcasts or takes part in this programme, and how it is staged.
  const both = `${q} ${c}`;
  if (ORGANIZER.test(both) && (EVENT.test(both) || EVENT_DEIXIS.test(q))) return "emision";
  if (FORMAT.test(both) && (EVENT.test(both) || EVENT_DEIXIS.test(q))) return "emision";
  if (BROADCAST.test(q) && EVENT_DEIXIS.test(q)) return "emision";
  // Only here may the surrounding sentence help: the quote often stops at "que están siguiendo".
  if (/\b(?:siguiendo|siguen|sigue)$/.test(q) ? FOLLOWING.test(around) : FOLLOWING.test(q)) return "emision";
  if (STAGING.test(q) && EVENT_DEIXIS.test(q)) return "emision";
  if (PARTICIPANTS.test(both) && (NIGHT.test(both) || EVENT_DEIXIS.test(q))) return "emision";
  return undefined;
}

/** Accusations, misconduct and disputed credentials: whoever is named has something to lose. */
const ACCUSATION = /\b(?:acus\w*|denunci\w*|corrup\w*|fraud\w*|defraud\w*|rob(?:o|a|an|ar|aron|ado|ando)|menti\w*|mient\w*|falsific\w*|fals[oa]s?|estaf\w*|sobor\w*|comision\w*|malvers\w*|prevaric\w*|delit\w*|delincuen\w*|crim\w*|abus\w*|agre(?:d|s)\w*|maltrat\w*|viola\w*|traicion\w*|plagi\w*|copi(?:o|ado|aron)|drog\w*|narco\w*|terroris\w*|amenaz\w*|insult\w*|espi(?:o|aron|aba|ado|onaje)|ilegal\w*|carcel|preso\w*|prision|expuls\w*|despid\w*|ocult\w*|enchuf\w*|titulo\w*|master|doctorad\w*|tesis|curriculum)\b/;
/** Records, comparisons, absolutes and cause and effect: where the surprising facts are. */
const STRIKING = /\b(?:mas|menos|mayor(?:es)?|menor(?:es)?|mejor(?:es)?|peor(?:es)?|primer\w*|ultim[oa]s?|unic[oa]s?|record|doble|triple|mitad|nunca|jamas|nadie|ningun\w*|siempre|tod[oa]s|prohib\w*|obligator\w*|caus(?:a|an|o|aron)|provoc\w*|cura|curan|previen\w*|vacun\w*|cancer)\b/;

/**
 * Whether a claim must be checked even if the detector finds it obvious or biographical filler: figures, laws, quotes,
 * accusations and anything surprising. A wrong "nobody cares" hides a false fact, so the filter only acts when neither
 * what was said nor its rewrite has any of these.
 */
export function alwaysWorthChecking(claim: string, quote: string, kind: ClaimKind): boolean {
  if (kind === "cifra" || kind === "ley" || kind === "cita") return true;
  return [claim, quote].some((s) => {
    const text = normalize(s);
    return numbersIn(s).length > 0 || MATERIAL.test(text) || ACCUSATION.test(text) || STRIKING.test(text);
  });
}

/** Nobody says these and means them. «No es broma» is the opposite. */
const SARCASM = new RegExp([
  String.raw`\by (?:yo soy|mi (?:abuela|abuelo|madre|padre|tia|tio|prima|primo|hermana|hermano|cunada|cunado|perro|gato) es) (?:el |la |un |una )?(?:papa|rey|reina|princesa|principe|napoleon|cleopatra|astronauta|batman|superman|obispo|emperador|emperatriz|marciano|extraterrestre)\b`,
  String.raw`\bno te (?:fastidia|jode|joroba|amuela)\b`,
  String.raw`\blos (?:cerdos|burros|elefantes|peces) vuelan\b|\bcuando las ranas crien pelo\b`,
  String.raw`(?<!\bno )\b(?:es|era|estoy|estaba|lo digo|lo decia) (?:(?:de|en) )?(?:broma|coña|cona|cachondeo|guasa)\b|\bmodo ironia\b|(?<!\bno )\bes ironia\b`,
].join("|"));
/** «Sí, claro, y…» opens both a mockery and a serious "yes, and besides". */
const MOCK_ASSENT = /\b(?:si claro|claro que si|seguro) y (?!ademas\b|tambien\b|encima\b|por eso\b)/;
/** "Te lo he dicho un millón de veces": a private count that nobody means or could look up. */
const PRIVATE_EXAGGERATION = /\b(?:te|os|se) l[oa]s? (?:he|hemos|habia|tengo|tenemos) (?:dich|repetid|explicad|contad|pedid|preguntad|avisad|advertid)[oa]s? (?:ya )?(?:como )?(?:(?:un|1|\d+) (?:millon(?:es)?|billon(?:es)?) de|mil(?:es de)?|millones de|\d{3,}|cientos de) veces\b/;

/** The sentence of `text` that contains the quote. Another sentence may be another person's answer. */
function sentenceOf(text: string, quote: string): string {
  const at = quote ? text.toLowerCase().indexOf(quote.toLowerCase()) : -1;
  if (at < 0) return quote;
  const ends = [...text.matchAll(/[.!?…]+(?=\s|$)/g)].map((m) => m.index + m[0].length);
  const last = quote.trimEnd().length + at;
  return text.slice(ends.filter((e) => e <= at).at(-1) ?? 0, ends.find((e) => e >= last) ?? text.length);
}

/**
 * Whether a claim waits as irony or as an exaggeration. We do not hear the tone, so the model's opinion is not enough:
 * the words must show it, in the same sentence. A wrong "it was a joke" would hide something false said in earnest.
 */
export function soundsIronic(claim: string, quote: string, fresh: string, modelSaysSo: boolean): boolean {
  if (PRIVATE_EXAGGERATION.test(normalize(quote))) return true;
  if (!modelSaysSo) return false;
  const sentence = normalize(sentenceOf(fresh, quote));
  return SARCASM.test(sentence) || (MOCK_ASSENT.test(sentence) && !numbersIn(`${claim} ${quote}`).length);
}

interface Scored {
  claim: string;
  quote: string;
  score: number;
  kind: string;
  housekeeping?: Housekeeping;
}

/**
 * Automatic detection only. Programme housekeeping stays a candidate the button can still check, but no longer
 * passes the automatic threshold: its score drops to the button threshold, and a figure or law is shown as a fact
 * (figures and laws are checked automatically from the button threshold up).
 * Nothing changes when the thresholds leave no room between them.
 */
export function demoteHousekeeping<T extends Scored>(
  claims: T[],
  fresh: string,
  thresholds: { button: number; detect: number },
): (T & { housekeeping?: Housekeeping })[] {
  if (!(thresholds.button < thresholds.detect)) return claims;
  let sentences: string[] | undefined;
  return claims.map((d) => {
    sentences ??= splitSentences(fresh);
    const nq = normalize(d.quote);
    const sentence = nq ? sentences.find((s) => normalize(s).includes(nq)) ?? "" : "";
    const kind = housekeepingKind(d.claim, d.quote, sentence);
    if (!kind) return d;
    return {
      ...d,
      score: Math.min(d.score, thresholds.button),
      kind: d.kind === "cifra" || d.kind === "ley" ? "hecho" : d.kind,
      housekeeping: kind,
    };
  });
}
