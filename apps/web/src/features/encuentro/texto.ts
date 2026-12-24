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
  side.name === "Tú"
    ? { right: "Acertabas", loose: side.right ? "Te sobraba" : "No acertabas" }
    : { right: "Acertaba", loose: side.right ? "Le sobraba" : "No acertaba" };

/** The claims behind a point, in the order it cites them. */
export function deDonde(ids: string[], claims: Claim[]): Claim[] {
  return ids.flatMap((id) => claims.find((c) => c.id === id) ?? []);
}

/** The whole close as plain text. Nothing that was said literally goes in. */
export function textoPlano(g: CommonGround): string {
  const lista = (titulo: string, lineas: string[]) => (lineas.length ? [`${titulo}\n${lineas.map((l) => `- ${l}`).join("\n")}`] : []);
  const lados = g.sides.map((s) => {
    const p = palabrasDe(s);
    return [s.name, ...(s.right ? [`${p.right}: ${s.right}`] : []), ...(s.loose ? [`${p.loose}: ${s.loose}`] : [])].join("\n");
  });
  return `${[
    g.headline,
    ...lista("Lo que queda claro", g.agreed.map((a) => a.text)),
    ...(lados.length ? [`En qué acertaba cada parte\n${lados.join("\n\n")}`] : []),
    ...lista("Lo que no resuelven los datos", g.open),
    `Para seguir hablando\n${g.question}`,
    AVISO,
  ].join("\n\n")}\n`;
}
