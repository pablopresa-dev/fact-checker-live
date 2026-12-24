import { useEffect, useRef, useState } from "react";
import { useLocale } from "../../lib/i18n";
import { frasesTexto } from "./calculo";
import type { Guardado } from "./useGuardado";

interface Props {
  guardado: Guardado;
  /** Opens «En números». */
  onVer?: () => void;
}

/** The permission, for the end of a conversation. It takes no room when there is nothing to keep. */
export function GuardarResultados({ guardado, onVer }: Props) {
  const locale = useLocale();
  const en = locale === "en";
  const { estado, frases, siempre } = guardado;
  const [always, setAlways] = useState(false);
  const status = useRef<HTMLParagraphElement>(null);
  /** The button that was pressed goes away: the focus goes to what it did. */
  const pressed = useRef(false);

  useEffect(() => {
    if (!pressed.current || estado === "guardando") return;
    pressed.current = false;
    status.current?.focus();
  }, [estado, siempre]);

  const act = (action: () => void) => () => {
    pressed.current = true;
    action();
  };

  if (estado === "nada") return null;

  if (estado === "pregunta") {
    return (
      <section className="sheet keep" aria-labelledby="num-permiso">
        <h2 id="num-permiso">
          {en
            ? "Save this conversation's results on this device?"
            : "¿Guardar los resultados de esta conversación en este dispositivo?"}
        </h2>
        <p>
          {en
            ? "This saves the date, place, and each claim with its verdict—plus the title, topics, names, and guesses if any. Never the audio, transcript, or sources. To assign topics, the claims' text is sent to Google."
            : "Se guardan la fecha, el lugar y cada afirmación con su veredicto y, si los hay, el título, los temas, los nombres y tus pronósticos. Nunca el audio, la transcripción ni las fuentes. Para ponerles tema, el texto de las afirmaciones se envía a Google."}
        </p>
        <label className="pick">
          <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
          <span>{en ? "Always save" : "Guardar siempre"}</span>
        </label>
        <div className="row">
          <button type="button" className="btn" onClick={act(() => guardado.guardar(always))}>
            {en ? "Save" : "Guardar"}
          </button>
          <button type="button" className="btn" onClick={act(guardado.rechazar)}>
            {en ? "Not now" : "Ahora no"}
          </button>
        </div>
      </section>
    );
  }

  const text = en
    ? {
        guardando: "Saving…",
        guardada: `Saved on this device: ${frasesTexto(frases, "en")}.${siempre ? " Future conversations will be saved automatically." : ""}`,
        error: "Couldn't make the change on this device. This often happens in private windows or when storage is full.",
        rechazada: "This conversation won't be saved.",
      }[estado]
    : {
        guardando: "Guardando…",
        guardada: `Guardado en este dispositivo: ${frasesTexto(frases, "es")}.${siempre ? " Las próximas conversaciones se guardan solas." : ""}`,
        error: "No se ha podido hacer el cambio en este dispositivo. Suele pasar en ventanas privadas o sin espacio libre.",
        rechazada: "Esta conversación no se guarda.",
      }[estado];

  return (
    <section className="sheet keep kept" aria-label={en ? "Save results" : "Guardar los resultados"}>
      <p ref={status} tabIndex={-1} role="status">
        {text}
      </p>
      <div className="row">
        {estado === "guardada" && onVer ? (
          <button type="button" className="btn" onClick={onVer}>
            {en ? "View in numbers" : "Ver en números"}
          </button>
        ) : null}
        {estado === "guardada" ? (
          <button type="button" className="btn" onClick={act(guardado.quitar)}>
            {en ? "Delete this one" : "Borrar esta"}
          </button>
        ) : null}
        {estado === "guardada" && siempre ? (
          <button type="button" className="btn" onClick={act(guardado.noGuardarSiempre)}>
            {en ? "Don't always save" : "No guardar siempre"}
          </button>
        ) : null}
        {estado === "error" || estado === "rechazada" ? (
          <button type="button" className="btn" onClick={act(() => guardado.guardar(false))}>
            {estado === "error" ? (en ? "Retry" : "Reintentar") : en ? "Save" : "Guardar"}
          </button>
        ) : null}
      </div>
    </section>
  );
}
