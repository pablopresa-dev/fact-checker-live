import { createRoot } from "react-dom/client";
import { LABEL_TEXT, type Claim, type Label } from "@fcl/shared";
import { ComprobarTexto } from "./ComprobarTexto";
import type { Connect } from "./comprobacion";

const examples: { claim: string; label: Label; summary: string }[] = [
  { claim: "Venus es el planeta más cercano al Sol.", label: "contradicho", summary: "Mercurio está más cerca del Sol que Venus." },
  { claim: "Un año en Marte dura unos 687 días terrestres.", label: "respaldado", summary: "Es el tiempo que tarda Marte en dar una vuelta al Sol." },
  { claim: "Saturno es el único planeta con anillos.", label: "contradicho", summary: "Júpiter, Urano y Neptuno también tienen anillos." },
];

const connect: Connect = (receive) => {
  const timers: ReturnType<typeof setTimeout>[] = [];
  timers.push(setTimeout(() => receive({
    type: "ready", mode: "auto",
    config: { transcribeModel: "", detectorModel: "", verifierModel: "", verifier: "auto", languageCodes: [], maxVerifyPerMin: 60, deep: false },
  }), 150));
  return {
    send(msg) {
      if (msg.type !== "text_input") return;
      const sample = examples.find((item) => item.claim === msg.text);
      receive({ type: "detector_state", busy: true });
      timers.push(setTimeout(() => {
        if (sample) {
          const claim: Claim = {
            id: sample.claim, claim: sample.claim, quote: sample.claim, segSeq: msg.seq, score: 1,
            kind: "hecho", status: "checking", sources: [], trigger: "auto", surface: true,
            speculative: false, timings: {}, createdAt: Date.now(),
          };
          receive({ type: "claim", claim });
          timers.push(setTimeout(() => receive({ type: "claim", claim: { ...claim, ...sample, status: "done" } }), 1100));
        }
        receive({ type: "detector_state", busy: false });
      }, 350));
    },
    close() { timers.forEach(clearTimeout); },
  };
};

function exampleCard(c: Claim) {
  return (
    <article className="txt-result">
      <h3>{c.claim}</h3>
      <p><strong>De hecho: <span data-label={c.label}>{LABEL_TEXT[c.label!]}.</span></strong></p>
      <p>{c.summary}</p>
    </article>
  );
}

createRoot(document.getElementById("root")!).render(
  <>
    <div className="txt-brand">De hecho<span>:</span></div>
    <ComprobarTexto ejemplo={{ text: examples.map((c) => c.claim).join(" "), connect }} renderClaim={exampleCard} />
    <span className="txt-example">Ejemplo sin conexión</span>
  </>,
);
