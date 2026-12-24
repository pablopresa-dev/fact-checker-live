import { useCallback, useState } from "react";
import type { Claim } from "@fcl/shared";
import { conPronostico, type Guess, type Pronosticos } from "./logica";

/** Lo que se ha pronosticado en la sesión, solo en memoria. `vaciar` va con el reinicio de la sesión. */
export function usePronosticos() {
  const [pronosticos, setPronosticos] = useState<Pronosticos>({});
  const decir = useCallback((c: Claim, guess: Guess) => setPronosticos((todos) => conPronostico(todos, c, guess)), []);
  const vaciar = useCallback(() => setPronosticos({}), []);
  return { pronosticos, decir, vaciar };
}
