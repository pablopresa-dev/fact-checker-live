import type { Claim, CommonGround, Label, Source, Speaker } from "@fcl/shared";

/** The three examples of the approved mock-up. Example data for the sample page only: nothing here reaches the app. */

export type Lugar = "persona" | "llamada";

const F: Record<string, Source> = {
  snopes: { title: "Snopes, el origen del traje", url: "https://www.snopes.com/fact-check/coca-cola-santa-claus-origin/" },
  coca: { title: "Coca‑Cola, el Papá Noel de Sundblom", url: "https://www.coca-colacompany.com/about-us/history/haddon-sundblom-and-the-coca-cola-santas" },
  wiki: { title: "Wikipedia, Santa Claus", url: "https://en.wikipedia.org/wiki/Santa_Claus" },
  ocde: { title: "OCDE, horas trabajadas", url: "https://data.oecd.org/emp/hours-worked.htm" },
  prod: { title: "Eurostat, productividad por hora", url: "https://ec.europa.eu/eurostat/databrowser/view/tesem160/default/table" },
  luz: { title: "Eurostat, precio de la luz", url: "https://ec.europa.eu/eurostat/statistics-explained/index.php/Electricity_price_statistics" },
};

/** Stands for the HTML Google sends, which the page shows as it comes. */
const SUGERENCIAS = `<style>.c{display:flex;gap:8px;padding:10px;border-radius:8px;background:#1f1f1f;font:14px/20px sans-serif;overflow:auto;white-space:nowrap}.c a{padding:5px 14px;border:1px solid #3c4043;border-radius:16px;color:#fff;text-decoration:none}</style><div class="c"><a href="https://example.com/?q=1">ejemplo de búsqueda sugerida</a><a href="https://example.com/?q=2">otro ejemplo</a></div>`;

const claim = (id: string, who: Speaker, label: Label, text: string, summary: string, fuentes: string[]): Claim => ({
  id, claim: text, quote: text, score: 1, kind: "hecho", speaker: who, status: "done", label, summary, sources: fuentes.map((f) => F[f]!),
  ...(fuentes.length && { searchSuggestions: SUGERENCIAS }), verifier: "google", trigger: "auto", surface: true, segSeq: 1, speculative: false, timings: {},
  createdAt: Date.UTC(2026, 11, 24, 20, 30),
});

interface Ejemplo {
  nombre: string;
  claims: Claim[];
  persona: CommonGround;
  llamada: CommonGround;
}

/** The same close in both places. In person a side is called by what was said, as the server does. */
function ejemplo(nombre: string, claims: Claim[], ground: Omit<CommonGround, "sides">, lados: (Omit<CommonGround["sides"][number], "name"> & { quien: string })[]): Ejemplo {
  const con = (nombreDe: (l: (typeof lados)[number]) => string): CommonGround =>
    ({ ...ground, sides: lados.map((l) => ({ name: nombreDe(l), ...(l.right && { right: l.right }), ...(l.loose && { loose: l.loose }), claimIds: l.claimIds })) });
  return { nombre, claims, persona: con((l) => claims.find((c) => c.id === l.claimIds[0])!.claim.replace(/\.$/, "")), llamada: con((l) => l.quien) };
}

export const EJEMPLOS = {
  luz: ejemplo(
    "El precio de la luz",
    [
      claim("luz-1", "llamada", "contradicho", "Pagamos la luz más cara de Europa.", "Hay once países de la UE que la pagan más cara.", ["luz"]),
      claim("luz-2", "yo", "en_parte", "La luz de aquí es de las más baratas de Europa.", "Está a mitad de tabla: un 11 % menos que la media de la UE.", ["luz"]),
    ],
    {
      headline: "Ni la más cara ni de las más baratas: con la luz estamos a mitad de tabla.",
      agreed: [{ text: "Hay once países de la UE que la pagan más cara.", claimIds: ["luz-1"] }],
      open: ["Qué preferís, una tarifa fija o una que cambie cada hora."],
      question: "¿Qué parte de la factura os cuesta más asumir?",
    },
    [
      { quien: "La llamada", loose: "No es la más cara.", claimIds: ["luz-1"] },
      { quien: "Tú", right: "Se paga un 11 % menos que la media.", loose: "No está entre las más baratas.", claimIds: ["luz-2"] },
    ],
  ),
  alemania: ejemplo(
    "Trabajar aquí y en Alemania",
    [
      claim("ale-1", "llamada", "contradicho", "En Alemania se trabajan más horas que aquí.", "Aquí son 300 horas más por trabajador al año.", ["ocde"]),
      claim("ale-2", "yo", "respaldado", "Aquí echamos más horas que en Alemania.", "Son 300 horas más por trabajador al año.", ["ocde"]),
      claim("ale-3", "llamada", "respaldado", "En Alemania cada hora rinde más.", "Cada hora alemana rinde un 28 % más.", ["prod"]),
    ],
    {
      headline: "Tenéis razón los dos: aquí se echan más horas y allí cada hora rinde más.",
      agreed: [
        { text: "La diferencia es de 300 horas por trabajador al año.", claimIds: ["ale-1", "ale-2"] },
        { text: "Una hora de trabajo alemana rinde un 28 % más.", claimIds: ["ale-3"] },
      ],
      open: ["Si es mejor trabajar menos horas y que rindan más."],
      question: "¿Qué cambiaríais en vuestro trabajo para que cada hora cundiera más?",
    },
    [
      { quien: "La llamada", right: "Allí el tiempo de trabajo cunde más.", loose: "No se echan más horas que aquí.", claimIds: ["ale-1", "ale-3"] },
      { quien: "Tú", right: "Aquí la jornada es más larga.", claimIds: ["ale-2"] },
    ],
  ),
  rojo: ejemplo(
    "El traje de Papá Noel",
    [
      claim("noel-1", "llamada", "contradicho", "Papá Noel va de rojo por Coca‑Cola.", "Ya salía de rojo en la portada de la revista Puck en 1905.", ["snopes", "coca", "wiki"]),
      claim("noel-2", "yo", "en_parte", "Papá Noel ha ido de rojo toda la vida.", "Iba de rojo antes de Coca‑Cola, pero no siempre.", ["wiki"]),
    ],
    {
      headline: "Papá Noel ya iba de rojo antes de Coca‑Cola, aunque no desde siempre.",
      agreed: [{ text: "En 1905 ya salía de rojo en la portada de la revista Puck.", claimIds: ["noel-1"] }],
      open: [],
      question: "¿Qué otras costumbres de Navidad creéis que son más nuevas de lo que parecen?",
    },
    [
      { quien: "La llamada", loose: "El color no viene de la marca.", claimIds: ["noel-1"] },
      { quien: "Tú", right: "Vestía así antes de los anuncios.", loose: "No fue siempre así.", claimIds: ["noel-2"] },
    ],
  ),
} satisfies Record<string, Ejemplo>;

export type Clave = keyof typeof EJEMPLOS;

/** In person the claims do not say who, because the app does not know. */
export function afirmaciones(clave: Clave, lugar: Lugar): Claim[] {
  const { claims } = EJEMPLOS[clave];
  return lugar === "llamada" ? claims : claims.map(({ speaker: _, ...c }) => c);
}

export const NUEVA: Claim = claim("otra-1", "yo", "respaldado", "Afirmación de ejemplo que llega después.", "Dato de ejemplo.", []);
