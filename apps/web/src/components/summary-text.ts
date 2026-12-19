import type { Claim } from "@fcl/shared";
import { LABELS, labelOf } from "./model";

export const COUNT_WORDS = {
  contradicho: ["falso", "falsos"],
  en_parte: ["debatible", "debatibles"],
  respaldado: ["verdadero", "verdaderos"],
  sin_datos: ["sin datos", "sin datos"],
} as const;

/** What was false comes first; within a verdict, in the order it was said. */
export function summaryOrder(claims: Claim[]): Claim[] {
  return claims
    .filter((c) => c.status === "done")
    .sort((a, b) => LABELS.indexOf(labelOf(a)) - LABELS.indexOf(labelOf(b)) || a.createdAt - b.createdAt);
}

export function countsOf(claims: Claim[]) {
  return LABELS.map((label) => ({ label, count: claims.filter((c) => c.status === "done" && labelOf(c) === label).length }));
}
