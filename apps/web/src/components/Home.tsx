import { useEffect, useRef, useState, type ReactNode } from "react";
import { Banner } from "./Banner";
import { Cover } from "./Cover";
import type { PublicConfig } from "@fcl/shared";
import { ComprobarTexto } from "../features/texto/ComprobarTexto";
import { Dialog } from "./Dialog";
import type { Place } from "./model";
import { ListenNotice } from "./Notice";
import { SettingsMenu } from "./Settings";

const PLACES: Record<Place, { name: string; text: string }> = {
  persona: { name: "En persona", text: "Un solo micrófono escucha a toda la mesa." },
  llamada: { name: "En una llamada", text: "Oye tu voz y la de los demás sin añadir un bot." },
};
const UNSUPPORTED = "Aquí no se oyen llamadas. Usa Chrome o Edge en un ordenador, o ponla en altavoz.";

interface Props {
  place: Place;
  onPlace: (place: Place) => void;
  callSupported: boolean;
  disabled: boolean;
  starting: boolean;
  failure?: string;
  /** Notices and connection problems, common to every screen. */
  alerts?: ReactNode;
  /** Only for the preview: the act of the cover to show already finished. */
  act?: number;
  /** Take the person to the start button as soon as it can be pressed. */
  focusStart: boolean;
  onFocused: () => void;
  onStart: () => void;
  onCancel: () => void;
  verifier?: PublicConfig["verifier"];
  /** Opens «En números». */
  onNumbers: () => void;
  /** Settings shared by both places. */
  children: ReactNode;
}

export function Home(props: Props) {
  const { place, onPlace, callSupported, starting, focusStart, onFocused, disabled } = props;
  const call = place === "llamada";
  const unsupported = call && !callSupported;
  const [steps, setSteps] = useState(false);
  const start = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!focusStart || disabled) return;
    if (call && callSupported) setSteps(true);
    else start.current?.focus();
    onFocused();
  }, [focusStart, onFocused, disabled, call, callSupported]);

  const press = () => {
    if (unsupported) onPlace("persona");
    else if (call) setSteps(true);
    else props.onStart();
  };

  return (
    <Cover place={place} frozen={props.act} menu={<SettingsMenu>{props.children}</SettingsMenu>}>
      <div className="alerts cover-alerts">
        {props.alerts}
        {props.failure ? (
          <Banner level="error" role="alert">
            {props.failure}
          </Banner>
        ) : null}
      </div>
      <footer className="foot">
        <p role="status" className={starting ? "going" : unsupported ? "explained" : undefined}>
          <strong>{starting ? "Conectando…" : "Escucha la discusión y pone los datos."}</strong>{" "}
          <span>{starting ? "Si el navegador te pide permiso, acéptalo." : unsupported ? UNSUPPORTED : PLACES[place].text}</span>
        </p>
        <fieldset className="places" disabled={starting}>
          <legend className="sr-only">Dónde es la conversación</legend>
          {(Object.keys(PLACES) as Place[]).map((p) => (
            <label key={p}>
              <input type="radio" name="place" value={p} checked={place === p} onChange={() => onPlace(p)} />
              {PLACES[p].name}
            </label>
          ))}
        </fieldset>
        <button
          ref={start}
          type="button"
          className="main"
          disabled={disabled && !starting && !unsupported}
          aria-describedby="listen-notice"
          // The second press of a double click must not cancel what the first one started.
          onClick={(e) => (starting ? e.detail < 2 && props.onCancel() : press())}
        >
          {starting ? "Cancelar" : unsupported ? "Usar «En persona»" : "Empezar a escuchar"}
        </button>
        <ListenNotice id="listen-notice" verifier={props.verifier} />
        <div className="foot-links">
          <ComprobarTexto />
          <button type="button" className="quiet" id="to-numbers" onClick={props.onNumbers}>
            En números
          </button>
        </div>
      </footer>
      {steps ? (
        <Dialog title="Antes de empezar" className="wide" onClose={() => setSteps(false)}>
          {(close) => (
            <>
              <ol className="steps">
                <li>
                  <strong>Ponte auriculares</strong> Así tu micrófono no repite lo que dicen los demás.
                </li>
                <li>
                  <strong>Elige la pestaña de la llamada</strong> Si usas una aplicación, comparte la pantalla entera.
                </li>
                <li>
                  <strong>Activa el audio al compartir</strong> Está en la misma ventana en la que eliges.
                </li>
                <li id="remind">
                  <strong>Pide permiso a los participantes</strong> Vas a transcribir la conversación y el audio se envía a Google.
                </li>
              </ol>
              <p className="hint">Hay un complemento opcional para Chrome y Edge que te avisa al entrar en una reunión.</p>
              <button
                type="button"
                className="main"
                data-first
                aria-describedby="remind"
                disabled={disabled}
                onClick={() => {
                  // First of all: the browser only lets a page ask what to share right after a click.
                  props.onStart();
                  close();
                }}
              >
                Elegir qué compartir
              </button>
            </>
          )}
        </Dialog>
      ) : null}
    </Cover>
  );
}
