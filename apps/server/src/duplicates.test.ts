import assert from "node:assert/strict";
import { test } from "node:test";
import type { Claim } from "@fcl/shared";
import type { DetectedClaim } from "./detector.ts";
import { Session } from "./session.ts";
import { couldBeSameClaim, coveringClaim, differentFacts, isNearRepeat, isSameClaim, oppositeQuotes } from "./text.ts";
import type { VerifyOutcome } from "./verify/index.ts";

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 1));
};

/**
 * Plays sentences through a Session whose detector returns each sentence as its own claim (or what `detected` says)
 * and whose verifier answers at once. Returns how many checks were paid for and the cards shown.
 */
async function play(sentences: string[], detected?: (text: string, turn: number) => Partial<DetectedClaim>) {
  const cards = new Map<string, Claim>();
  const checked: string[] = [];
  let turn = 0;
  const session = new Session((msg) => { if (msg.type === "claim") cards.set(msg.claim.id, msg.claim); }, {
    detect: async ({ fresh }) => [{ quote: fresh, claim: fresh, kind: "cifra", score: 0.9, ...detected?.(fresh, turn++) }],
    verify: async ({ claim }): Promise<VerifyOutcome> => {
      checked.push(claim);
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  try {
    session.handle({ type: "hello", mode: "auto" });
    for (const [seq, text] of sentences.entries()) {
      session.handle({ type: "text_input", seq, text });
      await settle();
    }
    return { checked, cards: [...cards.values()] };
  } finally {
    session.close();
  }
}

/** Pairs that share most words but state different facts: neither may inherit the other's verdict. */
const changed: [string, string, string][] = [
  ["place", "El paro bajó un 4% en Barcelona.", "El paro bajó un 4% en Valencia."],
  ["month", "El paro bajó un 4% en enero.", "El paro bajó un 4% en febrero."],
  ["year", "El paro bajó un 4% en 2024.", "El paro bajó un 4% en 2025."],
  ["currency", "La deuda del club es de 300 millones de euros.", "La deuda del club es de 300 millones de dólares."],
  ["subject", "El precio del alquiler subió un 10% el último año.", "El precio del gas subió un 10% el último año."],
  // The same kinds of change, in sentences of their own.
  ["place 2", "La matrícula universitaria subió un 6% en Sevilla.", "La matrícula universitaria subió un 6% en Bilbao."],
  ["month 2", "Las exportaciones de aceite crecieron un 12% en marzo.", "Las exportaciones de aceite crecieron un 12% en octubre."],
  ["year 2", "España recibió 85 millones de turistas en 2023.", "España recibió 85 millones de turistas en 2019."],
  ["magnitude", "La reforma del estadio costó 40 millones de euros.", "La reforma del estadio costó 40 mil euros."],
  ["percent or points", "La inflación subió un 3% en verano.", "La inflación subió 3 puntos en verano."],
  ["subject 2", "El consumo de agua bajó un 8% en Murcia.", "El consumo de luz bajó un 8% en Murcia."],
  ["subgroup", "El paro bajó un 4% el último trimestre.", "El paro juvenil bajó un 4% el último trimestre."],
  ["place added", "El paro bajó un 4% el último trimestre.", "El paro bajó un 4% en Valencia el último trimestre."],
  ["direction", "Las ventas de coches cayeron un 9% este año.", "Las ventas de coches aumentaron un 9% este año."],
  ["figure and concept", "El hospital tiene 300 camas.", "El hospital tiene 300 médicos."],
];
/** Without a hint, two swapped words are enough to keep claims apart. A detector that saw a repeat is trusted with two. */
const changedWords: [string, string, string][] = [
  ["quantifier", "El partido votó en contra de la subida del salario mínimo en cuatro ocasiones.", "El partido se ha posicionado siempre en contra de la subida del salario mínimo."],
];

const germany = "En Alemania se trabajan más horas que en España.";
const spain = "En España se trabajan más horas que en Alemania.";

test("una réplica contraria no hereda la tarjeta, ni con la misma cita o una pista de repetición", () => {
  const pairs = [
    [germany, spain],
    [spain, "En España se trabajan menos horas que en Alemania."],
    ["El tren de Vigo tarda menos que el tren de Lugo.", "El tren de Lugo tarda menos que el tren de Vigo."],
    ["El AVE llega antes que el Alvia.", "El Alvia llega antes que el AVE."],
    ["Llega antes el tren de Málaga que el de Cádiz.", "Llega antes el tren de Cádiz que el de Málaga."],
    ["Produce más Italia que España.", "Produce más España que Italia."],
    ["El tren A sale después que el tren B.", "El tren B sale después que el tren A."],
    ["El precio del gas es mayor que el de la luz.", "El precio de la luz es mayor que el del gas."],
    ["El alquiler es menor en León que en Burgos.", "El alquiler es menor en Burgos que en León."],
    ["El café cuesta un 20 % más que el té en 2025.", "El té cuesta un 20 % más que el café en 2025."],
    ["España defiende mejor que Italia.", "Italia defiende mejor que España."],
    ["El Betis juega peor que el Sevilla.", "El Sevilla juega peor que el Betis."],
    ["Ana va por delante de Eva.", "Eva va por delante de Ana."],
    ["El Madrid va por delante del Barça.", "El Barça va por delante del Madrid."],
    ["Francia supera a Portugal en puntos.", "Portugal supera a Francia en puntos."],
    ["El Sevilla gana al Betis.", "El Betis gana al Sevilla."],
    ["Ana gana a Eva.", "Eva gana a Ana."],
    ["El tren sale antes que el autobús.", "El tren sale después que el autobús."],
    ["El precio del gas es mayor que el del carbón.", "El precio del gas es menor que el del carbón."],
    ["El equipo local juega mejor que el visitante.", "El equipo local juega peor que el visitante."],
  ] as const;
  for (const [a, b] of pairs) {
    assert.ok(oppositeQuotes(a, b), b);
    for (const sameQuote of [false, true]) {
      assert.equal(isSameClaim(a, b, sameQuote), false, b);
      assert.equal(couldBeSameClaim(a, b, sameQuote), false, b);
    }
    assert.equal(isNearRepeat(a, b), false, b);
    assert.equal(coveringClaim(b, b, [{ claim: a, quote: a }]), undefined, b);
  }
});

test("cambiar el orden de las palabras o invertir a la vez los términos y el sentido mantiene la comparación", () => {
  const pairs = [
    [spain, "Se trabajan más horas en España que en Alemania."],
    [spain, "En Alemania se trabajan menos horas que en España."],
    ["El tren de Vigo tarda menos que el de Lugo.", "El tren de Lugo tarda más que el de Vigo."],
    ["El AVE llega antes que el Alvia.", "El Alvia llega después que el AVE."],
    ["El gas es más caro que la luz.", "La luz es menos cara que el gas."],
    ["El precio del café es mayor que el del té.", "El precio del té es menor que el del café."],
    ["España juega mejor que Italia.", "Italia juega peor que España."],
    ["Ana es mejor que Eva.", "Eva es peor que Ana."],
    ["El Madrid va por delante del Barça.", "Va el Madrid por delante del Barça."],
    ["Francia supera a Portugal en puntos.", "En puntos Francia supera a Portugal."],
    ["En la final Ana gana a Eva.", "Ana gana a Eva en la final."],
  ] as const;
  for (const [a, b] of pairs) {
    assert.equal(oppositeQuotes(a, b), false, b);
    assert.ok(isSameClaim(a, b), b);
    assert.ok(couldBeSameClaim(b, a), b);
  }
});

test("al invertir el sentido también importan la base del porcentaje y lo que se mide", () => {
  const a = "El gas cuesta un 20 % más que la luz.";
  const b = "La luz cuesta un 20 % menos que el gas.";
  assert.equal(isSameClaim(a, b), false);
  assert.equal(coveringClaim(b, b, [{ claim: a, quote: a }]), undefined);
  assert.equal(couldBeSameClaim(spain, "En Alemania se trabajan menos días que en España."), false);
});

test("la sesión comprueba la réplica en su propia tarjeta aunque el detector la marque como repetida", async () => {
  for (const reply of [{}, { repeatOf: 1 }, { repeatOf: 1, claim: germany }]) {
    const { checked, cards } = await play([germany, spain], (_, turn) => turn ? reply : {});
    assert.equal(checked.length, 2);
    assert.deepEqual(cards.map((c) => c.quote), [germany, spain]);
    assert.ok(cards.every((c) => !c.repeats?.length));
  }
});

test("a claim that changes place, time, subject, subgroup, magnitude, unit or direction is checked on its own", async () => {
  for (const [what, first, second] of [...changed, ...changedWords]) {
    const { checked, cards } = await play([first, second]);
    assert.equal(checked.length, 2, what);
    assert.equal(cards.length, 2, what);
    assert.ok(cards.every((c) => !c.repeats?.length), what);
  }
});

test("a detector's repeat hint cannot carry a verdict over a changed fact", async () => {
  for (const [what, first, second] of changed) {
    const { checked } = await play([first, second], (_, turn) => ({ repeatOf: turn ? 1 : undefined }));
    assert.equal(checked.length, 2, what);
  }
});

test("a combined claim folds only when every part repeats a fact already heard", async () => {
  const heard = ["El precio del diésel ha subido un 52%.", "El precio de la luz en los hogares ha subido un 13%."];
  const same = await play([...heard, "El precio del diésel ha subido un 52% y el precio de la luz en los hogares un 13%."]);
  assert.equal(same.checked.length, 2);

  const otherSecond = await play([...heard, "El precio del diésel ha subido un 52% y el del gas un 13%."]);
  assert.equal(otherSecond.checked.length, 3, "gas for luz");

  const newRatio = await play([
    "El Gobierno anunció un recorte del gasto de 112.000 millones de euros.",
    "El recorte del gasto de 112.000 millones de euros es 11 veces mayor que el de 2012.",
  ]);
  assert.equal(newRatio.checked.length, 2, "a new number beside a known figure is a new fact");

  const swapped = await play(["El hospital tiene 300 camas.", "El hospital tiene 120 médicos.", "El hospital tiene 120 camas y 300 médicos."]);
  assert.equal(swapped.checked.length, 3, "the figures are bound to other things");

  const mixed = await play([
    "La presión fiscal en España ha subido el 2,9%.",
    "La presión fiscal en la Unión Europea ha bajado el 0,9%.",
    "La presión fiscal en España ha subido el 2,9% mientras en la Unión Europea bajaba el 0,9%.",
  ]);
  assert.equal(mixed.checked.length, 2, "each part keeps its own direction");

  const otherPlace = await play([
    "La presión fiscal en España ha subido el 2,9%.",
    "La presión fiscal en Francia ha bajado el 0,9%.",
    "La presión fiscal en España ha subido el 2,9% mientras en Italia bajaba el 0,9%.",
  ]);
  assert.equal(otherPlace.checked.length, 3, "Italia for Francia");
});

test("a previously checked compound covers either part, with each figure tied to its place and subject", async () => {
  const claim = "Hubo 46 muertos en Adamuz y 69 muertos en Urda";
  const previous = { claim, quote: claim };
  const parts = ["Hubo 46 muertos en Adamuz", "Hubo 69 muertos en Urda"];
  for (const part of parts) assert.equal(coveringClaim(part, part, [previous]), previous);
  const { checked, cards } = await play([claim, ...parts]);
  assert.deepEqual(checked, [claim]);
  assert.equal(cards.length, 1);
  for (const part of ["Hubo 46 muertos en Urda", "Hubo 69 heridos en Urda", "No hubo 46 muertos en Adamuz",
    "Hubo 46 mil muertos en Adamuz", "Hubo 69 muertos en Urda en 2025", claim + " y 46 heridos en Ferrol"]) {
    assert.equal(coveringClaim(part, part, [previous]), undefined, part);
  }
  const house = "La casa tiene una terraza de 200 m² y un garaje de 40 m²";
  const other = "La casa tiene una vivienda de 200 m²";
  assert.equal(coveringClaim(other, other, [{ claim: house, quote: house }]), undefined);
  assert.equal((await play([house, other])).checked.length, 2);
});

test("identical normalized rewrites tolerate extra quote numbers but never a denial or an opposite trend", async () => {
  const claim = "El empleo subió a 6.027.000 personas.";
  const first = "El empleo ha subido a 6 millones 27.000 personas desde 2020.";
  for (const repeatOf of [undefined, 1]) {
    const rewrite = (_: string, turn: number) => ({ claim: turn ? claim.toUpperCase() : claim, repeatOf: turn ? repeatOf : undefined });
    const same = await play([first, "El empleo ha subido a 6.027.000 personas."], rewrite);
    assert.equal(same.checked.length, 1);
    for (const verb of ["no ha subido", "ha bajado"]) {
      const other = await play([first, first.replace("ha subido", verb)], rewrite);
      assert.equal(other.checked.length, 2, verb);
    }
  }
});

test("a real repetition still goes on the earlier card and is not paid for again", async () => {
  const restated: [string, string, string][] = [
    ["number as a word", "En sus últimos cuatro años de mandato en Galicia hizo solo 16 viviendas protegidas.",
      "Alberto Núñez Feijóo hizo solo 16 viviendas protegidas en sus últimos 4 años de mandato en Galicia."],
    ["order and verb", "El PIB subió un 3,5% en 2025.", "En 2025 el PIB creció un 3,5%."],
    ["reordered", "La tasa de paro en España es del 11,4%.", "En España la tasa de paro es del 11.4 por ciento."],
  ];
  for (const [what, first, second] of restated) {
    const { checked, cards } = await play([first, second]);
    assert.equal(checked.length, 1, what);
    assert.equal(cards.length, 1, what);
  }
  const hinted = await play(
    ["Sánchez tardó 25 días en convocar el Consejo de Seguridad Nacional.", "El Consejo de Seguridad Nacional se convocó tras veintitantos días."],
    (_, turn) => ({ repeatOf: turn ? 1 : undefined }),
  );
  assert.equal(hinted.checked.length, 1, "a paraphrase the detector recognized");
});

test("the same speech heard twice is one fact even if the claim's wording drifts", async () => {
  const quote = "el precio del alquiler ha subido un diez por ciento este año";
  const { checked } = await play([quote, quote], (_, turn) => ({
    quote,
    claim: turn ? "El precio del alquiler aumentó un 10% este año." : "El precio del alquiler subió un 10% este año.",
  }));
  assert.equal(checked.length, 1);
});

test("the dedupe helpers agree on what is a different fact", () => {
  for (const [what, a, b] of [...changed, ...changedWords]) {
    assert.ok(differentFacts(a, b), what);
    assert.equal(isSameClaim(a, b), false, what);
    assert.equal(coveringClaim(b, b, [{ claim: a, quote: a }]), undefined, what);
    if (!changedWords.some(([w]) => w === what)) assert.equal(couldBeSameClaim(a, b), false, what);
  }
  assert.equal(differentFacts("El paro bajó un 4% en 2025.", "En 2025 el paro cayó un 4%."), false);
  assert.equal(differentFacts("Se recortarán 112.000 millones", "Se recortarán 112.000 millones de euros"), false);
});
