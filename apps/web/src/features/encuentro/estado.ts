import type { Claim, ClientMsg, CommonGround, ServerMsg, Topic, UiLocale, WrapUpWant } from "@fcl/shared";
import { cuentan } from "../numeros/datos";

/** What the browser knows about the close of the conversation. Pure: the hook and the tests share it. Only in memory. */

type Reply = Extract<ServerMsg, { type: "wrap_up" }>;

export interface EstadoCierre {
  /** Requests without an answer, oldest first: the server answers each one once and in order. */
  pedidos: { want: WrapUpWant[]; firma: string }[];
  temas?: Record<string, Topic>;
  ground?: CommonGround;
  /** The claims `ground` was made from. */
  firma?: string;
  error?: string;
}

export const VACIO: EstadoCierre = { pedidos: [] };

export const CORTADO = "Se cortó la conexión antes de terminar. Vuelve a intentarlo.";
const SIN_RESPUESTA = "No se ha podido completar. Vuelve a intentarlo.";
const CORTADO_EN = "Connection dropped before finishing. Try again.";
const SIN_RESPUESTA_EN = "Couldn't complete this. Try again.";

/** Checked, with data for or against, and not taken back by whoever said it. The server counts the same ones. */
export const conDatos = (claims: Claim[]) =>
  cuentan(claims).filter((c) => c.label && c.label !== "sin_datos");

export const MINIMO = 2;

/** Changes when there is something new to look at: another claim, or another verdict. */
export const firmaDe = (claims: Claim[]) => conDatos(claims).map((c) => `${c.id}:${c.label}`).sort().join("|");

export const buscando = (e: EstadoCierre, want: WrapUpWant) => e.pedidos.some((p) => p.want.includes(want));

/** The request to send, or nothing when all of it is already on its way. */
export function pedir(e: EstadoCierre, want: WrapUpWant[], claims: Claim[]): { estado: EstadoCierre; msg?: ClientMsg } {
  const falta = want.filter((w) => !buscando(e, w));
  if (!falta.length) return { estado: e };
  return {
    estado: { ...e, pedidos: [...e.pedidos, { want: falta, firma: firmaDe(claims) }], ...(falta.includes("ground") && { error: undefined }) },
    msg: { type: "wrap_up", want: falta },
  };
}

/** Every claim it cites is one of these: it is the close of this conversation. */
function esDeAqui(ground: CommonGround, claims: Claim[]): boolean {
  const ids = new Set(claims.map((c) => c.id));
  return [...ground.agreed, ...ground.sides].every((x) => x.claimIds.every((id) => ids.has(id)));
}

export function recibir(e: EstadoCierre, msg: Reply, claims: Claim[], locale: UiLocale = "es"): EstadoCierre {
  // After a cut the server may have forgotten the first ones: their topics stay.
  const [pedido, ...pedidos] = e.pedidos;
  // Nobody is waiting: it belongs to a conversation that is over.
  if (!pedido || msg.status === "running") return e;
  const estado: EstadoCierre = { ...e, pedidos, ...(msg.topics && { temas: { ...e.temas, ...msg.topics } }) };
  if (!pedido.want.includes("ground")) return estado;
  if (msg.ground && esDeAqui(msg.ground, claims)) return { ...estado, ground: msg.ground, firma: pedido.firma, error: undefined };
  return { ...estado, error: msg.note ?? (locale === "en" ? SIN_RESPUESTA_EN : SIN_RESPUESTA) };
}

/** The connection is gone: what was asked through it will not be answered. What was found stays. */
export function cortar(e: EstadoCierre, locale: UiLocale = "es"): EstadoCierre {
  if (!e.pedidos.length) return e;
  return { ...e, pedidos: [], ...(buscando(e, "ground") && { error: locale === "en" ? CORTADO_EN : CORTADO }) };
}
