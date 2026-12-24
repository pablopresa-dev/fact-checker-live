import type { UiLocale } from "@fcl/shared";
import { APP_NAME } from "../../name";
import { enMinuscula, pieDe, type Contenido, type Veredicto } from "./contenido";

/** Dónde va cada cosa en la imagen. No toca el canvas: recibe cómo medir y devuelve una lista de trazos. */

export type Formato = "vertical" | "cuadrada";
export const FORMATOS: Record<Formato, { nombre: string; ancho: number; alto: number }> = {
  vertical: { nombre: "Vertical", ancho: 1080, alto: 1350 },
  cuadrada: { nombre: "Cuadrada", ancho: 1080, alto: 1080 },
};

const FORMATO_EN: Record<Formato, string> = {
  vertical: "Portrait",
  cuadrada: "Square",
};

export function formatoNombre(formato: Formato, locale: UiLocale = "es"): string {
  return locale === "en" ? FORMATO_EN[formato] : FORMATOS[formato].nombre;
}

/** Ancho de un texto en píxeles. */
export type Medir = (texto: string, peso: number, cuerpo: number) => number;

/** `y` es la línea base en textos y dos puntos, y el borde de arriba en las cajas. */
export type Trazo =
  | { t: "caja"; x: number; y: number; ancho: number; alto: number; radio: number; color: string }
  | { t: "texto"; texto: string; x: number; y: number; cuerpo: number; peso: number; color: string }
  | { t: "dos_puntos"; x: number; y: number; cuerpo: number; color: string };

export interface Composicion {
  trazos: Trazo[];
  /** No cabía todo con letra legible: solo van la frase y el veredicto. */
  recortada: boolean;
}

/** Fijos, y no las variables de la página: la imagen es la misma con cualquier tema. */
const COLOR = { fondo: "#F3F4F2", papel: "#FFFFFF", tinta: "#17191C", suave: "#5B6167", marca: "#1F45D1" };
const TONO: Record<Veredicto, string> = { contradicho: "#B4271C", en_parte: "#835300", respaldado: "#0A6A43" };

const MARGEN = 64;
const RELLENO = 56;
const RADIO = 48;
/** Separación mínima entre la frase y la ficha. */
const AIRE = 44;
const PIE_CUERPO = 29;
const LOGO_CUERPO = 58;
/** Los dos puntos de `rotulo()` en la maqueta: margen y ancho, en partes del cuerpo. */
const PUNTOS = { margen: 0.075, ancho: 0.2, alto: 0.52 };

/** Del tamaño cómodo al mínimo legible en un móvil. */
const CUERPOS: Record<Formato, { frase: [number, number]; dato: [number, number]; fuente: [number, number] }> = {
  vertical: { frase: [96, 42], dato: [54, 36], fuente: [36, 30] },
  cuadrada: { frase: [80, 40], dato: [46, 34], fuente: [33, 29] },
};
const INTERLINEA = { frase: 1.1, veredicto: 1, dato: 1.27, fuente: 1.3, pie: 1.3 };

/** Una palabra más ancha que la línea se parte: es mejor que salirse. */
function trocea(palabra: string, ancho: number, mide: (t: string) => number, locale: UiLocale = "es"): string[] {
  if (mide(palabra) <= ancho) return [palabra];
  const trozos: string[] = [];
  let trozo = "";
  for (const { segment } of new Intl.Segmenter(locale).segment(palabra)) {
    if (trozo && mide(trozo + segment) > ancho) {
      trozos.push(trozo);
      trozo = "";
    }
    trozo += segment;
  }
  return [...trozos, trozo];
}

function envuelve(texto: string, ancho: number, mide: (t: string) => number, locale: UiLocale = "es"): string[] {
  // «11 %» no se separa.
  const palabras = texto.replace(/(\d) (?=[%€$°])/g, "$1\u00a0").split(" ").filter(Boolean).flatMap((p) => trocea(p, ancho, mide, locale));
  const lineas: string[] = [];
  for (const p of palabras) {
    const ultima = lineas.at(-1);
    if (ultima !== undefined && mide(`${ultima} ${p}`) <= ancho) lineas[lineas.length - 1] = `${ultima} ${p}`;
    else lineas.push(p);
  }
  return lineas;
}

/** Líneas que caben en `ancho`, repartidas para que la última no se quede con una palabra suelta. */
export function enLineas(texto: string, ancho: number, mide: (t: string) => number, locale: UiLocale = "es"): string[] {
  const lineas = envuelve(texto, ancho, mide, locale);
  if (lineas.length < 2) return lineas;
  let [poco, justo] = [ancho / 2, ancho];
  while (justo - poco > 4) {
    const medio = (poco + justo) / 2;
    if (envuelve(texto, medio, mide, locale).length > lineas.length) poco = medio;
    else justo = medio;
  }
  const repartidas = envuelve(texto, justo, mide, locale);
  // Con menos ancho se podría haber partido una palabra que antes cabía entera.
  return repartidas.join(" ") === lineas.join(" ") ? repartidas : lineas;
}

interface Parrafo {
  lineas: string[];
  cuerpo: number;
  peso: number;
  interlinea: number;
  color: string;
}

const altoDe = (p: Parrafo | undefined) => (p ? p.lineas.length * p.cuerpo * p.interlinea : 0);
/** Línea base de una línea que empieza en `y`, con las mayúsculas centradas en su alto. */
const base = (y: number, cuerpo: number, interlinea: number) => y + (cuerpo * interlinea) / 2 + cuerpo * 0.35;

function ponParrafo(p: Parrafo, x: number, y: number): Trazo[] {
  return p.lineas.map((texto, i) => ({
    t: "texto", texto, x, y: base(y + i * p.cuerpo * p.interlinea, p.cuerpo, p.interlinea), cuerpo: p.cuerpo, peso: p.peso, color: p.color,
  }));
}

const anchoRotulo = (medir: Medir, cuerpo: number) => medir(APP_NAME, 800, cuerpo) + (PUNTOS.margen + PUNTOS.ancho) * cuerpo;

/** «De hecho» y sus dos puntos dibujados, no escritos. */
function ponRotulo(medir: Medir, x: number, y: number, cuerpo: number, puntos: string): Trazo[] {
  return [
    { t: "texto", texto: APP_NAME, x, y, cuerpo, peso: 800, color: COLOR.tinta },
    { t: "dos_puntos", x: x + medir(APP_NAME, 800, cuerpo) + PUNTOS.margen * cuerpo, y, cuerpo, color: puntos },
  ];
}

/** Intenta componerlo a una escala: 1, lo más grande; 0, el mínimo legible. */
function prueba(c: Contenido, formato: Formato, medir: Medir, escala: number, locale: UiLocale = "es"): Trazo[] | undefined {
  const { ancho, alto } = FORMATOS[formato];
  const util = ancho - 2 * MARGEN;
  const dentro = util - 2 * RELLENO;
  const parrafo = (texto: string, [max, min]: [number, number], peso: number, interlinea: number, cabe: number, color: string): Parrafo => {
    const cuerpo = Math.round(min + (max - min) * escala);
    return { lineas: enLineas(texto, cabe, (t) => medir(t, peso, cuerpo), locale), cuerpo, peso, interlinea, color };
  };
  const cuerpos = CUERPOS[formato];
  const [fraseMax, fraseMin] = cuerpos.frase;
  // Sin dato hay más sitio: lo aprovecha la frase.
  const frase = parrafo(c.frase, [c.dato ? fraseMax : fraseMax * 1.2, fraseMin], 700, INTERLINEA.frase, util, COLOR.tinta);
  const dato = c.dato ? parrafo(c.dato, cuerpos.dato, 600, INTERLINEA.dato, dentro, COLOR.tinta) : undefined;
  const fuente = c.fuente ? parrafo(c.fuente, cuerpos.fuente, 500, INTERLINEA.fuente, dentro, COLOR.suave) : undefined;

  // El veredicto llena el ancho de la ficha: en dos líneas si hay sitio y en una si hay mucho que contar.
  const palabra = enMinuscula(c.label, locale);
  const enUna = escala < 0.4;
  const espacio = 0.24;
  const anchoA100 = enUna
    ? anchoRotulo(medir, 100) + espacio * 100 + medir(palabra, 800, 100)
    : Math.max(anchoRotulo(medir, 100), medir(palabra, 800, 100));
  const tope = Math.floor((dentro / anchoA100) * 100);
  const cuerpoV = enUna ? tope : Math.round(Math.min(tope, 190) * (0.72 + 0.28 * escala));
  const altoV = cuerpoV * INTERLINEA.veredicto * (enUna ? 1 : 2);

  const antesDato = dato ? Math.round(dato.cuerpo * 0.75) : 0;
  const antesFuente = fuente ? Math.round(fuente.cuerpo * 1.1) : 0;
  const altoFicha = 2 * RELLENO + altoV + antesDato + altoDe(dato) + antesFuente + altoDe(fuente);

  const anchoLogo = anchoRotulo(medir, LOGO_CUERPO);
  const pie: Parrafo = {
    lineas: enLineas(pieDe(locale), Math.min(460, util - anchoLogo - 40), (t) => medir(t, 500, PIE_CUERPO), locale),
    cuerpo: PIE_CUERPO, peso: 500, interlinea: INTERLINEA.pie, color: COLOR.suave,
  };
  const yPie = alto - MARGEN - altoDe(pie) + 6;
  const finFicha = yPie - 38;
  const sobra = finFicha - MARGEN - altoDe(frase) - AIRE - altoFicha;
  if (sobra < 0) return undefined;

  // Lo que sobra va casi todo a la ficha, hasta un límite: el resto separa la frase del veredicto.
  const holgura = Math.min(sobra * 0.6, dato ? 150 : 60);
  const yFicha = finFicha - altoFicha - holgura;
  const xF = MARGEN + RELLENO;
  let y = yFicha + RELLENO;
  const veredicto: Trazo[] = [];
  const base1 = base(y, cuerpoV, INTERLINEA.veredicto);
  veredicto.push(...ponRotulo(medir, xF, base1, cuerpoV, COLOR.tinta), {
    t: "texto",
    texto: palabra,
    x: enUna ? xF + anchoRotulo(medir, cuerpoV) + espacio * cuerpoV : xF,
    y: enUna ? base1 : base1 + cuerpoV * INTERLINEA.veredicto,
    cuerpo: cuerpoV, peso: 800, color: TONO[c.label],
  });
  y += altoV + antesDato + holgura * 0.35;
  return [
    { t: "caja", x: 0, y: 0, ancho, alto, radio: 0, color: COLOR.fondo },
    ...ponParrafo(frase, MARGEN, MARGEN - 6),
    { t: "caja", x: MARGEN, y: yFicha, ancho: util, alto: finFicha - yFicha, radio: RADIO, color: COLOR.papel },
    ...veredicto,
    ...(dato ? ponParrafo(dato, xF, y) : []),
    ...(fuente ? ponParrafo(fuente, xF, finFicha - RELLENO - altoDe(fuente) + 6) : []),
    ...ponParrafo(pie, MARGEN, yPie),
    ...ponRotulo(medir, ancho - MARGEN - anchoLogo, yPie + altoDe(pie) / 2 + LOGO_CUERPO * 0.35, LOGO_CUERPO, COLOR.marca),
  ];
}

/** La letra más grande con la que cabe todo. Sin resultado, ni la frase sola cabe con letra legible. */
export function componer(c: Contenido, formato: Formato, medir: Medir, locale: UiLocale = "es"): Composicion | undefined {
  const corto: Contenido = { frase: c.frase, label: c.label };
  for (const contenido of [c, corto]) {
    for (let paso = 20; paso >= 0; paso--) {
      const trazos = prueba(contenido, formato, medir, paso / 20, locale);
      if (trazos) return { trazos, recortada: contenido === corto };
    }
  }
  return undefined;
}
