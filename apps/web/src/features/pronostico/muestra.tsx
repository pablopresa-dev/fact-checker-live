import { StrictMode, useState } from "react";
import { createRoot } from "react-dom/client";
import { LABEL_TEXT, type Claim, type Label } from "@fcl/shared";
import { Pronostico } from "./Pronostico";
import { usePronosticos } from "./usePronosticos";
import "./muestra.css";

const EJEMPLO: Claim = {
  id: "ejemplo", claim: "Solo usamos el 10 % del cerebro.", quote: "frase literal de ejemplo", score: 1, kind: "hecho", status: "checking",
  sources: [], trigger: "auto", surface: true, segSeq: 1, speculative: false, timings: {}, createdAt: 0,
};

function Muestra() {
  const { pronosticos, decir, vaciar } = usePronosticos();
  const [claim, setClaim] = useState(EJEMPLO);
  const llega = (label: Label) => setClaim((c) => ({ ...c, status: "done", label }));
  return (
    <main>
      <h1>¿Tú qué dirías?</h1>
      <p>Muestra con una frase de ejemplo. Los botones de abajo hacen de servidor.</p>
      <article>
        <p className="frase">{claim.claim}</p>
        <p id="veredicto">{claim.status === "done" ? `De hecho: ${LABEL_TEXT[claim.label!].toLowerCase()}.` : "Comprobando…"}</p>
        <Pronostico key={claim.id} claim={claim} guess={pronosticos[claim.id]} onGuess={(g) => decir(claim, g)} />
      </article>
      <article id="servidor">
        <p>Llega el veredicto:</p>
        {(Object.keys(LABEL_TEXT) as Label[]).map((l) => (
          <button key={l} type="button" onClick={() => llega(l)}>
            {LABEL_TEXT[l]}
          </button>
        ))}
        <button
          type="button"
          onClick={() => {
            vaciar();
            setClaim({ ...EJEMPLO, id: `ejemplo-${Date.now()}` });
          }}
        >
          Reiniciar la sesión
        </button>
      </article>
    </main>
  );
}

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <Muestra />
  </StrictMode>,
);
