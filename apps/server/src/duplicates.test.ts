import assert from "node:assert/strict";
import { test } from "node:test";
import type { Claim } from "@fcl/shared";
import type { DetectedClaim } from "./detector.ts";
import { Session } from "./session.ts";
import { couldBeSameClaim, coveringClaim, differentFacts, isSameClaim } from "./text.ts";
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
