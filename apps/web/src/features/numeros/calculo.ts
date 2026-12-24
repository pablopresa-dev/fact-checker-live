import type { Claim, Guess, Label, UiLocale } from "@fcl/shared";
import { GUESSES, labelOf, plural, type Place } from "../../components/model";
import { localeTag, topicText } from "../../lib/i18n";
import { cuentan, type SavedClaim, type SavedSession } from "./datos";

/** The sums of «En números». Pure, and always in the time zone of the device. */

/** With fewer, a percentage says more than there is: numbers are shown instead. */
export const MINIMO = 5;

export const LUGAR_TEXTO: Record<Place, string> = { persona: "En persona", llamada: "En llamada" };
const LUGAR_TEXTO_EN: Record<Place, string> = { persona: "In person", llamada: "On a call" };

export function lugarTexto(place: Place, locale: UiLocale = "es"): string {
  return locale === "en" ? LUGAR_TEXTO_EN[place] : LUGAR_TEXTO[place];
}

export interface Cuenta extends Record<Guess, number> {
  sin_datos: number;
  /** Those with a verdict: the 100 % of the bar. */
  total: number;
}

export interface Frase {
  frase: SavedClaim;
  sesion: SavedSession;
}

export const frasesDe = (sesiones: SavedSession[]): Frase[] =>
  sesiones.flatMap((sesion) => sesion.claims.map((frase) => ({ frase, sesion })));

/** The only place where verdicts are counted: the summary, «En números» and the report come here. */
export function contar(frases: readonly { frase: { label: Label } }[]): Cuenta {
  const n: Cuenta = { respaldado: 0, en_parte: 0, contradicho: 0, sin_datos: 0, total: 0 };
  for (const { frase } of frases) {
    n[frase.label]++;
    if (frase.label !== "sin_datos") n.total++;
  }
  return n;
}

/** The count of an open conversation: what «En números» would say of it once saved. */
export const cuentaDe = (claims: Claim[]): Cuenta => contar(cuentan(claims).map((c) => ({ frase: { label: labelOf(c) } })));

/** Whole percentages that add up to 100: what rounding down leaves goes to the largest remainders. */
export function porcentajes(cuenta: Cuenta): Record<Guess, number> {
  const out: Record<Guess, number> = { respaldado: 0, en_parte: 0, contradicho: 0 };
  if (!cuenta.total) return out;
  for (const v of GUESSES) out[v] = Math.floor((cuenta[v] * 100) / cuenta.total);
  const rest = 100 - GUESSES.reduce((sum, v) => sum + out[v], 0);
  const remainder = (v: Guess) => (cuenta[v] * 100) % cuenta.total;
  for (const v of [...GUESSES].sort((a, b) => remainder(b) - remainder(a)).slice(0, rest)) out[v]++;
  return out;
}

/** The figure of a segment. Something that exists is never «0 %». */
export function cifra(cuenta: Cuenta, v: Guess, locale: UiLocale = "es"): string {
  if (cuenta.total < MINIMO) return String(cuenta[v]);
  const percent = porcentajes(cuenta)[v];
  if (locale === "en") return cuenta[v] && !percent ? "<1%" : `${percent}%`;
  return cuenta[v] && !percent ? "<1 %" : `${percent} %`;
}

const ADJETIVO: Record<Guess, [string, string]> = {
  respaldado: ["verdadera", "verdaderas"],
  en_parte: ["debatible", "debatibles"],
  contradicho: ["falsa", "falsas"],
};

const ADJETIVO_EN: Record<Guess, string> = {
  respaldado: "true",
  en_parte: "debatable",
  contradicho: "false",
};

const enumerar = (parts: string[]) => (parts.length < 2 ? parts.join("") : `${parts.slice(0, -1).join(", ")} y ${parts.at(-1)}`);
const enumerateEn = (parts: string[]) =>
  parts.length < 2 ? parts.join("") : parts.length === 2 ? `${parts[0]} and ${parts[1]}` : `${parts.slice(0, -1).join(", ")}, and ${parts.at(-1)}`;

/** The conclusion, in one sentence. */
export function conclusion(n: Cuenta, locale: UiLocale = "es"): string {
  if (locale === "en") {
    if (!n.total) {
      if (!n.sin_datos) return "No claims have been checked.";
      return n.sin_datos === 1
        ? "There wasn't enough data to check the only claim."
        : `There wasn't enough data to check any of the ${n.sin_datos} claims.`;
    }
    const only = GUESSES.find((v) => n[v] === n.total);
    if (only) {
      return n.total === 1
        ? `The only checked claim was ${ADJETIVO_EN[only]}.`
        : `All ${n.total} checked claims were ${ADJETIVO_EN[only]}.`;
    }
    const order = [...GUESSES.filter((v) => n[v]), ...GUESSES.filter((v) => !n[v])];
    const parts = order.map((v, i) => {
      if (!n[v]) return `none ${ADJETIVO_EN[v]}`;
      const one = n[v] === 1;
      return `${n[v]} ${i ? "" : one ? "was " : "were "}${ADJETIVO_EN[v]}`;
    });
    return `Out of ${n.total} checked claims, ${enumerateEn(parts)}.`;
  }
  if (!n.total) {
    if (!n.sin_datos) return "No hay ninguna frase comprobada.";
    return n.sin_datos === 1 ? "No hubo datos para comprobar la única frase." : `No hubo datos para comprobar ninguna de las ${n.sin_datos} frases.`;
  }
  const only = GUESSES.find((v) => n[v] === n.total);
  if (only) return n.total === 1 ? `La única frase comprobada era ${ADJETIVO[only][0]}.` : `Las ${n.total} frases comprobadas eran ${ADJETIVO[only][1]}.`;
  // «Ninguna» closes the sentence, so that the verb always goes with a number.
  const order = [...GUESSES.filter((v) => n[v]), ...GUESSES.filter((v) => !n[v])];
  const parts = order.map((v, i) => {
    if (!n[v]) return `ninguna ${ADJETIVO[v][0]}`;
    const one = n[v] === 1;
    return `${n[v]} ${i ? "" : one ? "era " : "eran "}${ADJETIVO[v][one ? 0 : 1]}`;
  });
  return `De ${n.total} frases comprobadas, ${enumerar(parts)}.`;
}

export const frasesTexto = (n: number, locale: UiLocale = "es") =>
  locale === "en" ? plural(n, "claim", "claims") : plural(n, "frase", "frases");

// ---------- dates ----------

const two = (n: number) => String(n).padStart(2, "0");

/** `2026-12-24`, on the device's calendar. */
export function diaDe(at: number): string {
  const d = new Date(at);
  return `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

export function horaDe(at: number): string {
  const d = new Date(at);
  return `${two(d.getHours())}:${two(d.getMinutes())}`;
}

/** Midnight at the start of the day that was `days` days before. By calendar: not every day has 24 hours. */
function inicioDelDia(now: number, days = 0): number {
  const d = new Date(now);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() - days).getTime();
}

export function nombreDia(at: number, now: number, locale: UiLocale = "es"): string {
  if (diaDe(at) === diaDe(now)) return locale === "en" ? "Today" : "Hoy";
  if (diaDe(at) === diaDe(inicioDelDia(now, 1))) return locale === "en" ? "Yesterday" : "Ayer";
  const sameYear = new Date(at).getFullYear() === new Date(now).getFullYear();
  const text = new Intl.DateTimeFormat(localeTag(locale), {
    ...(sameYear ? { weekday: "long" } : { year: "numeric" }),
    day: "numeric",
    month: "long",
  }).format(at);
  return text.charAt(0).toUpperCase() + text.slice(1);
}

// ---------- filters ----------

export interface Filtro {
  /** Today and the days before it, or everything. */
  dias: 7 | 30 | null;
  lugar: Place | null;
}

export function filtrar(sesiones: SavedSession[], { dias, lugar }: Filtro, now: number): SavedSession[] {
  const from = dias === null ? -Infinity : inicioDelDia(now, dias - 1);
  return sesiones
    .filter((s) => !lugar || s.place === lugar)
    .map((s) => ({ ...s, claims: s.claims.filter((c) => c.at >= from) }))
    .filter((s) => s.claims.length);
}

// ---------- groups ----------

export type Por = "tema" | "conversacion" | "dia" | "persona" | "lugar";

export interface Grupo {
  /** Empty for what has no topic or nobody assigned. */
  clave: string;
  nombre: string;
  detalle?: string;
  frases: Frase[];
  cuenta: Cuenta;
}

export const nombreSesion = (s: SavedSession, locale: UiLocale = "es") => s.title ?? lugarTexto(s.place, locale);

const alfabetico = (locale: UiLocale) => (a: Grupo, b: Grupo) =>
  a.nombre.localeCompare(b.nombre, locale, { sensitivity: "base", numeric: true });
/** What says the least goes last. */
const alFinal = (g: Grupo) => (g.clave === "" ? 2 : g.clave === "otros" ? 1 : 0);

export function agrupar(sesiones: SavedSession[], por: Por, now: number, locale: UiLocale = "es"): Grupo[] {
  const en = locale === "en";
  const groups = new Map<string, Omit<Grupo, "cuenta">>();
  for (const f of frasesDe(sesiones)) {
    const { frase, sesion } = f;
    const [clave, nombre, detalle] = ((): [string, string, string?] => {
      switch (por) {
        case "tema":
          return frase.topic ? [frase.topic, topicText(frase.topic, locale)] : ["", en ? "No topic" : "Sin tema"];
        case "conversacion":
          return [sesion.id, nombreSesion(sesion, locale), `${nombreDia(sesion.startedAt, now, locale)}, ${horaDe(sesion.startedAt)}`];
        case "dia":
          return [diaDe(frase.at), nombreDia(frase.at, now, locale)];
        case "persona":
          return frase.who ? [frase.who.normalize("NFC").toLocaleLowerCase(locale), frase.who] : ["", en ? "Unassigned" : "Sin asignar"];
        case "lugar":
          return [sesion.place, lugarTexto(sesion.place, locale)];
      }
    })();
    const group = groups.get(clave);
    if (group) group.frases.push(f);
    else groups.set(clave, { clave, nombre, frases: [f], ...(detalle && { detalle }) });
  }
  const list = [...groups.values()].map((g): Grupo => ({ ...g, cuenta: contar(g.frases) }));
  const cmp = alfabetico(locale);
  switch (por) {
    case "tema":
      return list.sort((a, b) => alFinal(a) - alFinal(b) || b.cuenta.total - a.cuenta.total || cmp(a, b));
    case "conversacion":
      return list.sort((a, b) => b.frases[0]!.sesion.startedAt - a.frases[0]!.sesion.startedAt);
    case "dia":
      return list.sort((a, b) => b.clave.localeCompare(a.clave));
    // Never by result: this is not a ranking of people.
    case "persona":
      return list.sort((a, b) => alFinal(a) - alFinal(b) || cmp(a, b));
    case "lugar":
      return list.sort((a, b) => b.clave.localeCompare(a.clave));
  }
}

// ---------- remarks ----------

/**
 * Up to two, about topics and never about people. Only between topics with enough claims, and only when one stands out:
 * with a tie there is nothing to say.
 */
export function observaciones(sesiones: SavedSession[], locale: UiLocale = "es"): string[] {
  const en = locale === "en";
  const topics = agrupar(sesiones, "tema", 0, locale).filter((g) => alFinal(g) === 0 && g.cuenta.total >= MINIMO);
  if (topics.length < 2) return [];
  const remark = (start: string, v: Guess): string[] => {
    // Cross products: 1/3 and 2/6 must be a tie.
    const compare = (a: Grupo, b: Grupo) => b.cuenta[v] * a.cuenta.total - a.cuenta[v] * b.cuenta.total;
    const [first, second] = [...topics].sort(compare);
    if (!first || !second || !first.cuenta[v] || compare(first, second) === 0) return [];
    const n = first.cuenta[v];
    if (en) return [`${start}: ${first.nombre}, ${n} of ${first.cuenta.total} ${ADJETIVO_EN[v]}.`];
    return [`${start}: ${first.nombre}, ${n} de ${first.cuenta.total} ${ADJETIVO[v][n === 1 ? 0 : 1]}.`];
  };
  return [
    ...remark(en ? "Most nuance" : "Donde más matices hubo", "en_parte"),
    ...remark(en ? "Most accurate" : "Donde más se acertó", "respaldado"),
  ];
}

/** The guesses made before seeing the verdict. Where there was no data, there was nothing to guess. */
export function pronosticos(sesiones: SavedSession[], locale: UiLocale = "es"): string | undefined {
  const guessed = frasesDe(sesiones).filter(({ frase }) => frase.guess && frase.label !== "sin_datos");
  if (!guessed.length) return undefined;
  const right = guessed.filter(({ frase }) => frase.guess === frase.label).length;
  return locale === "en"
    ? `Before seeing the verdict, you got ${right} of ${guessed.length} right.`
    : `Antes de ver el dato acertaste ${right} de ${guessed.length}.`;
}
