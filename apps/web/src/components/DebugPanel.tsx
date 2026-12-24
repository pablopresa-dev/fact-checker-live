import { useState } from "react";
import type { UiLocale, VerifierEngine } from "@fcl/shared";
import { useLocale } from "../lib/i18n";
import { speakerName } from "./model";
import type { FactCheck } from "./useFactCheck";

const ENGINE_NAMES: Record<UiLocale, Record<VerifierEngine, string>> = {
  es: {
    google: "Google Search",
    wikipedia: "Wikipedia",
    openai: "OpenAI + búsqueda web",
    meta: "Meta + búsqueda web",
    bedrock: "Bedrock + búsqueda web",
    openrouter: "OpenRouter + búsqueda web",
  },
  en: {
    google: "Google Search",
    wikipedia: "Wikipedia",
    openai: "OpenAI + web search",
    meta: "Meta + web search",
    bedrock: "Bedrock + web search",
    openrouter: "OpenRouter + web search",
  },
};

function average(values: (number | undefined)[]): string {
  const v = values.filter((x): x is number => x !== undefined);
  return v.length ? `${Math.round(v.reduce((a, b) => a + b, 0) / v.length)} ms` : "–";
}

/** Only with ?debug=1: test text and technical figures, of no use to the person listening. */
export function DebugPanel({ fc, onTyped }: { fc: FactCheck; onTyped: (text: string) => void }) {
  const locale = useLocale();
  const en = locale === "en";
  const [text, setText] = useState("");
  const done = fc.all.filter((c) => c.status === "done");
  const engines = [...new Set(done.flatMap((c) => (c.verifier ? [ENGINE_NAMES[locale][c.verifier]] : [])))];
  return (
    <details className="debug" open>
      <summary>{en ? "Debug" : "Depuración"}</summary>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) onTyped(text.trim());
          setText("");
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          aria-label={en ? "Test sentence" : "Frase de prueba"}
          placeholder={en ? "Type a sentence to test without a mic…" : "Escribe una frase para probar sin micro…"}
        />
        <button type="submit" className="btn" disabled={fc.server !== "open"}>
          {en ? "Test" : "Probar"}
        </button>
      </form>
      <p className="hint">
        {en ? (
          <>
            Speech to text: {average(done.map((c) => c.timings.transcribeMs))} · Detector wait:{" "}
            {average(done.map((c) => c.timings.settleMs))} · Detection: {average(done.map((c) => c.timings.detectMs))} · Verify wait:{" "}
            {average(done.map((c) => c.timings.waitMs))} · First verdict: {average(done.map((c) => c.timings.verifyMs))}
            {fc.config?.fastModel ? ` (fast wins: ${done.filter((c) => c.timings.lane === "fast").length} of ${done.length})` : ""} ·
            Visible total: {average(done.map(fc.latencyOf))} · Detector: {fc.detecting ? "busy" : "idle"}
          </>
        ) : (
          <>
            Voz a texto: {average(done.map((c) => c.timings.transcribeMs))} · Espera al detector:{" "}
            {average(done.map((c) => c.timings.settleMs))} · Detección: {average(done.map((c) => c.timings.detectMs))} · Espera a comprobar:{" "}
            {average(done.map((c) => c.timings.waitMs))} · Primer veredicto: {average(done.map((c) => c.timings.verifyMs))}
            {fc.config?.fastModel ? ` (gana el rápido: ${done.filter((c) => c.timings.lane === "fast").length} de ${done.length})` : ""} ·
            Total visible: {average(done.map(fc.latencyOf))} · Detector: {fc.detecting ? "ocupado" : "libre"}
          </>
        )}
      </p>
      {fc.config ? (
        <p className="hint">
          {fc.config.transcribeModel} · {fc.config.detectorModel} · {fc.config.verifier} ({fc.config.verifierModel})
          {fc.config.fastModel ? ` · ${en ? "fast" : "rápido"}: ${fc.config.fastModel}` : ""}
          {engines.length ? ` · ${en ? "Used" : "Usado"}: ${engines.join(", ")}` : ""}
        </p>
      ) : null}
      <div className="transcript">
        {fc.lines.length === 0 ? <p>{en ? "No transcript yet." : "Sin transcripción aún."}</p> : null}
        {fc.lines.slice(-25).map((l) => (
          <p key={l.seq}>
            {l.speaker ? `${speakerName(l.speaker, locale)}: ` : ""}
            {l.text}
          </p>
        ))}
      </div>
    </details>
  );
}
