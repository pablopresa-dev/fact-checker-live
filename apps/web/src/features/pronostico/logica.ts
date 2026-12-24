import { LABEL_TEXT, type Claim, type Guess } from "@fcl/shared";

/** Por id de afirmación. */
export type Pronosticos = Partial<Record<string, Guess>>;

/** Solo mientras se comprueba y sin veredicto a la vista: después ya no sería un pronóstico. */
export const sePuedeDecir = (c: Claim) => c.status === "checking" && !c.label;

export function conPronostico(todos: Pronosticos, c: Claim, guess: Guess): Pronosticos {
  return !sePuedeDecir(c) || todos[c.id] === guess ? todos : { ...todos, [c.id]: guess };
}

/** La línea que acompaña al veredicto. Sale del veredicto de ahora: si cambia, cambia ella. */
export function lineaDe(c: Claim, guess: Guess | undefined): string | undefined {
  if (!guess || c.status !== "done") return undefined;
  if (guess === c.label) return "Lo habías clavado.";
  const dicho = `Tú habías dicho ${LABEL_TEXT[guess].toLowerCase()}.`;
  return !c.label || c.label === "sin_datos" ? `${dicho} No hay datos para saberlo.` : dicho;
}
