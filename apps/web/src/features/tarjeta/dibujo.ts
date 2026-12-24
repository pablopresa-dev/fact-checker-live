import type { UiLocale } from "@fcl/shared";
import { FORMATOS, componer, type Composicion, type Formato, type Medir } from "./composicion";
import { enPalabras, pieDe, type Contenido } from "./contenido";

const PESOS = [500, 600, 700, 800];
const ESPERA_LETRA_MS = 4000;

/** La letra de la página donde está el canvas, para no depender de cómo la llame su CSS. */
const familiaDe = (lienzo: HTMLCanvasElement) => getComputedStyle(lienzo).fontFamily || "system-ui, sans-serif";

/** Sin esto, el canvas dibuja con otra letra y no avisa. Si no llega, se sigue con la del sistema. */
export async function esperaLetra(lienzo: HTMLCanvasElement, c: Contenido, locale: UiLocale = "es"): Promise<void> {
  const texto = enPalabras(c, locale) + pieDe(locale);
  const cargas = Promise.all(PESOS.map((peso) => document.fonts.load(`${peso} 60px ${familiaDe(lienzo)}`, texto)));
  await Promise.race([cargas.catch(() => {}), new Promise((listo) => setTimeout(listo, ESPERA_LETRA_MS))]);
}

/** Dibuja la tarjeta a su tamaño real. Sin resultado, no cabía y el lienzo queda como estaba. */
export function dibujaTarjeta(lienzo: HTMLCanvasElement, c: Contenido, formato: Formato, locale: UiLocale = "es"): Composicion | undefined {
  const ctx = lienzo.getContext("2d");
  if (!ctx) return undefined;
  const familia = familiaDe(lienzo);
  const medir: Medir = (texto, peso, cuerpo) => {
    ctx.font = `${peso} ${cuerpo}px ${familia}`;
    return ctx.measureText(texto).width;
  };
  const composicion = componer(c, formato, medir, locale);
  if (!composicion) return undefined;
  // Cambiar el tamaño borra el lienzo y su estado.
  lienzo.width = FORMATOS[formato].ancho;
  lienzo.height = FORMATOS[formato].alto;
  ctx.textBaseline = "alphabetic";
  for (const t of composicion.trazos) {
    ctx.fillStyle = t.color;
    if (t.t === "texto") {
      ctx.font = `${t.peso} ${t.cuerpo}px ${familia}`;
      ctx.fillText(t.texto, t.x, t.y);
      continue;
    }
    ctx.beginPath();
    if (t.t === "caja") ctx.roundRect(t.x, t.y, t.ancho, t.alto, t.radio);
    else {
      const radio = t.cuerpo * 0.1;
      ctx.arc(t.x + radio, t.y - radio, radio, 0, Math.PI * 2);
      ctx.closePath();
      ctx.moveTo(t.x + 2 * radio, t.y - t.cuerpo * 0.52 + radio);
      ctx.arc(t.x + radio, t.y - t.cuerpo * 0.52 + radio, radio, 0, Math.PI * 2);
    }
    ctx.fill();
  }
  return composicion;
}
