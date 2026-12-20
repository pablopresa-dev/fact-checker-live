import { useEffect, useRef, type ReactNode } from "react";
import type { Place } from "./model";

const PLACES: Record<Place, { name: string; text: string }> = {
  persona: { name: "En persona", text: "Para una comida o una charla: un solo micrófono escucha a toda la mesa." },
  llamada: { name: "En una llamada", text: "Para una videollamada: escucha tu voz y la de los demás, sin meter un bot." },
};

interface Props {
  place: Place;
  onPlace: (place: Place) => void;
  callSupported: boolean;
  disabled: boolean;
  starting: boolean;
  failure?: string;
  /** Move the focus to the start button as soon as it can be pressed. */
  focusStart: boolean;
  onFocused: () => void;
  onStart: () => void;
  onCancel: () => void;
  /** Settings shared by both places. */
  children: ReactNode;
}

export function Home(props: Props) {
  const { place, onPlace, callSupported, starting } = props;
  const call = place === "llamada";
  const start = useRef<HTMLButtonElement>(null);
  const { focusStart, onFocused, disabled } = props;
  useEffect(() => {
    if (!focusStart || disabled || !start.current) return;
    start.current.focus();
    onFocused();
  }, [focusStart, onFocused, disabled, call]);
  return (
    <main className="home">
      <h1>¿Dónde es la conversación?</h1>
      <fieldset className="places" disabled={starting}>
        <legend className="sr-only">Dónde es la conversación</legend>
        {(Object.keys(PLACES) as Place[]).map((p) => (
          <label key={p} className={`place ${place === p ? "active" : ""}`}>
            <input type="radio" name="place" value={p} checked={place === p} onChange={() => onPlace(p)} />
            <span className="place-name">{PLACES[p].name}</span>
            <span className="place-text">{PLACES[p].text}</span>
            {p === "llamada" && !callSupported ? <span className="place-no">No disponible en este navegador</span> : null}
          </label>
        ))}
      </fieldset>

      {call && !callSupported ? (
        <div className="banner warn">
          <p>
            Este navegador no puede escuchar el audio de una llamada. Abre esta página en un ordenador con Chrome o Edge, o usa «En
            persona» con la llamada en altavoz.
          </p>
          <button type="button" onClick={() => onPlace("persona")}>
            Usar «En persona»
          </button>
        </div>
      ) : (
        <>
          {call ? (
            <>
              <CallSteps />
              <p className="hint">
                Hay un complemento opcional para Chrome y Edge que te avisa al entrar en una reunión. Sin él se empieza a mano, igual que
                siempre.
              </p>
            </>
          ) : null}
          {props.children}
          {props.failure ? (
            <p className="banner error" role="alert">
              {props.failure}
            </p>
          ) : null}
          {starting ? (
            <button type="button" className="dock-btn" onClick={props.onCancel}>
              Cancelar
            </button>
          ) : (
            <button
              ref={start}
              type="button"
              className="cta-start"
              onClick={props.onStart}
              disabled={disabled}
              aria-describedby={call ? "remind" : undefined}
            >
              {call ? "Elegir qué compartir" : "Empezar a escuchar"}
            </button>
          )}
        </>
      )}
    </main>
  );
}

function CallSteps() {
  return (
    <section className="steps" aria-labelledby="steps-title">
      <h2 id="steps-title">Antes de empezar</h2>
      <ol>
        <li>
          <strong>Ponte auriculares.</strong> Así tu micrófono no repite lo que dicen los demás.
        </li>
        <li>
          <strong>Elige la pestaña de la llamada.</strong> Si usas una aplicación, comparte la pantalla entera.
        </li>
        <li>
          <strong>Activa el audio al compartir.</strong> Está en la misma ventana en la que eliges.
        </li>
      </ol>
      <p className="remind" id="remind">
        <strong>Avisa a los participantes</strong> de que vas a transcribir la conversación y de que el audio se envía a Google.
      </p>
    </section>
  );
}
