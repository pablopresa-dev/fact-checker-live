/** Shapes shared by the reliability set, the scorer, the recorded passes and the runner. Field names in Spanish, as in the files. */
import type { Label, Source } from "@fcl/shared";

/** real: said by someone and reviewed by people. oficial: built from a true official figure. alterada: the same kind of sentence with the figure changed on purpose. */
export type Grupo = "real" | "oficial" | "alterada";

export type Tipo =
  | "cifra"
  | "porcentaje"
  | "comparacion"
  | "clasificacion"
  | "hecho"
  | "cita"
  | "matiz"
  | "desfasada"
  | "sin_respuesta";

export interface Fila {
  id: string;
  /** Null when only the local copy may hold it (rights or privacy): see texto_sha. */
  texto: string | null;
  /** The label the product should give: the same closed set as the cards. */
  respuesta: Label;
  tipo: Tipo;
  tema: string;
  origen: string;
  enlace: string;
  licencia: string;
  /** Day, month or year of the figure or of the review, as precise as the source gives it. */
  fecha_dato: string;
  grupo: Grupo;
  /** Kept apart from tuning, chosen by a fixed hash of the id. */
  reserva: boolean;
  /** One fact, one key: two rows with the same key are the same fact. */
  clave: string;
  /** sha256 of the text, when the text stays out of the repository. */
  texto_sha?: string;
  /** The date the verifier must take as today: the figure or the review is judged as of then. */
  hoy: string;
}

/** How a result was obtained. Only "real" can ever prove the goal. */
export type Modo = "real" | "grabado" | "simulado";

export interface Resultado {
  id: string;
  /** Null when there was no verdict (error, or the check never ran). */
  veredicto: Label | null;
  modo: Modo;
  error?: string;
  fuentes?: Source[];
  /** Start of the check until the first verdict, when known. */
  ms?: number;
  /** Which pass or version produced it. */
  pasada?: string;
  costeUsd?: number;
  /** Counts only, for recorded passes whose links and titles came from Google and stay out of the repository. */
  respaldo?: { fuentes: number; oficiales: number; dominios: number };
}

export const FIRMES: Label[] = ["respaldado", "contradicho"];
