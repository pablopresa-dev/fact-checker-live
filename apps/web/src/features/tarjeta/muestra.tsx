import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { LABEL_TEXT, type Claim } from "@fcl/shared";
import { CompartirDato } from "./CompartirDato";
import { porQueNo } from "./contenido";
import "./muestra.css";

/** Datos inventados o de ejemplo, sin servidor. No son comprobaciones hechas por la aplicación. */
let n = 0;
const ejemplo = (claim: string, extra: Partial<Claim>): Claim => ({
  id: `ejemplo-${++n}`, claim, quote: "frase literal de ejemplo", score: 1, kind: "hecho", status: "done", label: "contradicho",
  sources: [{ title: "Fuente de ejemplo", url: "https://example.com/uno" }], trigger: "auto", surface: true, segSeq: n, speculative: false, timings: {}, createdAt: 0, ...extra,
});

const EJEMPLOS: Claim[] = [
  ejemplo("Solo usamos el 10 % del cerebro.", {
    summary: "Usamos casi todo el cerebro, y buena parte está activa incluso al dormir.",
    sources: [{ title: "Scientific American", url: "https://example.com/cerebro" }, { title: "Otra de ejemplo", url: "https://example.com/dos" }],
  }),
  ejemplo("En Alemania se trabaja más que en España.", {
    label: "en_parte", summary: "Aquí se echan unas 300 horas más al año, pero cada hora alemana rinde un 28 % más.", sources: [{ title: "OCDE", url: "https://example.com/horas" }],
  }),
  ejemplo("La luz cuesta en España menos que la media de Europa.", {
    label: "respaldado", summary: "Un hogar paga un 11 % menos que la media de la Unión Europea.", sources: [{ title: "Eurostat", url: "https://example.com/luz" }],
  }),
  ejemplo("Marta Nogal fue la primera alcaldesa de Villaejemplo.", { summary: "La primera fue Ana Muestra, en 1983.", sources: [{ title: "Ayuntamiento de Villaejemplo", url: "https://example.com/pueblo" }] }),
  ejemplo(`Villaejemplo, ${"que tiene una larguísima historia de ferias, mercados y romerías, ".repeat(5)}es el pueblo más antiguo de la provincia.`, {
    label: "en_parte", summary: `Hay tres pueblos con documentos anteriores. ${"El archivo provincial guarda referencias de varias épocas que no se ponen de acuerdo. ".repeat(6)}`,
  }),
  ejemplo("El queso de Villaejemplo es el más vendido del país.", { label: "sin_datos", sources: [] }),
];

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <main>
      <h1>Compartir un dato</h1>
      <p>Muestra con datos de ejemplo. El último no tiene datos y por eso no se puede compartir.</p>
      {EJEMPLOS.map((c) => (
        <article key={c.id}>
          <p className="frase">{c.claim}</p>
          <p>
            De hecho: {LABEL_TEXT[c.label!].toLowerCase()}. {c.summary}
          </p>
          {porQueNo(c) ? <p>No se puede compartir.</p> : null}
          <CompartirDato claim={c} names={["Marta Nogal"]} />
        </article>
      ))}
    </main>
  </StrictMode>,
);
