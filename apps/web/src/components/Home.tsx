import { useEffect, useRef, useState, type ReactNode } from "react";
import type { PublicConfig, UiLocale } from "@fcl/shared";
import { ComprobarTexto } from "../features/texto/ComprobarTexto";
import { useLocale } from "../lib/i18n";
import { Banner } from "./Banner";
import { Cover } from "./Cover";
import { Dialog } from "./Dialog";
import type { Place } from "./model";
import { ListenNotice } from "./Notice";
import { SettingsMenu } from "./Settings";

const PLACES: Record<UiLocale, Record<Place, { name: string; text: string }>> = {
  es: {
    persona: { name: "En persona", text: "Un solo micrófono escucha a toda la mesa." },
    llamada: { name: "En una llamada", text: "Oye tu voz y la de los demás sin añadir un bot." },
  },
  en: {
    persona: { name: "In person", text: "A single microphone listens to the whole table." },
    llamada: { name: "On a call", text: "Hears your voice and everyone else's without adding a bot." },
  },
};
const UNSUPPORTED: Record<UiLocale, string> = {
  es: "Aquí no se oyen llamadas. Usa Chrome o Edge en un ordenador, o ponla en altavoz.",
  en: "Calls aren't supported here. Use Chrome or Edge on a computer, or put it on speaker.",
};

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
  /** Quick EN/ES toggle in the cover top bar. */
  onToggleLocale?: () => void;
  /** Settings shared by both places. */
  children: ReactNode;
}

export function Home(props: Props) {
  const locale = useLocale();
  const en = locale === "en";
  const places = PLACES[locale];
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

  const menu = (
    <>
      {props.onToggleLocale ? (
        <button
          type="button"
          className="quiet"
          aria-label={en ? "Cambiar a español" : "Switch to English"}
          onClick={props.onToggleLocale}
        >
          {en ? "ES" : "EN"}
        </button>
      ) : null}
      <SettingsMenu>{props.children}</SettingsMenu>
    </>
  );

  return (
    <Cover place={place} frozen={props.act} menu={menu}>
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
          <strong>
            {starting
              ? en ? "Connecting…" : "Conectando…"
              : en ? "Listens to the argument and brings the facts." : "Escucha la discusión y pone los datos."}
          </strong>{" "}
          <span>
            {starting
              ? en ? "If the browser asks for permission, allow it." : "Si el navegador te pide permiso, acéptalo."
              : unsupported
                ? UNSUPPORTED[locale]
                : places[place].text}
          </span>
        </p>
        <fieldset className="places" disabled={starting}>
          <legend className="sr-only">{en ? "Where the conversation takes place" : "Dónde es la conversación"}</legend>
          {(Object.keys(places) as Place[]).map((p) => (
            <label key={p}>
              <input type="radio" name="place" value={p} checked={place === p} onChange={() => onPlace(p)} />
              {places[p].name}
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
          {starting
            ? en ? "Cancel" : "Cancelar"
            : unsupported
              ? en ? "Use “In person”" : "Usar «En persona»"
              : en ? "Start listening" : "Empezar a escuchar"}
        </button>
        <ListenNotice id="listen-notice" verifier={props.verifier} />
        <div className="foot-links">
          <ComprobarTexto />
          <button type="button" className="quiet" id="to-numbers" onClick={props.onNumbers}>
            {en ? "In numbers" : "En números"}
          </button>
        </div>
      </footer>
      {steps ? (
        <Dialog title={en ? "Before you start" : "Antes de empezar"} className="wide" onClose={() => setSteps(false)}>
          {(close) => (
            <>
              <ol className="steps">
                <li>
                  <strong>{en ? "Put on headphones" : "Ponte auriculares"}</strong>{" "}
                  {en
                    ? "So your microphone doesn't pick up what everyone else says."
                    : "Así tu micrófono no repite lo que dicen los demás."}
                </li>
                <li>
                  <strong>{en ? "Choose the call tab" : "Elige la pestaña de la llamada"}</strong>{" "}
                  {en
                    ? "If you're using a desktop app, share your entire screen."
                    : "Si usas una aplicación, comparte la pantalla entera."}
                </li>
                <li>
                  <strong>{en ? "Turn on audio when sharing" : "Activa el audio al compartir"}</strong>{" "}
                  {en
                    ? "It's in the same window where you choose what to share."
                    : "Está en la misma ventana en la que eliges."}
                </li>
                <li id="remind">
                  <strong>{en ? "Ask the participants for permission" : "Pide permiso a los participantes"}</strong>{" "}
                  {en
                    ? "You're going to transcribe the conversation and the audio is sent to Google."
                    : "Vas a transcribir la conversación y el audio se envía a Google."}
                </li>
              </ol>
              <p className="hint">
                {en
                  ? "There's an optional Chrome and Edge extension that reminds you when you join a meeting."
                  : "Hay un complemento opcional para Chrome y Edge que te avisa al entrar en una reunión."}
              </p>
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
                {en ? "Choose what to share" : "Elegir qué compartir"}
              </button>
            </>
          )}
        </Dialog>
      ) : null}
    </Cover>
  );
}
