import type { ReactNode } from "react";
import { useLocale } from "../lib/i18n";
import { Banner } from "./Banner";
import { Logo } from "./Logo";
import { factOf, isQuiet, labelOf, whoSaid, type Place } from "./model";
import { SearchSuggestions } from "./Sources";
import { Status, Voices } from "./Status";
import type { FactCheck } from "./useFactCheck";
import type { Listening } from "./useListening";
import { Cite, Disagreement, Rectified, Verdict, VerdictWord } from "./Verdict";

interface Props {
  fc: FactCheck;
  listening: Listening;
  place: Place;
  onToggle: () => void;
  /** Sharing again is asked from the page, so the floating window sends people there. */
  shareAgain: { label: string; run: () => void };
  /** What the page says on top, for the floating window, where nobody is looking at the page. */
  alerts?: ReactNode;
}

/** A glance while looking at something else. The same view lives in the floating window and in the page. */
export function Compact({ fc, listening, place, onToggle, shareAgain, alerts }: Props) {
  const locale = useLocale();
  const en = locale === "en";
  // "Sin datos" only deserves the glance when somebody asked for it.
  const shown = fc.verdicts.filter((c) => c.surface || c.label !== "sin_datos" || c.second);
  // What interrupts nobody does not take the big place either: it goes with the previous ones.
  const latest = shown.find((c) => !isQuiet(c));
  const older = shown.filter((c) => c !== latest);
  const paused = listening.status === "paused";
  const busy = fc.server !== "open" || fc.asking;
  const who = latest && whoSaid(latest, locale);
  return (
    <div className="compact">
      <div className="compact-top">
        <Logo />
        <Status fc={fc} listening={listening} voices={place === "llamada"} />
        {place === "llamada" ? <Voices listening={listening} /> : null}
      </div>
      <div className="alerts">
        {alerts}
        {listening.shareLost ? (
          <Banner role="alert" action={shareAgain}>
            {en ? "The call is no longer shared." : "Ya no se comparte la llamada."}
          </Banner>
        ) : null}
      </div>

      <div className="compact-body">
        <section aria-label={en ? "Latest verdict" : "Último veredicto"} aria-live="polite" aria-atomic="true">
          {latest ? (
            <div key={latest.id} className={`compact-now ${labelOf(latest)}`}>
              {who ? <p className="who">{who}</p> : null}
              <Cite claim={latest} />
              <Rectified claim={latest} all={fc.all} />
              <Verdict claim={latest} />
              <p className="why">{factOf(latest, locale)}</p>
              <Disagreement claim={latest} />
            </div>
          ) : (
            <p className="hint">
              {paused
                ? en ? "Nothing is sent while paused." : "Nada se envía mientras está en pausa."
                : older.length
                  ? en ? "Nothing to flag so far." : "Nada que avisar por ahora."
                  : en ? "The latest checked fact will appear here." : "Aquí saldrá el último dato comprobado."}
            </p>
          )}
        </section>
        {latest?.searchSuggestions ? <SearchSuggestions html={latest.searchSuggestions} /> : null}
        {older.length ? (
          <ul className="before" aria-label={en ? "Earlier verdicts" : "Veredictos anteriores"}>
            {older.slice(0, 3).map((c) => (
              <li key={c.id} className={labelOf(c)}>
                <Cite claim={c} />
                <Rectified claim={c} all={fc.all} />
                <VerdictWord claim={c} />
                <Disagreement claim={c} />
              </li>
            ))}
          </ul>
        ) : null}
      </div>

      <p className="reply" role="status">
        {fc.answer}
      </p>
      <div className="compact-actions">
        <button type="button" className="main ask" onClick={() => busy || fc.ask()} aria-disabled={busy}>
          {fc.asking ? (en ? "Checking…" : "Buscando…") : en ? "Is that true?" : "¿Es verdad?"}
        </button>
        <button type="button" className="btn" onClick={onToggle}>
          {paused ? (en ? "Resume" : "Seguir") : en ? "Pause" : "Pausar"}
        </button>
      </div>
    </div>
  );
}
