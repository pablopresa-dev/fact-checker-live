import { LABEL_TEXT, type Claim, type Guess } from "@fcl/shared";

/** Por id de afirmación. */
export type Pronosticos = Partial<Record<string, Guess>>;

/** Solo mientras se comprueba y sin veredicto a la vista: después ya no sería un pronóstico. */
export const sePuedeDecir = (c: Claim) => c.status === "checking" && !c.label;

export function conPronostico(todos: Pronosticos, c: Claim, guess: Guess): Pronosticos {
  return !sePuedeDecir(c) || todos[c.id] === guess ? todos : { ...todos, [c.id]: guess };
}

export const palabraDe = (guess: Guess): string => LABEL_TEXT[guess].toLowerCase();

/** El titular mientras se comprueba: pregunta antes de elegir y afirma lo elegido después. */
export function titularDe(guess: Guess | undefined): string {
  return guess ? `Tú dices: ${palabraDe(guess)}` : "¿Tú qué dirías?";
}

/** La línea encima del veredicto. Sale del veredicto de ahora: si cambia, cambia ella. */
export function lineaDe(c: Claim, guess: Guess | undefined): string | undefined {
  if (!guess || c.status !== "done") return undefined;
  const dicho = `Tú dijiste: ${palabraDe(guess)}`;
  return c.label === guess ? `${dicho}, y acertaste` : dicho;
}
