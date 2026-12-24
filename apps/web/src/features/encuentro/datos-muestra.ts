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

/** The same close in both places: only the names of the sides change. */
function ejemplo(nombre: string, claims: Claim[], ground: Omit<CommonGround, "sides">, lados: (Omit<CommonGround["sides"][number], "name"> & { postura: string; quien: string })[]): Ejemplo {
  const con = (clave: "postura" | "quien"): CommonGround => ({ ...ground, sides: lados.map(({ postura, quien, ...l }) => ({ name: clave === "postura" ? postura : quien, ...l })) });
  return { nombre, claims, persona: con("postura"), llamada: con("quien") };
}

export const EJEMPLOS = {
  luz: ejemplo(
    "El precio de la luz",
    [
      claim("luz-1", "llamada", "contradicho", "Pagamos la luz más cara de Europa.", "Hay once países de la UE que la pagan más cara.", ["luz"]),
      claim("luz-2", "yo", "en_parte", "La luz de aquí es de las más baratas de Europa.", "Está a mitad de tabla: un 11 % menos que la media de la UE.", ["luz"]),
    ],
    {
      headline: "La luz no es ni la más cara ni de las más baratas: estamos a mitad de tabla.",
      agreed: [
        { text: "Pagamos un 11 % menos que la media de la UE.", claimIds: ["luz-2"] },
        { text: "Hay once países de la UE que la pagan más cara.", claimIds: ["luz-1"] },
      ],
      open: ["Si lo que se paga es mucho o poco para lo que gana cada casa."],
      question: "¿Qué parte de la factura os parece más difícil de asumir?",
    },
    [
      { postura: "Quien defendía que es la más cara", quien: "La llamada", loose: "No es la más cara: once países de la UE pagan más.", claimIds: ["luz-1"] },
      { postura: "Quien defendía que es de las más baratas", quien: "Tú", right: "Se paga menos que la media: un 11 % menos.", loose: "Estar a mitad de tabla no es estar entre las más baratas.", claimIds: ["luz-2"] },
    ],
  ),
  alemania: ejemplo(
    "Trabajar aquí y en Alemania",
    [
      claim("ale-1", "yo", "respaldado", "Aquí echamos más horas que en Alemania.", "Son 300 horas más por trabajador al año.", ["ocde"]),
      claim("ale-2", "llamada", "en_parte", "En Alemania sí que trabajan, no como aquí.", "Aquí echamos 300 horas más al año, pero cada hora alemana rinde un 28 % más.", ["ocde", "prod"]),
    ],
    {
      headline: "Aquí echamos más horas y en Alemania cada hora rinde más: las dos cosas son ciertas.",
      agreed: [
        { text: "Aquí se trabajan 300 horas más por trabajador al año.", claimIds: ["ale-1", "ale-2"] },
        { text: "Cada hora de trabajo en Alemania rinde un 28 % más.", claimIds: ["ale-2"] },
      ],
      open: ["Por qué rinde menos cada hora aquí.", "Si es mejor trabajar menos horas o cobrar más por ellas."],
      question: "¿Qué cambiaríais en vuestro trabajo para que cada hora cundiera más?",
    },
    [
      { postura: "Quien defendía que aquí se echan más horas", quien: "Tú", right: "Son 300 horas más por trabajador al año.", claimIds: ["ale-1"] },
      { postura: "Quien defendía que en Alemania sí que trabajan", quien: "La llamada", right: "Cada hora alemana rinde un 28 % más.", loose: "En horas trabajadas es al revés: aquí se echan más.", claimIds: ["ale-2"] },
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
      agreed: [{ text: "Ya salía de rojo en la portada de la revista Puck en 1905.", claimIds: ["noel-1"] }],
      open: ["Cuánto pesa la publicidad en cómo lo imaginamos hoy."],
      question: "¿Qué otras costumbres de Navidad creéis que son más nuevas de lo que parecen?",
    },
    [
      { postura: "Quien defendía que fue cosa de Coca‑Cola", quien: "La llamada", loose: "El rojo es anterior: ya estaba en una portada de 1905.", claimIds: ["noel-1"] },
      { postura: "Quien defendía que ha sido así toda la vida", quien: "Tú", right: "Iba de rojo antes de Coca‑Cola.", loose: "No fue siempre así.", claimIds: ["noel-2"] },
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
