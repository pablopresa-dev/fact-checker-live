import type { Claim, Guess, UiLocale } from "@fcl/shared";
import { labelText } from "../../lib/i18n";

/** Por id de afirmación. */
export type Pronosticos = Partial<Record<string, Guess>>;

/** Solo mientras se comprueba y sin veredicto a la vista: después ya no sería un pronóstico. */
export const sePuedeDecir = (c: Claim) => c.status === "checking" && !c.label;

export function conPronostico(todos: Pronosticos, c: Claim, guess: Guess): Pronosticos {
  return !sePuedeDecir(c) || todos[c.id] === guess ? todos : { ...todos, [c.id]: guess };
}

export const palabraDe = (guess: Guess, locale: UiLocale = "es"): string => labelText(guess, locale).toLowerCase();

/** El titular mientras se comprueba: pregunta antes de elegir y afirma lo elegido después. */
export function titularDe(guess: Guess | undefined, locale: UiLocale = "es"): string {
  if (locale === "en") return guess ? `You say: ${palabraDe(guess, "en")}` : "What would you say?";
  return guess ? `Tú dices: ${palabraDe(guess, "es")}` : "¿Tú qué dirías?";
}

/** La línea encima del veredicto. Sale del veredicto de ahora: si cambia, cambia ella. */
export function lineaDe(c: Claim, guess: Guess | undefined, locale: UiLocale = "es"): string | undefined {
  if (!guess || c.status !== "done") return undefined;
  if (locale === "en") {
    const dicho = `You said: ${palabraDe(guess, "en")}`;
    return c.label === guess ? `${dicho} — and you got it right` : dicho;
  }
  const dicho = `Tú dijiste: ${palabraDe(guess, "es")}`;
  return c.label === guess ? `${dicho}, y acertaste` : dicho;
}
