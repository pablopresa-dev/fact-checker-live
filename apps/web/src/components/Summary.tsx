import { useEffect, useRef, useState } from "react";
import type { Claim } from "@fcl/shared";
import { UNCONFIRMED_TEXT, factOf, plural, type Place } from "./model";
import { Report } from "./Report";
import type { Span } from "./report-text";
import { SearchSuggestions, SourcesList } from "./Sources";
import { COUNT_WORDS, countsOf, summaryOrder } from "./summary-text";
import { Disagreement, Question, Rectified, VerdictWord, Who } from "./Verdict";

interface Props {
  claims: Claim[];
  /** From the first thing heard to the last one. */
  span?: Span;
  place: Place;
  onBack: () => void;
  onNew: () => void;
}

export function Summary({ claims, span, place, onBack, onNew }: Props) {
  const [reporting, setReporting] = useState(false);
  const title = useRef<HTMLHeadingElement>(null);
  const done = summaryOrder(claims);
  const pending = claims.length - done.length;

  useEffect(() => title.current?.focus(), []);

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
        {claims.length && !reporting ? (
          <button type="button" className="cta-start" onClick={() => setReporting(true)}>
            Preparar informe
          </button>
        ) : null}
        <button type="button" className="dock-btn" onClick={onBack}>
          Volver a la sesión
        </button>
        <button type="button" className="dock-btn" onClick={onNew}>
          Nueva sesión
        </button>
      </div>
      <p className="small">
        No se guarda en ningún sitio: se borra al empezar otra sesión o cerrar la página.
        {reporting ? " Si vuelves a la sesión, el informe se empieza de nuevo." : ""}
      </p>

      {reporting ? <Report claims={claims} span={span} place={place} /> : null}

      {reporting && done.length ? <h2>Datos comprobados</h2> : null}
      <ul className="timeline">
        {done.map((c) => (
          <li key={c.id} className="timeline-item">
            <div className="timeline-top">
              <VerdictWord claim={c} size="sm" />
              <Who claim={c} withTime />
            </div>
            <p className="claim-quote">{c.claim}</p>
            <Rectified claim={c} all={claims} />
            <p className="verdict-summary">{factOf(c)}</p>
            <SourcesList sources={c.sources} />
            {c.searchSuggestions ? <SearchSuggestions html={c.searchSuggestions} /> : null}
            {c.question ? <Question text={c.question} /> : null}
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
