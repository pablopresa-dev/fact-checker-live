import { useEffect, useRef, useState } from "react";
import type { Claim } from "@fcl/shared";
import { NOT_KEPT, Ordered, spanText } from "./History";
import { Logo } from "./Logo";
import { plural, type Place } from "./model";
import { Report } from "./Report";
import type { Span } from "./report-text";
import { COUNT_WORDS, countsOf, summaryOrder } from "./summary-text";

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

  useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, []);

  return (
    <main className="page summary">
      <header className="top">
        <h1>
          <Logo />
        </h1>
      </header>
      <div className="head">
        <div>
          <h2 ref={title} tabIndex={-1}>
            Resumen de la conversación
          </h2>
          {done.length ? (
            <ul className="counts" aria-label="Veredictos">
              {countsOf(claims)
                .filter(({ count }) => count)
                .map(({ label, count }) => (
                  <li key={label} className={label}>
                    {plural(count, COUNT_WORDS[label][0], COUNT_WORDS[label][1])}
                  </li>
                ))}
            </ul>
          ) : (
            <p>No hay ningún dato comprobado en esta conversación.</p>
          )}
          <p>
            {spanText(claims.length, span)} {pending ? `${plural(pending, "sigue", "siguen")} sin comprobar. ` : ""}
            {NOT_KEPT}
            {reporting ? " Si vuelves a la conversación, el informe se empieza de nuevo." : ""}
          </p>
        </div>
      </div>

      <div className="actions">
        {claims.length && !reporting ? (
          <button type="button" className="main" onClick={() => setReporting(true)}>
            Preparar informe
          </button>
        ) : null}
        <button type="button" className="btn" onClick={onBack}>
          Volver a la conversación
        </button>
        <button type="button" className="btn" onClick={onNew}>
          Empezar otra
        </button>
      </div>

      {reporting ? <Report claims={claims} span={span} place={place} /> : null}

      {reporting && done.length ? <h2>Datos comprobados</h2> : null}
      <Ordered claims={done} all={claims} />
    </main>
  );
}
