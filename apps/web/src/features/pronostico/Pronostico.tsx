import { useId } from "react";
import { LABEL_TEXT, type Claim } from "@fcl/shared";
import { GUESSES } from "../../components/model";
import { lineaDe, sePuedeDecir } from "./logica";
import type { Pronostico as Todos } from "./usePronosticos";

interface Props {
  claim: Claim;
  pronostico: Todos;
}

/** «¿Tú qué dirías?», mientras se comprueba. Está desde que aparece «Comprobando…», así que contestar no mueve nada. */
export function Pronostico({ claim: c, pronostico }: Props) {
  const titulo = useId();
  if (!sePuedeDecir(c)) return null;
  return (
    <div className="guess" role="group" aria-labelledby={titulo}>
      <p id={titulo}>¿Tú qué dirías?</p>
      <div>
        {GUESSES.map((g) => (
          <button key={g} type="button" className="btn" aria-pressed={g === pronostico.pronosticos[c.id]} onClick={() => pronostico.decir(c, g)}>
            {LABEL_TEXT[g]}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Lo que se dijo, junto al veredicto. */
export function Acierto({ claim, pronostico }: Props) {
  const linea = lineaDe(claim, pronostico.pronosticos[claim.id]);
  return linea ? <p className="guessed">{linea}</p> : null;
}
