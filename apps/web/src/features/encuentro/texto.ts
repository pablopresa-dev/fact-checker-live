import type { Claim, CommonGround, CommonGroundSide, UiLocale } from "@fcl/shared";

export const AVISO = "Lo redacta una IA a partir de los datos comprobados y puede fallar. Abre las afirmaciones y sus fuentes antes de darlo por bueno.";
const AVISO_EN = "Written by AI from the checked facts and may be wrong. Open the claims and their sources before taking it as fact.";

export function avisoEncuentro(locale: UiLocale = "es"): string {
  return locale === "en" ? AVISO_EN : AVISO;
}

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
export const palabrasDe = (side: CommonGroundSide, locale: UiLocale = "es") => {
  if (locale === "en") {
    return side.name === "You" || side.name === "Tú"
      ? { right: "You got right", loose: side.right ? "Went too far" : "Didn't hold up" }
      : { right: "Got right", loose: side.right ? "Went too far" : "Didn't hold up" };
  }
  return side.name === "Tú"
    ? { right: "Acertabas", loose: side.right ? "Te sobraba" : "No acertabas" }
    : { right: "Acertaba", loose: side.right ? "Le sobraba" : "No acertaba" };
};

/** The claims behind a point, in the order it cites them. */
export function deDonde(ids: string[], claims: Claim[]): Claim[] {
  return ids.flatMap((id) => claims.find((c) => c.id === id) ?? []);
}

/** The whole close as plain text. Nothing that was said literally goes in. */
export function textoPlano(g: CommonGround, locale: UiLocale = "es"): string {
  const en = locale === "en";
  const lista = (titulo: string, lineas: string[]) => (lineas.length ? [`${titulo}\n${lineas.map((l) => `- ${l}`).join("\n")}`] : []);
  const lados = g.sides.map((s) => {
    const p = palabrasDe(s, locale);
    return [s.name, ...(s.right ? [`${p.right}: ${s.right}`] : []), ...(s.loose ? [`${p.loose}: ${s.loose}`] : [])].join("\n");
  });
  return `${[
    g.headline,
    ...lista(en ? "What's clear" : "Lo que queda claro", g.agreed.map((a) => a.text)),
    ...(lados.length ? [`${en ? "Where each side was right" : "En qué acertaba cada parte"}\n${lados.join("\n\n")}`] : []),
    ...lista(en ? "What the facts don't settle" : "Lo que no resuelven los datos", g.open),
    `${en ? "To keep talking" : "Para seguir hablando"}\n${g.question}`,
    avisoEncuentro(locale),
  ].join("\n\n")}\n`;
}
