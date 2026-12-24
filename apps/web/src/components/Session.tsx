import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { Claim } from "@fcl/shared";
import type { Personas } from "../features/numeros/QuienLoDijo";
import type { Guardado } from "../features/numeros/useGuardado";
import type { Pronostico } from "../features/pronostico/usePronosticos";
import { labelText, useLocale } from "../lib/i18n";
import { Banner } from "./Banner";
import { BriefButton } from "./Brief";
import { Compact } from "./Compact";
import { History, type HistoryView } from "./History";
import { Logo } from "./Logo";
import { closed, factOf, isUseful, labelOf, modesFor, plural, type Place } from "./model";
import { Settings, SettingsMenu, type SettingsProps } from "./Settings";
import { Hearing, Level, Voices } from "./Status";
import { useBackStep } from "./useBackStep";
import type { FactCheck } from "./useFactCheck";
import { floatingSupported, useFloatingWindow } from "./useFloatingWindow";
import type { Listening } from "./useListening";
import { Lead, Short } from "./Verdict";

interface Props {
  fc: FactCheck;
  listening: Listening;
  place: Place;
  settings: SettingsProps;
  personas: Personas;
  guardado: Guardado;
  pronostico: Pronostico;
  /** Notices and connection problems, common to every screen. */
  alerts: ReactNode;
  debug: ReactNode;
  onEnd: () => void;
}

/**
 * The card whose verdict arrived last. One asked for with the button counts as arriving again, even if it was already
 * on the screen.
 */
function useNewest(fc: FactCheck): Claim | undefined {
  const arrivals = useRef(new Map<string, { turn: number; asked: boolean }>());
  const turns = useRef(0);
  const known = arrivals.current;
  const done = fc.verdicts.filter((c) => fc.cards.includes(c));
  for (const c of [...done].reverse()) {
    const asked = c.trigger === "button";
    const before = known.get(c.id);
    if (!before || (asked && !before.asked)) known.set(c.id, { turn: ++turns.current, asked });
  }
  for (const id of known.keys()) if (!done.some((c) => c.id === id)) known.delete(id);
  return done.sort((a, b) => known.get(b.id)!.turn - known.get(a.id)!.turn)[0];
}

export function Session({ fc, listening, place, settings, personas, guardado, pronostico, alerts, debug, onEnd }: Props) {
  const locale = useLocale();
  const en = locale === "en";
  const modes = modesFor(locale);
  const [history, setHistory] = useState(false);
  const [view, setView] = useState<HistoryView>("columnas");
  const [compact, setCompact] = useState(false);
  const floating = useFloatingWindow(locale);

  const call = place === "llamada";
  const paused = listening.status === "paused";
  const lost = fc.server === "lost";
  const useful = fc.all.filter(isUseful);

  // What somebody has just asked goes first; then the last verdict, unless another card was picked after it arrived.
  const newest = useNewest(fc);
  const asked = fc.cards.find((c) => c.status === "checking" && c.trigger === "button");
  const auto = asked ?? newest ?? fc.cards.find((c) => c.status === "checking") ?? fc.cards[0];
  const autoKey = `${auto?.id}:${auto?.status}`;
  const [pick, setPick] = useState<{ id: string; over: string }>();
  // What is true arrives straight in «Antes»: it is only big when somebody picks it.
  const shownNow = fc.all.filter((c) => fc.cards.includes(c) || fc.quiet.includes(c));
  const lead = (pick?.over === autoKey ? shownNow.find((c) => c.id === pick.id) : undefined) ?? auto;
  const others = shownNow.filter((c) => c !== lead);

  const big = useRef<HTMLElement>(null);
  /** Where the focus has to go when the big card changes: to it, or after the one that left it. */
  const moved = useRef(false);
  const shown = useRef<string>(undefined);
  const held = !!big.current?.contains(document.activeElement);
  useLayoutEffect(() => {
    const before = shown.current;
    shown.current = lead?.id;
    if (before === lead?.id) {
      // The same card with something new: what had the focus may be gone, but not the card.
      if (held && document.activeElement === document.body) big.current?.focus({ preventScroll: true });
      return;
    }
    if (moved.current) {
      moved.current = false;
      big.current?.focus({ preventScroll: true });
      if (big.current && big.current.getBoundingClientRect().top < 0) big.current.scrollIntoView();
    } else if (held && document.activeElement === document.body) {
      // A verdict arrived while somebody was on the card: the focus stays with their card, now in the list.
      (document.getElementById(`short-${before}`) ?? big.current)?.focus({ preventScroll: true });
    }
  }, [lead?.id, lead?.status, held]);
  useBackStep(true, onEnd);

  const toggle = () => (paused ? void listening.listen(place) : listening.pause());
  const reshare = () => void listening.reshare();
  const openFloating = async () => {
    if (!(await floating.open())) setCompact(true);
  };

  /** Where the page was, and on what, before the history took its place. */
  const back = useRef<{ y: number; focus: Element | null }>(undefined);
  const openHistory = (as: HistoryView) => {
    back.current = { y: window.scrollY, focus: document.activeElement };
    setView(as);
    setHistory(true);
  };
  useLayoutEffect(() => {
    if (history || !back.current) return;
    window.scrollTo(0, back.current.y);
    if (back.current.focus instanceof HTMLElement) back.current.focus.focus({ preventScroll: true });
    back.current = undefined;
  }, [history]);

  const problems = (
    <>
      {alerts}
      {listening.failure ? (
        <Banner level="error" role="alert">
          {listening.failure}
        </Banner>
      ) : null}
    </>
  );
  const busy = lost || fc.server !== "open" || fc.asking;
  const ask = () => {
    if (busy) return;
    setPick(undefined);
    window.scrollTo({ top: 0, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    fc.ask();
  };

  return (
    <>
      {floating.win ? null : (
        <p className="sr-only" role="status">
          {newest
            ? `${labelText(labelOf(newest), locale)}: ${closed(newest.claim)} ${factOf(newest, locale) ?? ""}${
                newest.second
                  ? en
                    ? ` A second check disagrees: ${labelText(newest.second.label, locale)}.`
                    : ` Una segunda comprobación no coincide: ${labelText(newest.second.label, locale)}.`
                  : ""
              }`
            : ""}
        </p>
      )}

      {history ? (
        <History fc={fc} listening={listening} claims={useful} place={place} personas={personas} guardado={guardado} view={view} onView={setView} onClose={() => setHistory(false)} />
      ) : null}

      <div className="page session" hidden={history}>
        <header className="top">
          <h1>
            <Logo />
          </h1>
          <div className="top-right">
            <SettingsMenu>
              <Settings {...settings} heard={listening.heardLanguage} />
              <BriefButton brief={fc.brief} place={place} connected={fc.server === "open"} onSave={fc.setBrief} />
            </SettingsMenu>
            <button type="button" className="quiet" onClick={onEnd}>
              {en ? "End" : "Terminar"}
            </button>
          </div>
        </header>

        <div className="alerts">
          {problems}
          {listening.shareLost && !compact ? (
            <Banner role="alert" action={{ label: en ? "Share again" : "Volver a compartir", run: reshare }}>
              {en ? (
                <>
                  <strong>The call is no longer shared.</strong> {paused ? "" : "I can still hear you. "}Nothing already checked is lost.
                </>
              ) : (
                <>
                  <strong>Ya no se comparte la llamada.</strong> {paused ? "" : "Sigo oyéndote a ti. "}Lo ya comprobado no se pierde.
                </>
              )}
            </Banner>
          ) : null}
        </div>

        <div className="hear">
          {compact ? <span className="hear-text" /> : <Hearing fc={fc} listening={listening} place={place} />}
          {call && !compact ? <Voices listening={listening} /> : null}
          {call ? (
            <button
              type="button"
              className="btn"
              onClick={() => (floating.win ? floating.close() : compact ? setCompact(false) : void openFloating())}
            >
              {floating.win
                ? en ? "Close floating window" : "Cerrar ventana flotante"
                : compact
                  ? en ? "Full view" : "Vista completa"
                  : floatingSupported
                    ? en ? "Floating window" : "Ventana flotante"
                    : en ? "Compact view" : "Vista compacta"}
            </button>
          ) : null}
        </div>

        {compact ? (
          <main>
            <Compact fc={fc} listening={listening} place={place} onToggle={toggle} shareAgain={{ label: en ? "Share again" : "Volver a compartir", run: reshare }} />
          </main>
        ) : (
          <main>
            <div className={lead || others.length ? "cols" : undefined}>
              {lead ? (
                <section className="lead" ref={big} tabIndex={-1} aria-label={en ? "The fact" : "El dato"}>
                  <Lead
                    key={`${lead.id}:${lead.status}`}
                    claim={lead}
                    all={fc.all}
                    pronostico={pronostico}
                    canCheck={fc.canCheck(lead)}
                    onCheck={() => {
                      big.current?.focus({ preventScroll: true });
                      fc.check(lead.id);
                    }}
                    canDeepen={fc.canDeepen(lead)}
                    onDeepen={() => fc.deepen(lead.id)}
                    onDismiss={() => {
                      moved.current = true;
                      fc.dismiss(lead.id);
                    }}
                  />
                </section>
              ) : (
                <section className="sheet empty" ref={big} tabIndex={-1}>
                  <h2>
                    {listening.status === "live" && !lost ? (
                      <span className="levels" aria-hidden="true">
                        <Level levels={listening.levels} channel={call ? "llamada" : undefined} />
                        <Level levels={listening.levels} channel={call ? "yo" : undefined} />
                      </span>
                    ) : null}
                    {lost
                      ? en ? "No connection" : "Sin conexión"
                      : paused
                        ? en ? "Paused" : "En pausa"
                        : listening.status === "live"
                          ? en ? "Listening" : "Escuchando"
                          : en ? "Connecting…" : "Conectando…"}
                  </h2>
                  <p>
                    {lost
                      ? en
                        ? "As soon as it's back, pending sentences will be checked."
                        : "En cuanto vuelva, compruebo las frases que hayan quedado pendientes."
                      : !paused
                        ? modes[settings.mode].hint
                        : call && listening.sharing()
                          ? en
                            ? "You're still sharing the call with this page, but nothing is being sent."
                            : "Sigues compartiendo la llamada con esta página, pero no se envía nada."
                          : en
                            ? "The microphone is off and nothing is being sent."
                            : "El micrófono está cerrado y no se envía nada."}
                  </p>
                  {fc.verdicts.length && !others.length ? (
                    <p>
                      {en
                        ? `${plural(fc.verdicts.length, "checked claim", "checked claims")} already in History.`
                        : `Ya hay ${plural(fc.verdicts.length, "dato comprobado", "datos comprobados")} en el Historial.`}
                    </p>
                  ) : null}
                </section>
              )}
              {lead || others.length ? (
                <section>
                  <div className="side">
                    <h2>{en ? "Earlier" : "Antes"}</h2>
                    <button type="button" onClick={() => openHistory("columnas")}>
                      {en ? "View by verdict" : "Ver por conclusión"}
                    </button>
                  </div>
                  {others.length ? (
                    <ol className="before">
                      {others.map((c) => (
                        <Short
                          key={c.id}
                          claim={c}
                          onPick={() => {
                            moved.current = true;
                            setPick({ id: c.id, over: autoKey });
                          }}
                        />
                      ))}
                    </ol>
                  ) : (
                    <p className="who">{en ? "Earlier facts will appear here." : "Aquí van quedando los datos anteriores."}</p>
                  )}
                </section>
              ) : null}
            </div>
            {debug}
          </main>
        )}

        {compact ? null : (
          <footer className="dock">
            <p className="reply" role="status">
              {fc.answer}
            </p>
            <div>
              <button type="button" onClick={() => openHistory(view)}>
                {en ? "History" : "Historial"}
              </button>
              <button type="button" className="ask" onClick={ask} aria-disabled={busy}>
                {fc.asking ? (en ? "Checking…" : "Buscando…") : en ? "Is that true?" : "¿Es verdad?"}
              </button>
              <button type="button" onClick={toggle}>
                {paused ? (en ? "Resume" : "Seguir") : en ? "Pause" : "Pausar"}
              </button>
            </div>
          </footer>
        )}
      </div>

      {floating.win
        ? createPortal(
            <Compact
              fc={fc}
              listening={listening}
              place={place}
              alerts={problems}
              onToggle={paused && !listening.sharing() ? () => window.focus() : toggle}
              shareAgain={{ label: en ? "Go to the page to share" : "Ir a la página para compartir", run: () => window.focus() }}
            />,
            floating.win.document.body,
          )
        : null}
    </>
  );
}
