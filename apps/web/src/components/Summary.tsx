import { useEffect, useRef, useState } from "react";
import type { Claim } from "@fcl/shared";
import { UNCONFIRMED_TEXT, factOf, plural, type Place } from "./model";
import { SourcesList } from "./Sources";
import { COUNT_WORDS, countsOf, summaryOrder, summaryText } from "./summary-text";
import { Disagreement, VerdictWord, Who } from "./Verdict";

interface Props {
  claims: Claim[];
  place: Place;
  onBack: () => void;
  onNew: () => void;
}

export function Summary({ claims, place, onBack, onNew }: Props) {
  const [copied, setCopied] = useState<"yes" | "failed">();
  const title = useRef<HTMLHeadingElement>(null);
  const done = summaryOrder(claims);
  const pending = claims.length - done.length;

  useEffect(() => title.current?.focus(), []);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(summaryText(claims, place));
      setCopied("yes");
    } catch {
      setCopied("failed");
    }
  };

  return (
    <main className="summary">
      <h1 ref={title} tabIndex={-1}>
        Resumen de la sesión
      </h1>
      {done.length ? (
        <ul className="counts" aria-label="Veredictos">
          {countsOf(claims).map(({ label, count }) => (
            <li key={label} className={label}>
              <strong>{count}</strong> {COUNT_WORDS[label][count === 1 ? 0 : 1]}
            </li>
          ))}
        </ul>
      ) : (
        <p className="hint">No hay ningún dato comprobado en esta sesión.</p>
      )}
      {pending ? <p className="hint">{plural(pending, "dato sigue", "datos siguen")} sin comprobar.</p> : null}

      <div className="summary-actions">
        {done.length ? (
          <button type="button" className="cta-start" onClick={() => void copy()}>
            Copiar resumen
          </button>
        ) : null}
        <button type="button" className="dock-btn" onClick={onBack}>
          Volver a la sesión
        </button>
        <button type="button" className="dock-btn" onClick={onNew}>
          Nueva sesión
        </button>
      </div>
      <p className="small" role="status">
        {copied === "yes" ? <strong>Resumen copiado. </strong> : null}
        {copied === "failed" ? <strong>El navegador no deja copiar: selecciona el texto y cópialo tú. </strong> : null}
        No se guarda en ningún sitio: se borra al empezar otra sesión o cerrar la página.
      </p>
      {copied === "failed" ? (
        <textarea
          className="copy-text"
          readOnly
          rows={8}
          value={summaryText(claims, place)}
          aria-label="Texto del resumen"
          onFocus={(e) => e.currentTarget.select()}
        />
      ) : null}

      <ul className="timeline">
        {done.map((c) => (
          <li key={c.id} className="timeline-item">
            <div className="timeline-top">
              <VerdictWord claim={c} size="sm" />
              <Who claim={c} withTime />
            </div>
            <p className="claim-quote">«{c.claim}»</p>
            <p className="verdict-summary">{factOf(c)}</p>
            <SourcesList sources={c.sources} />
            {c.unconfirmed ? <p className="small">{UNCONFIRMED_TEXT[c.unconfirmed]}</p> : null}
            {c.second ? (
              <section className="second" aria-label="Segunda comprobación">
                <Disagreement claim={c} />
                <p>{c.second.summary}</p>
                <SourcesList sources={c.second.sources} name="Fuentes de la segunda comprobación" />
              </section>
            ) : null}
          </li>
        ))}
      </ul>
    </main>
  );
}
