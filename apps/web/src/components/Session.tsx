import { useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { LABEL_TEXT } from "@fcl/shared";
import { BriefButton } from "./Brief";
import { Compact } from "./Compact";
import { History } from "./History";
import { MODES, SPEAKER_NAME, factOf, isUseful, labelOf, plural, type Place } from "./model";
import { LanguagePicker, ModePicker, type SettingsProps } from "./Settings";
import { Checking, Status } from "./Status";
import type { FactCheck } from "./useFactCheck";
import { floatingSupported, useFloatingWindow } from "./useFloatingWindow";
import type { Listening } from "./useListening";
import { Card } from "./Verdict";

interface Props {
  fc: FactCheck;
  listening: Listening;
  place: Place;
  settings: SettingsProps;
  /** Notices and connection problems, common to every screen. */
  alerts: ReactNode;
  debug: ReactNode;
  onEnd: () => void;
}

export function Session({ fc, listening, place, settings, alerts, debug, onEnd }: Props) {
  const [showHistory, setShowHistory] = useState(false);
  const [compact, setCompact] = useState(false);
  const floating = useFloatingWindow();

  const call = place === "llamada";
  const paused = listening.status === "paused";
  const useful = fc.all.filter(isUseful);
  const newest = fc.cards.find((c) => c.status === "done");

  const toggle = () => (paused ? void listening.listen(place) : listening.pause());
  const reshare = () => void listening.reshare();
  const openFloating = async () => {
    if (!(await floating.open())) setCompact(true);
  };

  return (
    <div className="app in-session">
      <div className="bg-glow" aria-hidden="true" />
      <header className="top">
        {compact ? <span className="wordmark">¿Es verdad?</span> : <Status fc={fc} listening={listening} place={place} />}
        <button type="button" className="dock-btn end-btn" onClick={onEnd}>
          Terminar
        </button>
        <div className="top-controls">
          <ModePicker {...settings} />
          <LanguagePicker {...settings} />
          {settings.language === "Auto" && listening.heardLanguage ? <span className="lang">{listening.heardLanguage}</span> : null}
          <BriefButton small brief={fc.brief} place={place} connected={fc.server === "open"} onSave={fc.setBrief} />
          {call ? (
            <button
              type="button"
              className="dock-btn float-btn"
              onClick={() => (floating.win ? floating.close() : compact ? setCompact(false) : void openFloating())}
            >
              {floating.win ? "Cerrar ventana flotante" : compact ? "Vista completa" : floatingSupported ? "Ventana flotante" : "Vista compacta"}
            </button>
          ) : null}
        </div>
      </header>

      {alerts}
      {listening.shareLost && !compact ? (
        <div className="banner warn" role="alert">
          <p>
            <strong>Ya no se comparte la llamada.</strong> {paused ? "" : "Sigo oyéndote a ti. "}Lo ya comprobado no se pierde.
          </p>
          <button type="button" onClick={reshare}>
            Volver a compartir
          </button>
        </div>
      ) : null}
      {listening.failure ? (
        <p className="banner error" role="alert">
          {listening.failure}
        </p>
      ) : null}

      {compact ? (
        <main className="stage">
          <Compact fc={fc} listening={listening} place={place} onToggle={toggle} shareAgain={{ label: "Volver a compartir", run: reshare }} />
        </main>
      ) : (
        <main className="stage">
          {floating.win ? null : (
            <p className="sr-only" role="status">
              {newest ? `${LABEL_TEXT[labelOf(newest)]}: ${newest.claim} ${factOf(newest) ?? ""}${newest.second ? ` Una segunda comprobación no coincide: ${LABEL_TEXT[newest.second.label]}.` : ""}` : ""}
            </p>
          )}
          {fc.answer ? (
            <p className="focus-msg" role="status">
              {fc.answer}
            </p>
          ) : null}
          <LiveText interim={listening.interim} />
          {fc.cards.length > 0 ? (
            <section className="cards" aria-label="Veredictos">
              {fc.cards.map((c) => (
                <Card
                  key={c.id}
                  claim={c}
                  all={fc.all}
                  canCheck={fc.canCheck(c)}
                  onCheck={() => fc.check(c.id)}
                  canDeepen={fc.canDeepen(c)}
                  onDeepen={() => fc.deepen(c.id)}
                  onDismiss={() => fc.dismiss(c.id)}
                />
              ))}
            </section>
          ) : (
            <section className="empty">
              <div className={`radar-ring ${listening.status === "live" ? "live" : ""}`} aria-hidden="true">
                <div className="radar-core">{paused ? "■" : "●"}</div>
              </div>
              <h1>{paused ? "En pausa" : listening.status === "live" ? "Escuchando" : "Conectando…"}</h1>
              <p className="hint">
                {!paused
                  ? MODES[settings.mode].hint
                  : call && listening.sharing()
                    ? "Sigues compartiendo la llamada con esta página, pero no se envía nada."
                    : "El micrófono está cerrado y no se envía nada."}
              </p>
              {fc.verdicts.length ? (
                <p className="hint">Ya hay {plural(fc.verdicts.length, "dato comprobado", "datos comprobados")} en el Historial.</p>
              ) : null}
              {call && !floating.win && !paused ? (
                <button type="button" className="cta-start" onClick={() => void openFloating()}>
                  {floatingSupported ? "Abrir ventana flotante" : "Abrir vista compacta"}
                </button>
              ) : null}
            </section>
          )}
          {debug}
        </main>
      )}

      {showHistory ? (
        <History
          claims={useful}
          place={place}
          canCheck={fc.canCheck}
          onCheck={fc.check}
          canDeepen={fc.canDeepen}
          onDeepen={fc.deepen}
          onClose={() => setShowHistory(false)}
        />
      ) : null}

      {compact ? null : <Checking count={fc.checking} />}
      {compact ? null : (
        <footer className="dock">
          <button type="button" className="dock-btn" aria-haspopup="dialog" onClick={() => setShowHistory(true)}>
            Historial <span className="count">{useful.length}</span>
          </button>
          <button type="button" className="ask-btn" onClick={fc.ask} disabled={fc.server !== "open" || fc.asking}>
            {fc.asking ? "Buscando…" : "¿Es verdad?"}
          </button>
          <button type="button" className={`dock-btn ${paused ? "start" : "stop"}`} onClick={toggle}>
            {paused ? "▶ Escuchar" : "■ Pausar"}
          </button>
        </footer>
      )}

      {floating.win
        ? createPortal(
            <Compact
              fc={fc}
              listening={listening}
              place={place}
              onToggle={paused && !listening.sharing() ? () => window.focus() : toggle}
              shareAgain={{ label: "Ir a la página para compartir", run: () => window.focus() }}
            />,
            floating.win.document.body,
          )
        : null}
    </div>
  );
}

/** What is being said right now: the proof that it is listening. */
function LiveText({ interim }: { interim: Listening["interim"] }) {
  if (!interim.mesa && !interim.yo && !interim.llamada) return null;
  return (
    <div className="live-strip">
      {interim.mesa ? <p>«{interim.mesa}»</p> : null}
      {(["yo", "llamada"] as const).map((s) =>
        interim[s] ? (
          <p key={s}>
            <b>{SPEAKER_NAME[s]}:</b> «{interim[s]}»
          </p>
        ) : null,
      )}
    </div>
  );
}
