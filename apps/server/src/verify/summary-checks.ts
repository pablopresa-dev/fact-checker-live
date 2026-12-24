import type { Label } from "@fcl/shared";
import { normalize } from "../text.ts";
import type { ParsedVerdict } from "./google.ts";
import { aboutWords, ONLY_SAID_SUMMARY, onlySaid } from "./only-said.ts";
import type { VerifyInput } from "./types.ts";

/**
 * What the code can correct with only the claim and the model's own sentences, when they do not support its
 * «verdadero». The only way out is "sin_datos": no rule here makes a claim false, looks anything up or asks again.
 * Each one needs every part of its pattern, and in any doubt the model's verdict stays.
 */

/** It says what the check lacks, not what the sources lack: they may well have the date. */
export const UNDATED_BASE_EN = "The starting figure has no clear date, so the comparison is unconfirmed.";
export const UNDATED_BASE_SUMMARY = "La comprobación no aclara de cuándo es la cifra de partida: la comparación queda sin confirmar.";

export type Checked = Pick<VerifyInput, "claim" | "about" | "today" | "locale"> & { quote?: string };

export interface Settled {
  label: Label;
  summary: string;
  /** Corrected, always to "sin_datos". */
  changed: boolean;
  /** Only the explanation, which has not been written yet, can still save the model's verdict. */
  needsExplanation?: boolean;
}

/** The verdict after every check. The headline of a stream and the final card both come from here, so they agree. */
export function settleVerdict(
  input: Checked | undefined,
  { label, summary, explanation }: Pick<ParsedVerdict, "label" | "summary" | "explanation">,
): Settled {
  if (input && onlySaid(input, label, summary)) return { label: "sin_datos", summary: input.locale === "en" ? "The sources confirm someone said this, but don’t establish whether it’s true." : ONLY_SAID_SUMMARY, changed: true };
  if (input && label === "respaldado" && !aboutWords(input) && undatedBase(input, summary, explanation)) {
    return { label: "sin_datos", summary: input.locale === "en" ? UNDATED_BASE_EN : UNDATED_BASE_SUMMARY, changed: true, ...(!explanation && { needsExplanation: true }) };
  }
  return { label, summary, changed: false };
}

// «They left it to me at 5,000 and I have tripled it», and an answer that never dates the 5,000.

const SCALE: Record<string, number> = { millon: 1e6, millones: 1e6, billon: 1e12, billones: 1e12 };
const MONTHS = "enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre";
const AMOUNT = new RegExp(
  String.raw`\b(\d+(?:\.\d+)?)(?![\d.%])(?: (mil)\b)?(?: (millon|millones|billon|billones)\b)?(?! (?:anos?|mes|meses|dias?|semanas?|horas?|minutos?|veces|trimestres?|de (?:${MONTHS}))\b)`, "g",
);

interface Amount { n: number; scale?: number; from: number; /** Nothing after it says of what. */ bare: boolean }

function amounts(text: string): Amount[] {
  return [...text.matchAll(AMOUNT)]
    .filter((m) => m[2] || m[3] || !/^(?:19|20)\d\d$/.test(m[1]!))
    .map((m) => ({ n: Number(m[1]) * (m[2] ? 1000 : 1), scale: m[3] ? SCALE[m[3]] : undefined, from: m.index, bare: /^(?:$| (?:al|a|en|hoy|ahora)\b)/.test(text.slice(m.index + m[0].length)) }));
}

const AUX = "(?:he|ha|hemos|han|habia|habian) ";
const HAVE = `(?:${AUX})?`;
/** The verb, never "el doble": what was received and what is twice as much can be two things. */
const GROWN = "(?:(?:multi|du|tri|cuadru|quintu)pli(?:co|que|camos|caron|cado)|dobl(?:o|amos|aron|ado))";
const GROWS = new RegExp(String.raw`(?<!\bno (?:l[oa]s? )?(?:${AUX})?)\b${GROWN}\b`);
const IT = String.raw`^(?:(?:y|e|pero|que|ya|casi|me|nos|te|se) )*(?:lo|la|los|las) `;
const IT_GREW = new RegExp(`${IT}${HAVE}(?:casi )?${GROWN}\\b`);
const HANDED = "(?:dej(?:o|aron|ado)|recib(?:i|io|imos|ieron|ido)|encontr(?:e|o|amos|aron|ado)|hered(?:e|o|amos|aron|ado)|cogi(?:o|mos|eron|do)?)";
const IT_WAS_HANDED = new RegExp(String.raw`${IT}${HAVE}${HANDED}\b.* (?:en|con) (?:\S+ ){0,2}?(?=\d)`);
const WAS_HANDED = new RegExp(String.raw`\b${HANDED} .*\b(?:en|con|de) (?:\S+ ){0,2}?(?=\d)|^(?:cuando (?:\S+ )?lleg(?:ue|o|amos|aron)|al llegar) .*\b(?:habia|tenia|eran|estaba|con|en) (?:\S+ ){0,2}?(?=\d)`);

/**
 * The starting figure of something handed over that then grew. Both have to be said of the same thing, in clauses that
 * touch and with a pronoun that joins them: "he triplicado el fondo; me lo dejaron en 5.000", "heredé un club de
 * 5.000 socios y lo he triplicado". A noun before the pronoun ("la casa la he duplicado") is another thing.
 */
function handedBase(text: string): Amount | undefined {
  const clauses = text.split(/[.,;:!?¡¿](?!\d)|\s(?=(?:y|e|pero)\s)/).map(normalize).filter(Boolean);
  for (let i = 0; i < clauses.length; i++) {
    for (const j of [i - 1, i + 1]) {
      const handed = clauses[i]!, grew = clauses[j];
      if (!grew) continue;
      const m = GROWS.test(grew) ? IT_WAS_HANDED.exec(handed) ?? (IT_GREW.test(grew) ? WAS_HANDED.exec(handed) : null) : null;
      const base = m && amounts(handed).find((a) => a.from >= m.index + m[0].length);
      if (base) return base;
    }
  }
  return undefined;
}

const DATE = new RegExp(String.raw`\b(?:(?:19|20)\d\d(?! (?:mil|millon|millones)\b)|${MONTHS})\b`, "g");
const DATE_ONCE = new RegExp(DATE.source);
/** The handover itself says when, even without a date. "Al cierre" alone does not say of what. */
const MOMENT = /\b(?:(?:al|cuando|(?:dia|momento) (?:en )?que|antes de) (?:\S+ ){0,3}?(?:tom\w+ posesion|lleg\w+|asum\w+|hered\w+|recib\w+|acced\w+|entr(?:ar|o))|al (?:principio|inicio|comienzo|empezar)|al (?:dejar|irse|marcharse|salir)|toma de posesion|investidura|relevo|traspaso|(?:cierre|final|fin) del? (?:\S+ ){0,2}?(?:mandato|gobierno|gestion|etapa|legislatura))\b/;
const BEFORE = String.raw`(?:anterior(?:es)?|predecesor\w*|antecesor\w*|salientes?)`;
const LAST_PERIOD = "ultim[oa] (?:ano|mes|semana|dia|trimestre|semestre|ejercicio|curso|temporada|balance|presupuesto|mandato|legislatura)";
const LAST = `(?:${LAST_PERIOD}|cierre|final)`;
/**
 * The last period or the closing of whoever left it: "dejó 40 autobuses en su último año", "el anterior equipo, en su
 * último año, dejó 40", "40 en el último ejercicio del equipo anterior". "En el último año" in any other place may
 * be when the final figure was reached.
 */
const THEIR_LAST = new RegExp([
  String.raw`\b(?:dej(?:o|aron|aba|aban)|${BEFORE})\b.* \d\S*(?: (?!que\b)\S+){0,3}? (?:(?:en|al|a) (?:\S+ (?:de )?)?(?:su ${LAST}|(?:el|la) ${LAST_PERIOD})|al? (?:cierre|final|fin) del ${LAST_PERIOD})\b`,
  String.raw`\b${BEFORE} (?:\S+ )?(?:en|al|a) (?:\S+ (?:de )?)?su ${LAST}\b.* \d`,
  String.raw`\bsu ${LAST} (?:el|la|los|las) (?:\S+ )?${BEFORE}\b.* \d`,
  String.raw`\b${LAST} del? (?:(?:el|la|los|las|su) )?(?!(?:ano|mes|trimestre|ejercicio|curso|periodo) )(?:\S+ )?${BEFORE}\b`,
].join("|"));
const NOW = /\b(?:hoy|ahora|actualmente|actual|ya)\b/;
/** Where the sentence turns from one figure to the other. */
const TURN = /[.,;:()](?!\d)|\s(?=(?:y|e|pero|hasta|desde|tras|para|frente a|a (?:los|las|más|casi|unos|unas|cerca|\d[\d.,]*))\s)/i;
/** An aside about where it came from, inside a sentence about the other figure. */
const ASIDE = /^(?:desde|tras|frente a|que|recibid|heredad|partiendo|despues de)/;

/**
 * Whether the text shows that figure with its own date. A date belongs to the figure of its clause; one in a clause
 * without figures belongs to the next figure, unless that is an aside in a sentence about the final one, which then
 * has no other date.
 */
function datesFigure(text: string, base: Amount, year: string): { shown: boolean; dated: boolean; larger: boolean } {
  const parts = text.split(TURN).map((s) => normalize(s ?? "")).filter(Boolean).map((s) => ({ s, figures: amounts(s) }));
  // "De 5.000 a 15.000 millones": the first figure shares the unit of the next.
  const all = parts.flatMap((p) => p.figures);
  for (let i = all.length - 2; i >= 0; i--) all[i]!.scale ??= all[i + 1]!.scale;
  // "5.000 millones y hoy alcanza los 15.000": so does one left without a noun.
  for (let i = 1; i < all.length; i++) if (all[i]!.bare) all[i]!.scale ??= all[i - 1]!.scale;
  const near = (a: Amount) => Math.abs(a.n - base.n) <= base.n * 0.05 && (!a.scale || !base.scale || a.scale === base.scale);
  const value = (a: Amount) => a.n * (a.scale ?? 1);
  const shown = all.filter(near);
  const larger = shown.length > 0 && all.some((a) => value(a) > value(shown[0]!) * 1.2);
  // What the clauses without figures said since the last one that had any.
  let lead = "";
  const dated = parts.some(({ s, figures }, i) => {
    const next = parts[i + 1]?.s ?? "";
    // "… en su último año a 82": the period goes with where it got to.
    const theirLast = (t: string) => THEIR_LAST.test(t) && !/^(?:a|hasta)\b/.test(next);
    if (!figures.length) {
      lead = `${lead} ${s}`.trim();
      // "5.000 millones (junio de 2018)": nothing but the date, right after the figure.
      const prev = parts[i - 1];
      if (!prev?.figures.some(near)) return false;
      const onlyDate = !!s.match(DATE) && s.replace(DATE, "").split(" ").filter(Boolean).every((w) => /^(?:en|a|al|de|del|el|\d+|cierre|finales|principios|mediados)$/.test(w));
      return onlyDate || (s.split(" ").length <= 5 && theirLast(`${prev.s} ${s}`));
    }
    const before = lead, aside = ASIDE.test(s);
    lead = "";
    if (!figures.some(near)) return false;
    if (MOMENT.test(s) || MOMENT.test(before)) return true;
    if (figures.length === 1 && theirLast(aside ? s : `${before} ${s}`)) return true;
    const own = s.match(DATE) ?? [], loose = DATE_ONCE.test(before);
    const rest = parts.slice(i + 1).find((p) => p.figures.length);
    const finalHasDate = !!rest && (NOW.test(rest.s) || DATE_ONCE.test(rest.s));
    // "En 2026 ha pasado de 5.000 a 15.000": this year's date, alone and in front, is when it got there.
    const arrival = own.length === 1 && own[0] === year && !loose && !!rest && !finalHasDate
      && s.indexOf(year) < figures.find(near)!.from && !/^desde/.test(s) && /\b(?:pas|sub|crec|aument|evolucion)\w* de\b/.test(s);
    if (own.length) return !arrival;
    return loose && (!aside || finalHasDate);
  });
  return { shown: shown.length > 0, dated, larger };
}

/**
 * Whether the answer accepts the growth from the figure handed over without saying when that figure was the one in
 * force. The explanation can give the date that the summary leaves out.
 */
export function undatedBase(input: Pick<Checked, "claim" | "quote" | "today">, summary: string, explanation = ""): boolean {
  if (!GROWS.test(normalize(input.claim))) return false;
  const base = handedBase(input.claim) ?? handedBase(input.quote ?? "");
  if (!base) return false;
  const year = (input.today ?? new Date().toISOString()).slice(0, 4);
  const said = datesFigure(summary, base, year);
  return said.shown && said.larger && !said.dated && !datesFigure(explanation, base, year).dated;
}
