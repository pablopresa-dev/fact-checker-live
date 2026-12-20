import type { Claim, Source } from "@fcl/shared";

/** Made-up claims about a made-up town, one per case. Their text says so, because it also reaches the exported report. */

const source = (n: number, extra: Partial<Source> = {}): Source => ({ title: `Fuente de ejemplo ${n}`, url: `https://example.com/fuente-${n}`, ...extra });

/** Shaped like Google's: its own styles, and links without a target. The words are invented. */
const suggestions = `<style>.container{align-items:center;border-radius:8px;display:flex;font-family:sans-serif;font-size:14px;line-height:20px;padding:8px 12px;background:#1f1f1f}.carousel{overflow:auto;white-space:nowrap}.chip{display:inline-block;border:1px solid #3c4043;border-radius:16px;color:#fff;margin:0 8px;padding:5px 16px;text-decoration:none}</style><div class="container"><div class="carousel"><a class="chip" href="https://example.com/?q=1">ejemplo: habitantes de Villaejemplo</a><a class="chip" href="https://example.com/?q=2">ejemplo: censo de Villaejemplo</a><a class="chip" href="https://example.com/?q=3">ejemplo: padrón de Villaejemplo por años</a></div></div>`;

let n = 0;
const claim = (text: string, extra: Partial<Claim>): Claim => {
  n++;
  return {
    id: `demo-${n}`,
    claim: `Ejemplo: ${text}`,
    quote: `frase de ejemplo número ${n}, tal como se oyó`,
    score: 0.9,
    kind: "cifra",
    status: "done",
    sources: [],
    trigger: "auto",
    surface: true,
    segSeq: n,
    speculative: false,
    timings: {},
    createdAt: Date.now() - (30 - n) * 60_000,
    ...extra,
  };
};

export const DEMO_CLAIMS: Claim[] = [
  claim("Villaejemplo tiene 9.000 habitantes.", {
    label: "contradicho",
    speaker: "llamada",
    correctedBy: "demo-2",
    summary: "El censo inventado de Villaejemplo cuenta 3.000 habitantes.",
    explanation: "Explicación de ejemplo.",
    sources: [source(1, { lean: "oficial", quote: "Villaejemplo cuenta con 3.000 habitantes.", stance: "contradice" }), source(2)],
    searchSuggestions: suggestions,
  }),
  claim("Villaejemplo tiene 3.000 habitantes.", {
    label: "respaldado",
    speaker: "llamada",
    corrects: "demo-1",
    summary: "Coincide con el censo inventado.",
    sources: [source(1, { lean: "oficial", quote: "Villaejemplo cuenta con 3.000 habitantes.", stance: "apoya" })],
  }),
  claim("el puente de Villaejemplo es el más largo de la comarca.", {
    label: "en_parte",
    speaker: "yo",
    attribution: "dudosa",
    doubtful: true,
    summary: "Lo es solo si no se cuentan los puentes de tren.",
    question: "¿Contáis también los puentes de tren?",
    sources: [
      source(3, { quote: "Es el puente de carretera más largo de la comarca.", stance: "matiza" }),
      source(4, { quote: "Un fragmento de ejemplo sin postura." }),
    ],
  }),
  claim("el tranvía de Villaejemplo abrió en 1950.", {
    label: "respaldado",
    speaker: "yo",
    from: "fast",
    passageGap: "buscador",
    summary: "La fuente de ejemplo da esa fecha.",
    sources: [source(5)],
    searchSuggestions: suggestions,
    second: {
      label: "contradicho",
      summary: "Otra fuente de ejemplo dice que abrió en 1960.",
      sources: [source(6, { quote: "Abrió en 1960.", stance: "contradice" })],
    },
    related: [source(7, { title: "Verificador de ejemplo" })],
  }),
  claim("el alcalde de Villaejemplo prometió tres piscinas.", {
    label: "sin_datos",
    speaker: "llamada",
    passageGap: "no_encontrado",
    question: "¿Cuándo y dónde lo prometió?",
  }),
  claim("el ayuntamiento de Villaejemplo atiende en el 600 11 22 33.", {
    label: "respaldado",
    speaker: "llamada",
    from: "fast",
    unconfirmed: "no_data",
    summary: "Y en correo@example.com, que tampoco existe.",
    sources: [source(8)],
  }),
  claim("la deuda de Villaejemplo se ha doblado.", {
    label: "en_parte",
    speaker: "llamada",
    from: "deep",
    deep: { status: "done", before: ["contradicho", "respaldado"] },
    summary: "Ha subido, pero menos del doble.",
    sources: [source(9)],
  }),
  claim("esa ley de Villaejemplo se aprobó por un voto.", {
    status: "candidate",
    hold: "referencia",
    speaker: "yo",
    note: "No está claro a qué ley se refiere.",
    question: "¿Qué ley es?",
  }),
  claim("Villaejemplo exporta más queso que nadie.", { status: "checking", speaker: "llamada" }),
  claim("la feria de Villaejemplo dura diez días.", { status: "error", speaker: "yo", note: "Error de ejemplo: no se pudo comprobar." }),
];
