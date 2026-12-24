import type { Claim, CommonGround, CommonGroundSide } from "@fcl/shared";

export const AVISO = "Lo redacta una IA a partir de los datos comprobados y puede fallar. Abre las afirmaciones y sus fuentes antes de darlo por bueno.";

/** For the screen: a figure is never cut from its «%» at the end of a line. */
export function conFiguras(g: CommonGround): CommonGround {
  const junta = (s: string) => s.replace(/(\d) %/g, "$1\u00a0%");
  return {
    headline: junta(g.headline),
    agreed: g.agreed.map((a) => ({ ...a, text: junta(a.text) })),
    sides: g.sides.map((s) => ({ ...s, name: junta(s.name), ...(s.right && { right: junta(s.right) }), ...(s.loose && { loose: junta(s.loose) }) })),
    open: g.open.map(junta),
    question: junta(g.question),
  };
}

/** «Tú» is spoken to; everybody else is spoken about. */
export const palabrasDe = (side: CommonGroundSide) =>
  side.name === "Tú" ? { right: "Acertabas", loose: "Te sobraba" } : { right: "Acertaba", loose: "Le sobraba" };

/** What to say when there are not two sides to compare. */
export function sinDosLados(sides: CommonGroundSide[]): string | undefined {
  if (sides.length > 1) return undefined;
  return sides.length
    ? "En lo comprobado solo se distingue una postura: no hay dos enfrentadas."
    : "En lo comprobado no se distinguen posturas enfrentadas.";
}

/** The claims behind a point, in the order it cites them. */
export function deDonde(ids: string[], claims: Claim[]): Claim[] {
  return ids.flatMap((id) => claims.find((c) => c.id === id) ?? []);
}

/** The whole close as plain text. Nothing that was said literally goes in. */
export function textoPlano(g: CommonGround): string {
  const lista = (titulo: string, lineas: string[]) => (lineas.length ? [`${titulo}\n${lineas.map((l) => `- ${l}`).join("\n")}`] : []);
  const nota = sinDosLados(g.sides);
  const lados = g.sides.map((s) => {
    const p = palabrasDe(s);
    return [s.name, ...(s.right ? [`${p.right}: ${s.right}`] : []), ...(s.loose ? [`${p.loose}: ${s.loose}`] : [])].join("\n");
  });
  return `${[
    g.headline,
    ...lista("Lo que queda claro", g.agreed.map((a) => a.text)),
    ["En qué acertaba cada parte", ...(nota ? [nota] : []), lados.join("\n\n")].filter(Boolean).join("\n"),
    ...lista("Lo que no resuelven los datos", g.open),
    `Para seguir hablando\n${g.question}`,
    AVISO,
  ].join("\n\n")}\n`;
}
