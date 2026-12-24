import type { Claim, Guess } from "@fcl/shared";
import { Joining, Logo } from "../../components/Logo";
import { GUESSES } from "../../components/model";
import { labelText, useLocale } from "../../lib/i18n";
import { lineaDe, palabraDe, sePuedeDecir, titularDe } from "./logica";
import type { Pronostico as Todos } from "./usePronosticos";

interface Props {
  claim: Claim;
  pronostico: Todos;
}

/** La frase con la forma de «De hecho: falso»: los dos puntos de la marca y la palabra en su color. */
function Frase({ texto, guess }: { texto: string; guess: Guess }) {
  const locale = useLocale();
  const palabra = palabraDe(guess, locale);
  const [antes, resto = ""] = texto.split(": ");
  return (
    <>
      <Logo text={antes} /> <b className={guess}>{palabra}</b>
      {resto.slice(palabra.length)}
    </>
  );
}

/** «¿Tú qué dirías?», mientras se comprueba: da sentido a la espera y no mueve nada al elegir. */
export function Pronostico({ claim: c, pronostico }: Props) {
  const locale = useLocale();
  if (!sePuedeDecir(c)) return null;
  const elegido = pronostico.pronosticos[c.id];
  return (
    <div className="guess">
      <p className="guess-state">
        <Joining />
        {locale === "en" ? "Checking…" : "Comprobando…"}
      </p>
      <p className="guess-title" aria-live="polite" aria-atomic="true">
        {elegido ? <Frase texto={titularDe(elegido, locale)} guess={elegido} /> : titularDe(undefined, locale)}
      </p>
      <div className="guess-options" role="group" aria-label={titularDe(undefined, locale)}>
        {GUESSES.map((g) => (
          <button
            key={g}
            type="button"
            className={g}
            aria-pressed={g === elegido}
            onClick={() => pronostico.decir(c, g)}
          >
            {labelText(g, locale)}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Lo que se dijo, justo encima de «De hecho: …». */
export function Acierto({ claim, pronostico }: Props) {
  const locale = useLocale();
  const elegido = pronostico.pronosticos[claim.id];
  const linea = lineaDe(claim, elegido, locale);
  return elegido && linea ? (
    <p className="guessed">
      <Frase texto={linea} guess={elegido} />
    </p>
  ) : null;
}
