import { useCallback, useMemo, useState } from "react";
import type { Claim, Guess } from "@fcl/shared";
import { conPronostico, type Pronosticos } from "./logica";

/** Lo que se ha pronosticado en la sesión, solo en memoria. `vaciar` va con el reinicio de la sesión. */
export function usePronosticos(inicial: Pronosticos = {}) {
  const [pronosticos, setPronosticos] = useState<Pronosticos>(inicial);
  const decir = useCallback((c: Claim, guess: Guess) => setPronosticos((todos) => conPronostico(todos, c, guess)), []);
  const vaciar = useCallback(() => setPronosticos({}), []);
  return useMemo(() => ({ pronosticos, decir, vaciar }), [pronosticos, decir, vaciar]);
}

export type Pronostico = ReturnType<typeof usePronosticos>;
