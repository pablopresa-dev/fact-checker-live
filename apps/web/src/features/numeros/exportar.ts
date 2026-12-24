import type { UiLocale } from "@fcl/shared";
import { labelText, topicText } from "../../lib/i18n";
import { diaDe, frasesDe, horaDe, lugarTexto } from "./calculo";
import { VERSION, type SavedSession } from "./datos";

/** The files with everything saved. Pure: the screen is the one that downloads them. */

/** Always quoted. A spreadsheet runs what begins with =, +, - or @, also behind spaces: an apostrophe makes it text. */
function celda(text: string): string {
  const safe = /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

const COLUMNAS: Record<UiLocale, string[]> = {
  es: ["Conversación", "Título", "Día", "Hora", "Lugar", "Persona", "Tema", "Afirmación", "Veredicto", "Pronóstico"],
  en: ["Conversation", "Title", "Date", "Time", "Place", "Person", "Topic", "Claim", "Verdict", "Guess"],
};

/** With semicolons in Spanish and commas in English, plus a byte order mark for spreadsheet apps. */
export function aCsv(sesiones: SavedSession[], locale: UiLocale = "es"): string {
  const sep = locale === "en" ? "," : ";";
  const rows = frasesDe(sesiones).map(({ frase, sesion }) => [
    sesion.id,
    sesion.title ?? "",
    diaDe(frase.at),
    horaDe(frase.at),
    lugarTexto(sesion.place, locale),
    frase.who ?? "",
    frase.topic ? topicText(frase.topic, locale) : "",
    frase.claim,
    labelText(frase.label, locale),
    frase.guess ? labelText(frase.guess, locale) : "",
  ]);
  return `\uFEFF${[COLUMNAS[locale], ...rows].map((r) => `${r.map(celda).join(sep)}\r\n`).join("")}`;
}

export function aJson(sesiones: SavedSession[]): string {
  return `${JSON.stringify({ formato: "en-numeros", v: VERSION, sesiones }, null, 2)}\n`;
}

export const nombreArchivo = (now: number, ext: "csv" | "json", locale: UiLocale = "es") =>
  `${locale === "en" ? "in-numbers" : "en-numeros"}-${diaDe(now)}.${ext}`;
