import type { Label, Source, VerifierEngine } from "@fcl/shared";

export interface VerifyInput {
  claim: string;
  quote: string;
  context?: string;
  today?: string;
}

export interface VerifyResult {
  label: Label;
  summary: string;
  explanation?: string;
  consensus?: string;
  sources: Source[];
  verifier: VerifierEngine;
  note?: string;
  /** What the call spent, when the provider reports it (for evals). */
  usage?: { inputTokens?: number; outputTokens?: number; searches?: number; costUsd?: number; effort?: string };
}

export const LABELS: Label[] = ["respaldado", "en_parte", "contradicho", "sin_datos"];

export function asLabel(v: unknown): Label {
  return LABELS.includes(v as Label) ? (v as Label) : "sin_datos";
}

/** Shared rules for the label, used by every verifier prompt. Scope and contradiction rules adapted from careo (MIT). */
export const LABEL_RULES = `Antes de etiquetar, comprueba el alcance de cada fuente: que hable del MISMO dato (mismo lugar, mismo periodo, misma unidad y mismo denominador) y del mismo suceso, no de otro parecido ni de otra fecha. Una fuente que solo repite lo que dijo alguien no prueba que sea cierto. Varias webs que republican la misma nota cuentan como una sola fuente.

Etiquetas (elige una):
- respaldado: las fuentes establecen TODO lo afirmado. Las cifras redondeadas cuentan como iguales (10,4 % ≈ «un 10 %»).
- en_parte: una parte queda establecida y otra no, o el fondo es cierto pero está exagerado, desfasado o le falta un matiz importante: una cifra que se aleja poco (4 % frente a 4,2 %), otro puesto en una clasificación, el motivo equivocado de una crítica.
- contradicho: una fuente dice algo INCOMPATIBLE con lo esencial del mismo dato (una cifra que se aleja más de un 25 %, otro orden de magnitud, otra fecha, no ocurrió). Que no encuentres respaldo NO es contradicción.
- sin_datos: no hay fuentes claras y fiables sobre ese dato exacto, o las fuentes discrepan entre sí. Ante la duda, sin_datos. Nunca uses tu propio conocimiento sin fuente.

summary: una frase en español de 25 palabras como máximo, para leer de un vistazo en la mesa. Da el dato de la fuente con su fecha o periodo («El INE da un 10,6 % en el tercer trimestre de 2026»). Si las fuentes discrepan, dilo. Sin juicios sobre quien lo dijo.`;
