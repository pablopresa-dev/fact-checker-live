import { useCallback, useMemo, useRef, useState } from "react";
import type { Claim, ClientMsg, ServerMsg, WrapUpWant } from "@fcl/shared";
import { VACIO, buscando, cortar, pedir, recibir, type EstadoCierre } from "./estado";

/**
 * The wrap_up conversation with the server, for whoever has the connection: `enviar` puts a message on it, and the
 * other three are told what happens there. See INTEGRAR.md.
 */
export function useCierre(claims: Claim[], enviar: (msg: ClientMsg) => void) {
  const [estado, setEstado] = useState(VACIO);
  // Two calls in the same tick have to see each other, so the state is kept here and only shown through React.
  const actual = useRef(estado);
  const datos = useRef({ claims, enviar });
  datos.current = { claims, enviar };

  const pon = useCallback((e: EstadoCierre) => {
    actual.current = e;
    setEstado(e);
  }, []);

  const acciones = useMemo(() => ({
    pedir: (...want: WrapUpWant[]) => {
      const { estado: e, msg } = pedir(actual.current, want, datos.current.claims);
      pon(e);
      if (msg) datos.current.enviar(msg);
    },
    recibir: (msg: Extract<ServerMsg, { type: "wrap_up" }>) => pon(recibir(actual.current, msg, datos.current.claims)),
    cortar: () => pon(cortar(actual.current)),
    vaciar: () => pon(VACIO),
  }), [pon]);

  return {
    ...acciones,
    temas: estado.temas,
    encuentro: { buscando: buscando(estado, "ground"), ground: estado.ground, firma: estado.firma, error: estado.error },
  };
}
