import { LABEL_TEXT, TOPIC_TEXT } from "@fcl/shared";
import { LUGAR_TEXTO, diaDe, frasesDe, horaDe } from "./calculo";
import { VERSION, type SavedSession } from "./datos";

/** The files with everything saved. Pure: the screen is the one that downloads them. */

/** Always quoted. A spreadsheet runs what begins with =, +, - or @, also behind spaces: an apostrophe makes it text. */
function celda(text: string): string {
  const safe = /^\s*[=+\-@]/.test(text) ? `'${text}` : text;
  return `"${safe.replace(/"/g, '""')}"`;
}

const COLUMNAS = ["Conversación", "Título", "Día", "Hora", "Lugar", "Persona", "Tema", "Afirmación", "Veredicto", "Pronóstico"];

/** With semicolons and a byte order mark: what a spreadsheet in Spanish opens in columns and with its accents. */
export function aCsv(sesiones: SavedSession[]): string {
  const rows = frasesDe(sesiones).map(({ frase, sesion }) => [
    sesion.id,
    sesion.title ?? "",
    diaDe(frase.at),
    horaDe(frase.at),
    LUGAR_TEXTO[sesion.place],
    frase.who ?? "",
    frase.topic ? TOPIC_TEXT[frase.topic] : "",
    frase.claim,
    LABEL_TEXT[frase.label],
    frase.guess ? LABEL_TEXT[frase.guess] : "",
  ]);
  return `\uFEFF${[COLUMNAS, ...rows].map((r) => `${r.map(celda).join(";")}\r\n`).join("")}`;
}

export function aJson(sesiones: SavedSession[]): string {
  return `${JSON.stringify({ formato: "en-numeros", v: VERSION, sesiones }, null, 2)}\n`;
}

export const nombreArchivo = (now: number, ext: "csv" | "json") => `en-numeros-${diaDe(now)}.${ext}`;
