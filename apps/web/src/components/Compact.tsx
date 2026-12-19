import { factOf, type Place } from "./model";
import { Checking, Status } from "./Status";
import type { FactCheck } from "./useFactCheck";
import type { Listening } from "./useListening";
import { SearchSuggestions } from "./Sources";
import { Disagreement, Rectified, VerdictWord, Who } from "./Verdict";

interface Props {
  fc: FactCheck;
  listening: Listening;
  place: Place;
  onToggle: () => void;
  /** Sharing again is asked from the page, so the floating window sends people there. */
  shareAgain: { label: string; run: () => void };
}

/** A glance while looking at something else. The same view lives in the floating window and in the page. */
export function Compact({ fc, listening, place, onToggle, shareAgain }: Props) {
  // "Sin datos" only deserves the glance when somebody asked for it.
  const [latest, ...older] = fc.verdicts.filter((c) => c.surface || c.label !== "sin_datos" || c.second);
  const paused = listening.status === "paused";
  return (
    <div className="compact">
      <Status fc={fc} listening={listening} place={place} />
      {listening.shareLost ? (
        <div className="banner warn" role="alert">
          <p>Ya no se comparte la llamada.</p>
          <button type="button" onClick={shareAgain.run}>
            {shareAgain.label}
          </button>
        </div>
      ) : null}

      <div className="compact-body">
        <section aria-label="Último veredicto" aria-live="polite" aria-atomic="true">
          {latest ? (
            <div className={`compact-latest ${latest.label}`}>
              <div className="compact-head">
                <VerdictWord claim={latest} size="lg" />
                <Who claim={latest} />
              </div>
              <p className="claim-quote">{latest.claim}</p>
              <Rectified claim={latest} all={fc.all} />
              <p className="verdict-summary">{factOf(latest)}</p>
              <Disagreement claim={latest} />
            </div>
          ) : (
            <p className="hint">{paused ? "Nada se envía mientras está en pausa." : "Aquí saldrá el último dato comprobado."}</p>
          )}
        </section>
        {latest?.searchSuggestions ? <SearchSuggestions html={latest.searchSuggestions} /> : null}
        {older.length ? (
          <ul className="compact-older" aria-label="Veredictos anteriores">
            {older.slice(0, 3).map((c) => (
              <li key={c.id}>
                <div className="compact-head">
                  <VerdictWord claim={c} size="sm" />
                  <Who claim={c} />
                </div>
                <p>{c.claim}</p>
                <Rectified claim={c} all={fc.all} />
                <Disagreement claim={c} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      {fc.answer ? (
        <p className="focus-msg" role="status">
          {fc.answer}
        </p>
      ) : (
        <Checking count={fc.checking} />
      )}
      <div className="compact-actions">
        <button type="button" className="ask-btn" onClick={fc.ask} disabled={fc.server !== "open" || fc.asking}>
          {fc.asking ? "Buscando…" : "¿Es verdad?"}
        </button>
        <button type="button" className={`dock-btn ${paused ? "start" : "stop"}`} onClick={onToggle}>
          {paused ? "▶ Escuchar" : "■ Pausar"}
        </button>
      </div>
    </div>
  );
}
