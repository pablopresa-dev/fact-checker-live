import { useId, useLayoutEffect, useRef, useState } from "react";
import { LABEL_TEXT, type Claim } from "@fcl/shared";
import { GUESSES, lineaDe, sePuedeDecir, type Guess } from "./logica";
import "./pronostico.css";

interface Props {
  claim: Claim;
  guess: Guess | undefined;
  onGuess: (guess: Guess) => void;
}

/**
 * «¿Tú qué dirías?» mientras se comprueba y, con el veredicto, una línea. Ocupa siempre lo mismo desde que aparece, para
 * no mover la página. Lleva `key={claim.id}` donde el sitio pase de una afirmación a otra.
 */
export function Pronostico({ claim: c, guess, onGuess }: Props) {
  const titulo = useId();
  const caja = useRef<HTMLDivElement>(null);
  const conFoco = useRef(false);
  const pregunta = sePuedeDecir(c);
  const linea = lineaDe(c, guess);
  const [visto, setVisto] = useState(pregunta || !!linea);
  if (pregunta && !visto) setVisto(true);

  // Si el foco estaba en un botón que se va, se queda aquí en vez de perderse. Si estaba en otro sitio, no se toca.
  useLayoutEffect(() => {
    if (!pregunta && conFoco.current) caja.current?.focus({ preventScroll: true });
  }, [pregunta]);

  if (!visto) return null;
  return (
    <div
      ref={caja}
      className="pro-caja"
      tabIndex={-1}
      onFocus={() => (conFoco.current = true)}
      onBlur={() => (conFoco.current = false)}
    >
      {pregunta ? (
        <div role="group" aria-labelledby={titulo}>
          <p className="pro-titulo" id={titulo}>
            ¿Tú qué dirías?
          </p>
          <div className="pro-botones">
            {GUESSES.map((g) => (
              <button key={g} type="button" aria-pressed={g === guess} onClick={() => onGuess(g)}>
                {LABEL_TEXT[g]}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      <p className="pro-linea" role="status">
        {linea}
      </p>
    </div>
  );
}
