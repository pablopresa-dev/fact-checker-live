import { LABEL_TEXT, type Claim, type Label } from "@fcl/shared";
import { closed } from "../../components/model";
import { safeUrl } from "../../components/report-text";
import { APP_NAME } from "../../name";

/**
 * Si lo que se comparte, imagen o texto, lleva el dato, que sale del texto de los resultados de la búsqueda. Las condiciones de Google limitan a
 * quién se enseña ese texto: con `false`, solo salen la frase, el veredicto y la fuente.
 */
export const DATO_EN_LA_IMAGEN = false;

export const PIE = "Comprobado automáticamente. Mira las fuentes.";
export const AVISO_NOMBRE = "Nombra a alguien: comprueba que quieres compartirlo.";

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
export const enMinuscula = (label: Label) => `${LABEL_TEXT[label].toLowerCase()}.`;

export function contenidoDe(c: Claim, conDato: boolean = DATO_EN_LA_IMAGEN): Contenido | undefined {
  if (porQueNo(c)) return undefined;
  const fuentes = fuentesDe(c);
  const dato = conDato ? closed(limpia(c.summary ?? "")) : "";
  const mas = fuentes.length - 1;
  return {
    frase: closed(limpia(c.claim)),
    label: c.label as Veredicto,
    ...(dato && { dato }),
    fuente: `Fuente: ${fuentes[0]!.nombre}${mas ? ` y ${mas} más` : ""}`,
  };
}

/** Lo mismo que la imagen, para quien no la ve. */
export function enPalabras(c: Contenido): string {
  return [c.frase, `${APP_NAME}: ${enMinuscula(c.label)}`, c.dato, c.fuente, PIE].filter(Boolean).join("\n");
}

export function textoConEnlaces(c: Claim, conDato: boolean = DATO_EN_LA_IMAGEN): string | undefined {
  if (porQueNo(c)) return undefined;
  const dato = conDato ? closed(limpia(c.summary ?? "")) : "";
  const fuentes = fuentesDe(c);
  return [
    closed(limpia(c.claim)),
    `${APP_NAME}: ${enMinuscula(c.label!)}`,
    ...(dato ? [dato] : []),
    "",
    fuentes.length > 1 ? "Fuentes:" : "Fuente:",
    ...fuentes.map((f) => (f.nombre === f.url ? f.url : `${f.nombre}: ${f.url}`)),
    "",
    PIE,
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
