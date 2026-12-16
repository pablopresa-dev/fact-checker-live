import { LABEL_TEXT, type Claim } from "@fcl/shared";
import { LABELS, SPEAKER_NAME, UNCONFIRMED_TEXT, factOf, labelOf, plural, type Place } from "./model";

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

/** Plain text to paste anywhere. */
export function summaryText(claims: Claim[], place: Place, now = new Date()): string {
  const done = summaryOrder(claims);
  const counts = countsOf(claims)
    .filter((x) => x.count)
    .map((x) => plural(x.count, COUNT_WORDS[x.label][0], COUNT_WORDS[x.label][1]));
  const date = new Intl.DateTimeFormat("es-ES", { dateStyle: "long", timeStyle: "short" }).format(now);
  const head = [
    `¿Es verdad? · ${place === "llamada" ? "En una llamada" : "En persona"} · ${date}`,
    `${plural(done.length, "dato comprobado", "datos comprobados")}: ${counts.join(", ")}.`,
  ].join("\n");
  const items = done.map((c) =>
    [
      `${LABEL_TEXT[labelOf(c)].toUpperCase()}${c.speaker ? ` · ${SPEAKER_NAME[c.speaker]}` : ""}`,
      `«${c.claim}»`,
      factOf(c),
      ...c.sources.map((s) => `- ${s.title}: ${s.url}`),
      c.unconfirmed && UNCONFIRMED_TEXT[c.unconfirmed],
      ...(c.second
        ? [
            `Una segunda comprobación no coincide: ${LABEL_TEXT[c.second.label].toUpperCase()}. ${c.second.summary}`,
            ...c.second.sources.map((s) => `- ${s.title}: ${s.url}`),
          ]
        : []),
    ]
      .filter(Boolean)
      .join("\n"),
  );
  return [head, ...items].join("\n\n");
}
