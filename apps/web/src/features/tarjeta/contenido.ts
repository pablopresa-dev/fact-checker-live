import type { Claim, Label, UiLocale } from "@fcl/shared";
import { closed } from "../../components/model";
import { safeUrl } from "../../components/report-text";
import { labelText } from "../../lib/i18n";
import { APP_NAME } from "../../name";

/**
 * Si lo que se comparte, imagen o texto, lleva el dato, que sale del texto de los resultados de la búsqueda. Las condiciones de Google limitan a
 * quién se enseña ese texto: con `false`, solo salen la frase, el veredicto y la fuente.
 */
export const DATO_EN_LA_IMAGEN = false;

export const PIE = "Comprobado automáticamente. Mira las fuentes.";
const PIE_EN = "Checked automatically. Check the sources.";
export const AVISO_NOMBRE = "Nombra a alguien: comprueba que quieres compartirlo.";
const AVISO_NOMBRE_EN = "Mentions someone: make sure you want to share this.";

export function pieDe(locale: UiLocale = "es"): string {
  return locale === "en" ? PIE_EN : PIE;
}

export function avisoNombreDe(locale: UiLocale = "es"): string {
  return locale === "en" ? AVISO_NOMBRE_EN : AVISO_NOMBRE;
}

export type Veredicto = Exclude<Label, "sin_datos">;

/** Lo que entra en la imagen. No hay sitio para quién lo dijo ni para la frase literal: no se pueden colar. */
export interface Contenido {
  frase: string;
  label: Veredicto;
  dato?: string;
  fuente?: string;
}

export type Motivo = "pendiente" | "sin_datos" | "no_coincide" | "en_marcha" | "sin_fuente";

/** Una línea sin caracteres invisibles, que podrían esconder texto o darle la vuelta. */
const limpia = (texto: string) =>
  texto
    .replace(/[\p{Cf}\u{e0000}-\u{e007f}]/gu, "")
    .replace(/[\s\p{Cc}]+/gu, " ")
    .trim();

/** Las fuentes que se pueden abrir, con su nombre. */
export function fuentesDe(c: Claim): { nombre: string; url: string }[] {
  return c.sources.flatMap((s) => {
    const url = safeUrl(s.url);
    return url ? [{ nombre: limpia(s.title) || new URL(url).hostname, url }] : [];
  });
}

/** Por qué no se puede compartir. Sin motivo, el veredicto es firme. */
export function porQueNo(c: Claim): Motivo | undefined {
  if (c.status !== "done") return "pendiente";
  if (!c.label || c.label === "sin_datos") return "sin_datos";
  if (c.second) return "no_coincide";
  if (c.completing || c.deep?.status === "running") return "en_marcha";
  if (!fuentesDe(c).length) return "sin_fuente";
  return undefined;
}

/** «falso.»: lo que va detrás de los dos puntos. */
export const enMinuscula = (label: Label, locale: UiLocale = "es") => `${labelText(label, locale).toLowerCase()}.`;

export function contenidoDe(c: Claim, conDato: boolean = DATO_EN_LA_IMAGEN, locale: UiLocale = "es"): Contenido | undefined {
  if (porQueNo(c)) return undefined;
  const fuentes = fuentesDe(c);
  const dato = conDato ? closed(limpia(c.summary ?? "")) : "";
  const mas = fuentes.length - 1;
  return {
    frase: closed(limpia(c.claim)),
    label: c.label as Veredicto,
    ...(dato && { dato }),
    fuente:
      locale === "en"
        ? `Source: ${fuentes[0]!.nombre}${mas ? ` and ${mas} more` : ""}`
        : `Fuente: ${fuentes[0]!.nombre}${mas ? ` y ${mas} más` : ""}`,
  };
}

/** Lo mismo que la imagen, para quien no la ve. */
export function enPalabras(c: Contenido, locale: UiLocale = "es"): string {
  return [c.frase, `${APP_NAME}: ${enMinuscula(c.label, locale)}`, c.dato, c.fuente, pieDe(locale)].filter(Boolean).join("\n");
}

export function textoConEnlaces(c: Claim, conDato: boolean = DATO_EN_LA_IMAGEN, locale: UiLocale = "es"): string | undefined {
  if (porQueNo(c)) return undefined;
  const dato = conDato ? closed(limpia(c.summary ?? "")) : "";
  const fuentes = fuentesDe(c);
  return [
    closed(limpia(c.claim)),
    `${APP_NAME}: ${enMinuscula(c.label!, locale)}`,
    ...(dato ? [dato] : []),
    "",
    locale === "en" ? (fuentes.length > 1 ? "Sources:" : "Source:") : fuentes.length > 1 ? "Fuentes:" : "Fuente:",
    ...fuentes.map((f) => (f.nombre === f.url ? f.url : `${f.nombre}: ${f.url}`)),
    "",
    pieDe(locale),
  ].join("\n");
}

const palabras = (texto: string) =>
  texto.normalize("NFD").replace(/\p{M}/gu, "").toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** Partes de un nombre que no señalan a nadie por sí solas. */
const PARTICULAS = new Set(["del", "las", "los", "san", "santa", "don", "dona", "van", "von", "der", "mac", "the"]);

/**
 * Si lo que se va a compartir nombra a alguien del contexto previo, entero o por una parte («Sánchez»). Solo busca los
 * nombres que recibe: no adivina otros.
 */
export function nombraAAlguien(c: Claim, names: readonly string[], conDato: boolean = DATO_EN_LA_IMAGEN): boolean {
  const texto = palabras([c.claim, conDato ? c.summary ?? "" : "", ...fuentesDe(c).map((f) => f.nombre)].join(" \n "));
  const sueltas = new Set(texto);
  const seguido = ` ${texto.join(" ")} `;
  return names.some((name) => {
    const partes = palabras(name);
    if (!partes.length) return false;
    return seguido.includes(` ${partes.join(" ")} `) || partes.some((p) => p.length > 2 && !PARTICULAS.has(p) && sueltas.has(p));
  });
}
