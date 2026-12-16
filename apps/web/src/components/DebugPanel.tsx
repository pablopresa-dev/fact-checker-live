import { useState } from "react";
import type { VerifierEngine } from "@fcl/shared";
import { SPEAKER_NAME } from "./model";
import type { FactCheck } from "./useFactCheck";

const ENGINE_NAMES: Record<VerifierEngine, string> = {
  google: "Google Search",
  wikipedia: "Wikipedia",
  openai: "OpenAI + búsqueda web",
  meta: "Meta + búsqueda web",
  bedrock: "Bedrock + búsqueda web",
  openrouter: "OpenRouter + búsqueda web",
};

function average(values: (number | undefined)[]): string {
  const v = values.filter((x): x is number => x !== undefined);
  return v.length ? `${Math.round(v.reduce((a, b) => a + b, 0) / v.length)} ms` : "–";
}

/** Only with ?debug=1: test text and technical figures, of no use to the person listening. */
export function DebugPanel({ fc, onTyped }: { fc: FactCheck; onTyped: (text: string) => void }) {
  const [text, setText] = useState("");
  const done = fc.all.filter((c) => c.status === "done");
  const engines = [...new Set(done.flatMap((c) => (c.verifier ? [ENGINE_NAMES[c.verifier]] : [])))];
  return (
    <details className="debug" open>
      <summary>Depuración</summary>
      <form
        className="simulate"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onTyped(text.trim());
          setText("");
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label="Frase de prueba"
          placeholder="Escribe una frase para probar sin micro…"
        />
        <button type="submit" disabled={fc.server !== "open"}>
          Probar
        </button>
      </form>
      <p className="small">
        Voz a texto: {average(done.map((c) => c.timings.transcribeMs))} · Espera al detector:{" "}
        {average(done.map((c) => c.timings.settleMs))} · Detección: {average(done.map((c) => c.timings.detectMs))} · Espera a comprobar:{" "}
        {average(done.map((c) => c.timings.waitMs))} · Primer veredicto: {average(done.map((c) => c.timings.verifyMs))}
        {fc.config?.fastModel ? ` (gana el rápido: ${done.filter((c) => c.timings.lane === "fast").length} de ${done.length})` : ""} ·
        Total visible: {average(done.map(fc.latencyOf))} · Detector: {fc.detecting ? "ocupado" : "libre"}
      </p>
      {fc.config ? (
        <p className="small">
          {fc.config.transcribeModel} · {fc.config.detectorModel} · {fc.config.verifier} ({fc.config.verifierModel})
          {fc.config.fastModel ? ` · rápido: ${fc.config.fastModel}` : ""}
          {engines.length ? ` · Usado: ${engines.join(", ")}` : ""}
        </p>
      ) : null}
      <div className="transcript">
        {fc.lines.length === 0 ? <p>Sin transcripción aún.</p> : null}
        {fc.lines.slice(-25).map((l) => (
          <p key={l.seq}>
            {l.speaker ? `${SPEAKER_NAME[l.speaker]}: ` : ""}
            {l.text}
          </p>
        ))}
      </div>
    </details>
  );
}
