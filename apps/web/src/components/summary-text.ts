import type { Claim, Label, UiLocale } from "@fcl/shared";
import { LABELS, labelOf } from "./model";

export const COUNT_WORDS = {
  contradicho: ["falso", "falsos"],
  en_parte: ["debatible", "debatibles"],
  respaldado: ["verdadero", "verdaderos"],
  sin_datos: ["sin datos", "sin datos"],
} as const;

const COUNT_WORDS_EN: Record<Label, readonly [string, string]> = {
  contradicho: ["false", "false"],
  en_parte: ["debatable", "debatable"],
  respaldado: ["true", "true"],
  sin_datos: ["not enough data", "not enough data"],
};

export function countWords(label: Label, locale: UiLocale = "es"): readonly [string, string] {
  return locale === "en" ? COUNT_WORDS_EN[label] : COUNT_WORDS[label];
}

/** What was false comes first; within a verdict, in the order it was said. */
export function summaryOrder(claims: Claim[]): Claim[] {
  return claims
    .filter((c) => c.status === "done")
    .sort((a, b) => LABELS.indexOf(labelOf(a)) - LABELS.indexOf(labelOf(b)) || a.createdAt - b.createdAt);
}
