import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { LABEL_TEXT, type Claim, type Guess, type Label, type Topic } from "@fcl/shared";
import { whoSaid, type Place } from "../../components/model";
import { almacenEnMemoria } from "./almacen";
import { sesionesDeEjemplo } from "./ejemplo";
import { EnNumeros } from "./EnNumeros";
import { GuardarResultados } from "./GuardarResultados";
import { QuienLoDijo, usePersonas } from "./QuienLoDijo";
import { fraseGuardado, useGuardado } from "./useGuardado";
import "./muestra.css";

/** Sample page: made-up data, in memory. No server, no microphone and nothing saved but the «Guardar siempre» setting. */

const now = Date.now();
const claim = (n: number, text: string, label: Label, extra: Partial<Claim> = {}): Claim => ({
  id: `muestra-${n}`, claim: `Ejemplo: ${text}`, quote: "", score: 1, kind: "hecho", status: "done", label, sources: [], trigger: "auto", surface: true,
  segSeq: n, speculative: false, timings: {}, createdAt: now - (10 - n) * 60_000, ...extra,
});
const CLAIMS = [
  claim(1, "Villaejemplo tiene 9.000 habitantes.", "contradicho", { speaker: "llamada", correctedBy: "muestra-2" }),
  claim(2, "Villaejemplo tiene 3.000 habitantes.", "respaldado", { speaker: "llamada", corrects: "muestra-1" }),
  claim(3, "el puente de Villaejemplo es el más largo de la comarca.", "en_parte", { speaker: "yo", attribution: "dudosa" }),
  claim(4, "el tranvía de Villaejemplo abrió en 1950.", "contradicho", { speaker: "yo" }),
];
const TOPICS: Record<string, Topic> = { "muestra-2": "geografia", "muestra-3": "geografia", "muestra-4": "historia" };
const GUESSES: Record<string, Guess> = { "muestra-4": "contradicho" };
const SPAN = { from: now - 10 * 60_000, to: now };
const PREVIOS = ["Ana", "Luis"];

const lleno = almacenEnMemoria(sesionesDeEjemplo(now));
const vacio = almacenEnMemoria();

function Muestra() {
  const [view, setView] = useState(new URLSearchParams(location.search).get("ver") ?? "numeros");
  const [place, setPlace] = useState<Place>("persona");
  const personas = usePersonas(PREVIOS);
  const almacen = view === "vacio" ? vacio : lleno;
  const guardado = useGuardado({ claims: CLAIMS, place, span: SPAN, topics: TOPICS, guesses: GUESSES, who: personas.who, title: "Ejemplo: esta conversación" }, lleno);

  return (
    <>
      <nav className="muestra-barra" aria-label="Muestra">
        <span>Muestra con datos de ejemplo</span>
        {[["numeros", "En números"], ["vacio", "Vacío"], ["final", "Final de una conversación"]].map(([key, text]) => (
          <button key={key} type="button" aria-pressed={view === key} onClick={() => setView(key!)}>
            {text}
          </button>
        ))}
      </nav>
      {view === "final" ? (
        <main className="muestra-fin">
          <h1>Resumen de ejemplo</h1>
          <GuardarResultados guardado={guardado} onVer={() => setView("numeros")} />
          <p>{fraseGuardado(guardado)}</p>
          <button type="button" className="num-boton" onClick={() => setPlace(place === "persona" ? "llamada" : "persona")}>
            Cambiar a {place === "persona" ? "llamada" : "en persona"}
          </button>
          <ul>
            {CLAIMS.map((c) => (
              <li key={c.id}>
                <p>{c.claim}</p>
                {LABEL_TEXT[c.label!]}
                {place === "llamada" ? `. ${whoSaid(c)}` : ""}
                <QuienLoDijo claim={c} place={place} personas={personas} />
              </li>
            ))}
          </ul>
        </main>
      ) : (
        <EnNumeros key={view} almacen={almacen} onBack={() => setView("final")} />
      )}
    </>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Muestra />
  </StrictMode>,
);
