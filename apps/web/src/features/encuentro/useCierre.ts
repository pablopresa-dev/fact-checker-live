import { useCallback, useMemo, useRef, useState } from "react";
import type { Claim, ClientMsg, ServerMsg, UiLocale, WrapUpWant } from "@fcl/shared";
import { VACIO, buscando, cortar, pedir, recibir, type EstadoCierre } from "./estado";

/**
 * The wrap_up conversation with the server, for whoever has the connection: `enviar` puts a message on it, and the
 * other three are told what happens there.
 */
export function useCierre(claims: Claim[], enviar: (msg: ClientMsg) => void, locale: UiLocale = "es") {
  const [estado, setEstado] = useState(VACIO);
  // Two calls in the same tick have to see each other, so the state is kept here and only shown through React.
  const actual = useRef(estado);
  const datos = useRef({ claims, enviar, locale });
  datos.current = { claims, enviar, locale };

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
    recibir: (msg: Extract<ServerMsg, { type: "wrap_up" }>) => pon(recibir(actual.current, msg, datos.current.claims, datos.current.locale)),
    cortar: () => pon(cortar(actual.current, datos.current.locale)),
    vaciar: () => pon(VACIO),
  }), [pon]);

  return {
    ...acciones,
    temas: estado.temas,
    encuentro: { buscando: buscando(estado, "ground"), ground: estado.ground, firma: estado.firma, error: estado.error },
  };
}
