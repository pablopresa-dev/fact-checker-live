import type { Claim, CommonGround, Label, Source, Speaker, UiLocale } from "@fcl/shared";

/** The three examples of the approved mock-up. For the preview and the tests: nothing here reaches the app. */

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
      { quien: "La llamada", loose: "El dato no se sostiene.", claimIds: ["luz-1"] },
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
      { quien: "La llamada", loose: "El dato no se sostiene.", claimIds: ["noel-1"] },
      { quien: "Tú", right: "Vestía así antes de los anuncios.", loose: "No fue siempre así.", claimIds: ["noel-2"] },
    ],
  ),
} satisfies Record<string, Ejemplo>;

export type Clave = keyof typeof EJEMPLOS;

const F_EN: Record<string, Source> = {
  snopes: { title: "Snopes, the origin of Santa's suit", url: "https://www.snopes.com/fact-check/coca-cola-santa-claus-origin/" },
  coca: { title: "Coca\u2011Cola, Sundblom's Santa", url: "https://www.coca-colacompany.com/about-us/history/haddon-sundblom-and-the-coca-cola-santas" },
  wiki: { title: "Wikipedia, Santa Claus", url: "https://en.wikipedia.org/wiki/Santa_Claus" },
  ocde: { title: "OECD, hours worked", url: "https://data.oecd.org/emp/hours-worked.htm" },
  prod: { title: "Eurostat, output per hour", url: "https://ec.europa.eu/eurostat/databrowser/view/tesem160/default/table" },
  luz: { title: "Eurostat, electricity prices", url: "https://ec.europa.eu/eurostat/statistics-explained/index.php/Electricity_price_statistics" },
};

const SUGERENCIAS_EN = `<style>.c{display:flex;gap:8px;padding:10px;border-radius:8px;background:#1f1f1f;font:14px/20px sans-serif;overflow:auto;white-space:nowrap}.c a{padding:5px 14px;border:1px solid #3c4043;border-radius:16px;color:#fff;text-decoration:none}</style><div class="c"><a href="https://example.com/?q=1">example suggested search</a><a href="https://example.com/?q=2">another example</a></div>`;

const claimEn = (id: string, who: Speaker, label: Label, text: string, summary: string, fuentes: string[]): Claim => ({
  id, claim: text, quote: text, score: 1, kind: "hecho", speaker: who, status: "done", label, summary, sources: fuentes.map((f) => F_EN[f]!),
  ...(fuentes.length && { searchSuggestions: SUGERENCIAS_EN }), verifier: "google", trigger: "auto", surface: true, segSeq: 1, speculative: false, timings: {},
  createdAt: Date.UTC(2026, 11, 24, 20, 30),
});

const EJEMPLOS_EN: Record<Clave, Ejemplo> = {
  luz: ejemplo(
    "The price of electricity",
    [
      claimEn("luz-1", "llamada", "contradicho", "Spain pays the highest electricity in Europe.", "Eleven EU countries pay more.", ["luz"]),
      claimEn("luz-2", "yo", "en_parte", "Spain has some of the cheapest electricity in Europe.", "It's right in the middle: 11% less than the EU average.", ["luz"]),
    ],
    {
      headline: "Neither the highest nor among the cheapest: Spain is right in the middle on electricity.",
      agreed: [{ text: "Eleven EU countries pay more for household electricity.", claimIds: ["luz-1"] }],
      open: ["Whether you prefer a fixed rate or one that changes every hour."],
      question: "Which part of the bill is hardest for you to absorb?",
    },
    [
      { quien: "The call", loose: "The claim doesn't hold up.", claimIds: ["luz-1"] },
      { quien: "You", right: "Spain pays 11% less than the average.", loose: "It's not among the cheapest.", claimIds: ["luz-2"] },
    ],
  ),
  alemania: ejemplo(
    "Working in Spain and Germany",
    [
      claimEn("ale-1", "llamada", "contradicho", "Germany works more hours than Spain.", "Spain works 300 more hours per worker a year.", ["ocde"]),
      claimEn("ale-2", "yo", "respaldado", "Spain works more hours than Germany.", "That's 300 more hours per worker a year.", ["ocde"]),
      claimEn("ale-3", "llamada", "respaldado", "Each German hour produces more.", "Each German hour produces 28% more.", ["prod"]),
    ],
    {
      headline: "You're both right: Spain works more hours and each German hour produces more.",
      agreed: [
        { text: "The gap is 300 hours per worker a year.", claimIds: ["ale-1", "ale-2"] },
        { text: "One German working hour produces 28% more.", claimIds: ["ale-3"] },
      ],
      open: ["Whether it's better to work fewer hours with higher output."],
      question: "What would you change at work so each hour went further?",
    },
    [
      { quien: "The call", right: "Working time produces more there.", loose: "They don't work more hours than Spain.", claimIds: ["ale-1", "ale-3"] },
      { quien: "You", right: "The work year is longer in Spain.", claimIds: ["ale-2"] },
    ],
  ),
  rojo: ejemplo(
    "Santa's red suit",
    [
      claimEn("noel-1", "llamada", "contradicho", "Santa wears red because of Coca\u2011Cola.", "He already appeared in red on the cover of Puck in 1905.", ["snopes", "coca", "wiki"]),
      claimEn("noel-2", "yo", "en_parte", "Santa has always worn red.", "He wore red before Coca\u2011Cola, though not always.", ["wiki"]),
    ],
    {
      headline: "Santa wore red before Coca\u2011Cola, though not from the very beginning.",
      agreed: [{ text: "In 1905 he already appeared in red on the cover of Puck.", claimIds: ["noel-1"] }],
      open: [],
      question: "What other Christmas traditions do you think are newer than they seem?",
    },
    [
      { quien: "The call", loose: "The claim doesn't hold up.", claimIds: ["noel-1"] },
      { quien: "You", right: "He dressed like that before the ads.", loose: "It wasn't always that way.", claimIds: ["noel-2"] },
    ],
  ),
};

export function ejemplosFor(locale: UiLocale = "es"): Record<Clave, Ejemplo> {
  return locale === "en" ? EJEMPLOS_EN : EJEMPLOS;
}

/** In person the claims do not say who, because the app does not know. */
export function afirmaciones(clave: Clave, lugar: Lugar, locale: UiLocale = "es"): Claim[] {
  const { claims } = ejemplosFor(locale)[clave];
  return lugar === "llamada" ? claims : claims.map(({ speaker: _, ...c }) => c);
}

export const NUEVA: Claim = claim("otra-1", "yo", "respaldado", "Afirmación de ejemplo que llega después.", "Dato de ejemplo.", []);
