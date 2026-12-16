import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../config.ts";
import { verifyDeep } from "./deep.ts";
import { fastInstructions } from "./fast.ts";
import { answer, fakeNetwork, geminiBody, json, later, sse, withConfig } from "./fakes.ts";
import { verifierInstructions } from "./google.ts";
import { verify, type VerifyInput, type VerifyOutcome, type VerifyPartial } from "./index.ts";
import { settleVerdict, UNDATED_BASE_SUMMARY, undatedBase } from "./summary-checks.ts";

type T = Parameters<typeof fakeNetwork>[0];
type Says = NonNullable<Parameters<typeof answer>[0]>;
const asInput = (claim: string, over: Partial<VerifyInput> = {}): VerifyInput => ({ claim, quote: claim, today: "2026-12-15", ...over });

// Controls on purpose far from any debate: libraries, clubs, buses, farms.
const LIBRARY = asInput("He duplicado los socios de la biblioteca. Me la dejaron con 4.000 socios");
const LIBRARY_LOOSE: Says = { summary: "La directora recibió la biblioteca con unos 4.000 socios y en 2025 superaba los 8.000." };
const LIBRARY_DATED: Says = { summary: "La biblioteca tenía 4.000 socios en mayo de 2021, al relevo, y 8.100 en 2025." };

const five = (over: Says) => answer(over).split("\n").slice(0, 5).join("\n");
const reply = (text: string, extra = {}) => json(geminiBody({ text, cites: ["ine.es"], finish: "STOP" }, extra));

async function usual(t: T, input: VerifyInput, over: Says) {
  t.mock.restoreAll();
  const calls = fakeNetwork(t, { gemini: () => reply(answer(over)) });
  withConfig(t, { verifyFast: false, verifyStream: false });
  return { calls, result: await verify(input) };
}

async function lanes(t: T, input: VerifyInput, fast: { says: Says; ms: number }, usual: { says: Says; ms: number }) {
  t.mock.restoreAll();
  const calls = fakeNetwork(t, {
    gemini: (url, init) => url.includes(config.fastModel)
      ? later(fast.ms, () => reply(five(fast.says)), init?.signal)
      : later(usual.ms, () => reply(answer(usual.says)), init?.signal),
  });
  withConfig(t, { verifyFast: true, verifyStream: false });
  const early: VerifyOutcome[] = [];
  return { calls, early, result: await verify(input, undefined, { onFirst: (r) => early.push(r) }) };
}

async function deep(t: T, input: VerifyInput, over: Says) {
  t.mock.restoreAll();
  fakeNetwork(t, {
    gemini: () => reply(answer(over), { urlContextMetadata: { urlMetadata: [{ retrievedUrl: "https://www.ine.es/x", urlRetrievalStatus: "URL_RETRIEVAL_STATUS_SUCCESS" }] } }),
  });
  withConfig(t, { verifyDeep: true });
  return verifyDeep(input);
}

test("a growth from an undated starting figure is not confirmed in the usual check nor in «Profundizar»", async (t) => {
  const { calls, result } = await usual(t, LIBRARY, LIBRARY_LOOSE);
  assert.deepEqual([result.label, result.summary, result.doubtful], ["sin_datos", UNDATED_BASE_SUMMARY, true]);
  assert.equal(calls.length, 1);
  assert.equal((await deep(t, LIBRARY, LIBRARY_LOOSE)).label, "sin_datos");
  assert.equal((await usual(t, LIBRARY, LIBRARY_DATED)).result.label, "respaldado");
});

test("fast lane: it cannot win with an undated base, and a dated one wins as before", async (t) => {
  const waited = await lanes(t, LIBRARY, { says: LIBRARY_LOOSE, ms: 0 }, { says: LIBRARY_DATED, ms: 50 });
  assert.deepEqual([waited.early.length, waited.result.label, waited.result.from], [0, "respaldado", undefined]);
  const won = await lanes(t, LIBRARY, { says: LIBRARY_DATED, ms: 0 }, { says: LIBRARY_DATED, ms: 50 });
  assert.deepEqual([won.early[0]!.from, won.result.label, won.calls.length], ["fast", "respaldado", 2]);
});

test("a disagreement between lanes is still reported in both orders, and the correction is no other verdict", async (t) => {
  const no: Says = { verdict: "falso", core: "falso", summary: "La biblioteca tenía 7.000 socios en mayo de 2021." };
  const fastFirst = await lanes(t, LIBRARY, { says: no, ms: 0 }, { says: LIBRARY_DATED, ms: 50 });
  assert.deepEqual([fastFirst.result.from, fastFirst.result.label, fastFirst.result.second?.label], ["fast", "contradicho", "respaldado"]);
  const usualFirst = await lanes(t, LIBRARY, { says: no, ms: 50 }, { says: LIBRARY_DATED, ms: 0 });
  assert.deepEqual([usualFirst.result.from, usualFirst.result.label, usualFirst.result.second?.label], [undefined, "respaldado", "contradicho"]);
  const corrected = await lanes(t, LIBRARY, { says: no, ms: 0 }, { says: LIBRARY_LOOSE, ms: 50 });
  assert.deepEqual([corrected.result.label, corrected.result.second, corrected.result.unconfirmed], ["contradicho", undefined, "no_data"]);
});

test("a streamed headline already carries the correction", async (t) => {
  for (const [input, over, label] of [[LIBRARY, LIBRARY_LOOSE, "sin_datos"], [LIBRARY, LIBRARY_DATED, "respaldado"]] as const) {
    t.mock.restoreAll();
    const lines = answer(over).split("\n");
    fakeNetwork(t, {
      gemini: () => sse([{ text: `${lines.slice(0, 5).join("\n")}\n`, cites: ["ine.es"] }, { text: lines.slice(5).join("\n"), finish: "STOP" }]),
    });
    withConfig(t, { verifyFast: false, verifyStream: true });
    const seen: VerifyPartial[] = [];
    const result = await verify(input, undefined, { onPartial: (p) => seen.push(p) });
    assert.deepEqual(seen.filter((p) => p.kind === "headline"), [{ kind: "headline", label, summary: result.summary }]);
    assert.equal(result.label, label);
  }
});

const FUND = "Recibí el fondo con 5.000 millones y lo he triplicado";
const undated = (claim: string, summary: string, explanation?: string, quote = claim) => undatedBase({ claim, quote, today: "2026-12-15" }, summary, explanation);

test("undated base: the figure handed over must be placed in time", () => {
  const loose = "El club tenía 5.000 socios y en 2026 supera los 15.000.";
  assert.equal(undated("He multiplicado por tres los socios. Me lo dejaron en cinco mil", loose), true);
  assert.equal(undated("Heredé un club de 5.000 socios y lo he triplicado", loose), true);
  assert.equal(undated("El club ha triplicado sus socios", loose, undefined, "Cuando llegué había 5.000 socios, lo he triplicado"), true);
  for (const summary of [
    "El fondo ha pasado de unos 5.043 a más de 15.000 millones de euros.",
    "Recibió el fondo con 5.000 millones y en 2026 superaba los 15.000 millones.",
    // The date is the final figure's, wherever it is written.
    "En 2026 el fondo supera los 15.000 millones, frente a los 5.000 millones que recibió.",
    "El fondo supera los 15.000 millones en 2026 frente a los 5.000 que recibió.",
    "En 2026, tras recibirlo con 5.000 millones, el fondo supera los 15.000 millones.",
    "En 2026 el fondo, recibido con 5.000 millones, supera los 15.000 millones.",
    "En 2026 el fondo ha pasado de 5.000 a 15.000 millones.",
    "Al cierre de 2026 superaba los 15.000 millones; lo recibió con 5.000.",
    // A closing of something is no date.
    "El fondo tenía 5.000 millones y al cierre alcanza los 15.000.",
    "El fondo tenía 5.000 millones, frente a 15.000 al cerrar el ejercicio.",
  ]) assert.equal(undated(FUND, summary), true, summary);
});

test("undated base: a figure placed in time keeps its verdict, in the summary or in the explanation", () => {
  for (const summary of [
    "El fondo pasó de 5.000 millones en junio de 2018 a más de 15.000 millones en 2026.",
    "En junio de 2018 el fondo tenía 5.000 millones y hoy supera los 15.000.",
    "En junio de 2018, el fondo tenía 5.000 millones; en 2026, 15.000 millones.",
    "El fondo tenía 4.980 millones (mayo de 2018) y ahora 15.000 millones.",
    "El fondo supera los 15.000 millones, frente a los 5.000 millones de junio de 2018.",
    "En 2018 el fondo, que tenía 5.000 millones, empezó a crecer y en 2026 supera los 15.000.",
    "Entre 2018 y 2026 el fondo pasó de 5.000 a 15.000 millones.",
    "Desde 2018 el fondo ha pasado de 5.000 a 15.000 millones.",
    "El día que tomó posesión había 5.000 millones, frente a 15.000 al cerrar el ejercicio.",
    "Al llegar al cargo, el fondo tenía 5.000 millones y en 2026 supera los 15.000.",
    "El fondo tenía 5.000 millones al cierre del anterior mandato y ahora 15.000.",
    "En 2026 tiene 15.000 millones; al principio, 5.000.",
    "El fondo se ha triplicado.",
    "El fondo supera los 15.000 millones.",
  ]) assert.equal(undated(FUND, summary), false, summary);
  const loose = "Recibió el fondo con 5.000 millones y en 2026 superaba los 15.000 millones.";
  assert.equal(undated(FUND, loose, "En junio de 2018 había 5.012 millones; en 2026 hay 15.100."), false);
  assert.equal(undated(FUND, loose, "Las cifras de 2026 coinciden con el triple de lo recibido."), true);
  assert.equal(undated(FUND, loose, "En 2026 superó los 15.000 millones, frente a los 5.000 recibidos."), true);
});

const FLEET = "He duplicado la flota. Me la dejaron en 40 autobuses";

test("undated base: the last period of whoever left it places the figure", () => {
  for (const summary of [
    "El anterior equipo dejó 40 autobuses en su último año y ahora hay 82.",
    "El anterior equipo, en su último año, dejó 40 autobuses; ahora hay 82.",
    "En su último mes, el equipo saliente tenía 40 autobuses y ahora hay 82.",
    "Dejaron 40 autobuses en su último ejercicio, frente a los 82 actuales.",
    "Dejaron 40 autobuses, en su último ejercicio, y ahora son 82.",
    "Había 40 autobuses en el último ejercicio del equipo anterior y ahora 82.",
    "La anterior dirección dejó 40 autobuses al cierre de su último curso y ahora hay 82.",
    "El anterior equipo dejó 40 autobuses en el último ejercicio y ahora hay 82.",
    "Dejaron 40 autobuses al cierre del último ejercicio y ahora hay 82.",
    "Dejaron 40 autobuses al marcharse y ahora hay 82.",
  ]) assert.equal(undated(FLEET, summary), false, summary);
  for (const summary of [
    // The period is the final figure's, or nobody's.
    "El anterior equipo dejó 40 autobuses y en el último año hay 82.",
    "El anterior equipo dejó 40 autobuses y el actual, en su último año, tiene 82.",
    "En su último año tiene 82 autobuses, frente a los 40 que dejó el anterior equipo.",
    "En el último año la flota pasó de los 40 autobuses que dejó el anterior equipo a 82.",
    "Los 40 autobuses que dejó el anterior equipo pasan en su último año a 82.",
    "Los 40 autobuses que dejó el anterior equipo son 82 en su último año.",
    "En su último año, tras recibir 40 autobuses del anterior equipo, tiene 82.",
    "Dejaron 40 autobuses y al cierre del último ejercicio hay 82.",
    "El anterior equipo dejó 40 autobuses y ahora hay 82.",
  ]) assert.equal(undated(FLEET, summary), true, summary);
});

test("undated base: only for something that grew after it was handed over", () => {
  for (const [claim, summary] of [
    ["El equipo recibió un lote con 50 mantas y envió el doble", "Se recibieron 50 mantas y mandaron 100 ese mismo día."],
    ["He recibido un premio de 30 euros y el doble de mi abuela", "Recibió 30 euros de premio y 60 de su abuela."],
    ["Recibí un premio de 30 euros y mi sueldo lo he duplicado", "Recibió 30 euros de premio y el sueldo pasó a 2.500."],
    ["He duplicado la plantilla. El almacén me lo dejaron en 5.000 euros", "El almacén costó 5.000 euros y la plantilla cuesta 90.000."],
    ["Recibí el fondo con 5.000 millones y no lo he triplicado", "El fondo tenía 5.000 millones y ahora 9.000."],
    ["El alquiler se ha duplicado desde 2015", "El alquiler medio pasó de 500 a 1.000 euros."],
    ["La cosecha es el doble que la del año pasado", "La cosecha sube de 200 a 410 toneladas."],
    ["El hospital recibió el doble de pacientes", "El hospital recibió 2.000 pacientes, frente a 1.000."],
    ["La fábrica recibió pedidos de 500 millones, el doble que antes", "Recibió pedidos de 500 millones, frente a 250."],
    ["Recibí un almacén con 5.000 millones de piezas y lo he duplicado", "Tenía 5.000 millones de piezas y emplea a 20.000 personas."],
    ["Me dejaron el club con 5.000 socios", "El club tenía 5.000 socios y en 2026 supera los 15.000."],
    // Credited to somebody, but the claim gives no starting figure: left to the model.
    ["La gerente actual ha multiplicado por tres los socios", "El club ha pasado de unos 5.000 socios a más de 15.000."],
  ] as const) assert.equal(undated(claim, summary), false, `${claim} => ${summary}`);
  const loose = "El fondo tenía 5.000 millones y en 2026 supera los 15.000 millones.";
  assert.equal(settleVerdict({ claim: FUND }, { label: "respaldado", summary: loose }).label, "sin_datos");
  for (const label of ["contradicho", "en_parte", "sin_datos"] as const) assert.equal(settleVerdict({ claim: FUND }, { label, summary: loose }).label, label);
  assert.equal(settleVerdict({ claim: FUND, about: "dicho" }, { label: "respaldado", summary: loose }).label, "respaldado");
});

test("a correction only ever takes a «verdadero» away", () => {
  const part = { label: "en_parte", summary: "Astoria lidera el crecimiento entre las capitales, pero no entre todas las ciudades del país." } as const;
  assert.deepEqual(settleVerdict({ claim: "Astoria es la que más crece de todo el país" }, part), { ...part, changed: false });
});

test("a date that only the explanation gives saves the verdict, also in a stream", async (t) => {
  const says: Says = { ...LIBRARY_LOOSE, explanation: "En mayo de 2021 tenía 4.010 socios; en 2025, 8.100." };
  assert.equal((await usual(t, LIBRARY, says)).result.label, "respaldado");
  assert.equal((await deep(t, LIBRARY, says)).label, "respaldado");
  const stream = async (explanation: string, cut: boolean) => {
    t.mock.restoreAll();
    const lines = answer({ ...says, explanation }).split("\n").map((l) => `${l}\n`);
    const calls = fakeNetwork(t, {
      gemini: () => sse([{ text: lines.slice(0, 5).join(""), cites: ["ine.es"] }, cut ? { text: "EXPLICACION: En mayo de" } : { text: lines.slice(5).join(""), finish: "STOP" }], { break: cut, gapMs: 5 }),
    });
    withConfig(t, { verifyFast: false, verifyStream: true });
    const seen: VerifyPartial[] = [];
    const result = await verify(LIBRARY, undefined, { onPartial: (p) => seen.push(p) });
    assert.deepEqual(seen.filter((p) => p.kind === "headline"), [{ kind: "headline", label: result.label, summary: result.summary }]);
    assert.equal(calls.length, 1, "holding the headline never asks again");
    return result.label;
  };
  assert.equal(await stream(says.explanation!, false), "respaldado");
  assert.equal(await stream("Las dos cifras encajan.", false), "sin_datos");
  assert.equal(await stream(says.explanation!, true), "sin_datos");
});

test("both prompts ask for the same terms of comparison, and the short one keeps its format", () => {
  for (const text of [verifierInstructions(), fastInstructions()]) {
    assert.match(text, /coteja indicador, unidad, denominador, ámbito y periodo, y la cifra inicial y la final/);
    assert.match(text, /ponlo fechado en el RESUMEN/);
    assert.match(text, /Si es un dato actual o comparativo, busca los datos oficiales/);
    assert.match(text, /Nunca compruebes esa propuesta contra la normativa actual para declararla falsa/);
    assert.match(text, /aunque la cita no diga de cuánto partía/);
    assert.match(text, /Núcleo:[^\n]*«el que más» de un ámbito/);
    assert.doesNotMatch(text, /Detalles:[^\n]*base de comparación/);
    assert.match(text, /liderar solo una parte no basta/);
    assert.match(text, /solo tengas el dato de una parte del ámbito, no es una contradicción/);
    assert.doesNotMatch(text, /lleva un extremo más lejos/, "the old rule called a denied «el que más» debatable");
  }
  assert.doesNotMatch(fastInstructions(), /EXPLICACION|CONTRASTE|siete|En la explicación/);
  // Input tokens are time too: the rules replaced others instead of piling up.
  assert.ok(verifierInstructions().length <= 8200, String(verifierInstructions().length));
});
