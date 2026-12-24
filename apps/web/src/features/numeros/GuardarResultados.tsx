import { useEffect, useRef, useState } from "react";
import { frasesTexto } from "./calculo";
import type { Guardado } from "./useGuardado";
import "./numeros.css";

interface Props {
  guardado: Guardado;
  /** Opens «En números». */
  onVer?: () => void;
}

/** The permission, for the end of a conversation. It takes no room when there is nothing to keep. */
export function GuardarResultados({ guardado, onVer }: Props) {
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
      <section className="num-caja" aria-labelledby="num-permiso">
        <h2 id="num-permiso">¿Guardar los resultados de esta conversación en este dispositivo?</h2>
        <p>
          Se guardan la fecha, el lugar y cada afirmación con su veredicto y, si los hay, el título, los temas, los nombres y tus
          pronósticos. Nunca el audio, la transcripción ni las fuentes.
        </p>
        <label className="num-casilla">
          <input type="checkbox" checked={always} onChange={(e) => setAlways(e.target.checked)} />
          Guardar siempre
        </label>
        <div className="num-botones">
          <button type="button" className="num-fuerte" onClick={act(() => guardado.guardar(always))}>
            Guardar
          </button>
          <button type="button" className="num-boton" onClick={act(guardado.rechazar)}>
            Ahora no
          </button>
        </div>
      </section>
    );
  }

  const text = {
    guardando: "Guardando…",
    guardada: `Guardado en este dispositivo: ${frasesTexto(frases)}.${siempre ? " Las próximas conversaciones se guardan solas." : ""}`,
    error: "No se ha podido hacer el cambio en este dispositivo. Suele pasar en ventanas privadas o sin espacio libre.",
    rechazada: "Esta conversación no se guarda.",
  }[estado];

  return (
    <section className="num-caja num-hecho" aria-label="Guardar los resultados">
      <p ref={status} tabIndex={-1} role="status">
        {text}
      </p>
      <div className="num-botones">
        {estado === "guardada" && onVer ? (
          <button type="button" className="num-boton" onClick={onVer}>
            Ver en números
          </button>
        ) : null}
        {estado === "guardada" ? (
          <button type="button" className="num-boton" onClick={act(guardado.quitar)}>
            Borrar esta
          </button>
        ) : null}
        {estado === "guardada" && siempre ? (
          <button type="button" className="num-boton" onClick={act(guardado.noGuardarSiempre)}>
            No guardar siempre
          </button>
        ) : null}
        {estado === "error" || estado === "rechazada" ? (
          <button type="button" className="num-boton" onClick={act(() => guardado.guardar(false))}>
            {estado === "error" ? "Reintentar" : "Guardar"}
          </button>
        ) : null}
      </div>
    </section>
  );
}
