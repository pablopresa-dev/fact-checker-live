import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test, type TestContext } from "node:test";
import type { Claim } from "@fcl/shared";
import { groundClaim } from "./brief.ts";
import { config } from "./config.ts";
import { detectClaims, SENTENCE_NOTE, type DetectedClaim, type DetectInput } from "./detector.ts";
import { matchExpected } from "./eval/multiple.ts";
import { gemini } from "./gemini.ts";
import { Session } from "./session.ts";
import { addsTopic, couldBeSameClaim, isSameClaim, normalize, openReference, separateTopics, splitSentences } from "./text.ts";
import type { VerifyOutcome } from "./verify/index.ts";

// Simulated answers only: any real request fails the test instead of reaching the network.
globalThis.fetch = (() => Promise.reject(new Error("sin red en las pruebas"))) as typeof fetch;
config.apiKey ||= "clave-de-prueba";

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setImmediate(r));
};

const SAID = "Desde que llegó Trump, la economía solo empeoró y la situación de inmigración lo mismo.";
const ECONOMY = "La economía empeoró desde que llegó Trump.";
const IMMIGRATION = "La situación de inmigración empeoró desde que llegó Trump.";

const claim = (text: string, quote: string, extra: Partial<DetectedClaim> = {}): DetectedClaim =>
  ({ claim: text, quote, score: 0.7, kind: "hecho", ...extra });

/** A session whose detector answers what each text says, and whose checks wait until they are released. */
function play(t: TestContext, answers: Record<string, DetectedClaim[]>) {
  const cards = new Map<string, Claim>();
  const started: string[] = [];
  const release: (() => void)[] = [];
  const session = new Session((msg) => { if (msg.type === "claim") cards.set(msg.claim.id, structuredClone(msg.claim)); }, {
    detect: async ({ fresh }) => answers[fresh] ?? [],
    verify: async (input): Promise<VerifyOutcome> => {
      started.push(input.claim);
      await new Promise<void>((r) => release.push(r));
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  let seq = 0;
  return { started, release, cards: () => [...cards.values()], say: async (text: string) => {
    session.handle({ type: "text_input", seq: ++seq, text });
    await settle();
  } };
}

/** Two matters in the same frame: [earlier, later]. */
const parallel: [string, string][] = [
  ["La economía empeoró desde que Trump llegó al poder.", "La situación de inmigración empeoró desde que Trump llegó al poder."],
  ["La economía empeoró desde que Trump llegó al poder.", "La situación de la inmigración irregular empeoró desde que Trump llegó al poder."],
  ["Desde que llegó Trump, la economía empeoró.", IMMIGRATION],
  ["El precio de la luz subió en 2025.", "El precio del alquiler subió en 2025."],
  ["El precio de la luz subió en 2025.", "El precio del alquiler de vivienda nueva subió en 2025."],
  ["La oferta de vivienda nueva bajó en 2025.", "El precio de la vivienda bajó en 2025."],
  ["El PIB subió en 2025.", "La inflación subió en 2025."],
  ["El Ibex subió en 2025.", "La inflación subió en 2025."],
  ["Bajó el paro en 2025.", "Bajó la inversión pública extranjera en 2025."],
  ["El Gobierno ha subido la luz.", "El Gobierno ha subido el impuesto de sucesiones y donaciones."],
  ["El paro subió en España en 2025.", "El paro subió en Francia en 2025."],
];

test("two matters in the same frame are never one claim, in either order and even with a repeat hint", async (t) => {
  for (const [a, b] of parallel) {
    for (const [x, y] of [[a, b], [b, a]] as const) {
      assert.equal(isSameClaim(x, y), false, `${x} / ${y}`);
      assert.equal(couldBeSameClaim(x, y), false, `con pista: ${x} / ${y}`);
      const h = play(t, { [x]: [claim(x, x)], [y]: [claim(y, y, { repeatOf: 1 })] });
      await h.say(x);
      await h.say(y);
      assert.deepEqual(h.started, [x, y]);
      assert.ok(h.cards().every((c) => !c.repeats?.length));
    }
  }
});

test("the same matter in other words is still a repetition", () => {
  for (const [a, b] of [
    ["El paro bajó en 2025.", "La tasa de paro bajó en 2025."],
    ["La situación de la economía empeoró desde que llegó Trump.", "La economía empeoró desde la llegada de Trump."],
    ["El salario mínimo interprofesional subió en 2025.", "El SMI subió en 2025."],
    ["La inflación subió en 2025.", "El IPC subió en 2025."],
    ["El producto interior bruto subió en 2025.", "El PIB subió en 2025."],
  ] as const) {
    assert.equal(separateTopics(a, b), false, b);
    assert.ok(couldBeSameClaim(a, b), b);
    assert.ok(couldBeSameClaim(b, a), a);
  }
});

test("every claim of one sentence gets its card and its check at once, whatever the quote or the hint", async (t) => {
  const own = [claim(ECONOMY, "la economía solo empeoró"), claim(IMMIGRATION, "la situación de inmigración lo mismo")];
  const whole = [claim(ECONOMY, SAID), claim(IMMIGRATION, SAID)];
  for (const found of [own, whole]) {
    const h = play(t, { [SAID]: found });
    await h.say(SAID);
    // Neither check has finished: the second did not wait for the first.
    assert.deepEqual(h.started, [ECONOMY, IMMIGRATION]);
    assert.ok(h.cards().every((c) => c.status === "checking" && !c.repeats?.length && !c.hold));
    for (const r of h.release) r();
    await settle();
    assert.deepEqual(h.cards().map((c) => c.label), ["respaldado", "respaldado"]);
  }
});

test("five facts said in one breath are five cards", async (t) => {
  const said = "Con Sánchez subieron la luz, el gas, la gasolina, el aceite y los alquileres.";
  const five = ["La luz subió", "El gas subió", "La gasolina subió", "El aceite subió", "Los alquileres subieron"].map((c) => `${c} con Sánchez.`);
  const h = play(t, { [said]: five.map((c) => claim(c, said)) });
  await h.say(said);
  assert.deepEqual([...h.started].sort(), [...five].sort());
  assert.equal(h.cards().length, 5);
});

test("a second reading of the same words finds what the first one missed, and does not split what only drifted", async (t) => {
  const readings = [[claim(ECONOMY, SAID)], [claim(IMMIGRATION, SAID, { repeatOf: 1 })],
    [claim("La actividad económica empeoró desde que llegó Trump.", SAID)]];
  const started: string[] = [];
  const session = new Session(() => {}, {
    detect: async () => readings.shift() ?? [],
    verify: async (input) => {
      started.push(input.claim);
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  for (let seq = 1; seq <= 3; seq++) {
    session.handle({ type: "text_input", seq, text: SAID });
    await settle();
  }
  assert.deepEqual(started, [ECONOMY, IMMIGRATION]);
});

test("a later claim that adds a matter is checked; one that only leaves it out is a repetition", async (t) => {
  const both = "La economía y la inmigración empeoraron desde que llegó Trump.";
  assert.ok(addsTopic(ECONOMY, both));
  assert.ok(!addsTopic(both, ECONOMY));
  const h = play(t, { [ECONOMY]: [claim(ECONOMY, ECONOMY)], [both]: [claim(both, both, { repeatOf: 1 })] });
  await h.say(ECONOMY);
  await h.say(both);
  assert.deepEqual(h.started, [ECONOMY, both]);
  const back = play(t, { [ECONOMY]: [claim(ECONOMY, ECONOMY, { repeatOf: 1 })], [both]: [claim(both, both)] });
  await back.say(both);
  await back.say(ECONOMY);
  assert.deepEqual(back.started, [both]);
});

// ---------------------------------------------------------------- ellipsis

/** What was said, and the second claim as the detector should write it. */
const ellipses: [string, string][] = [
  [SAID, IMMIGRATION],
  [SAID, "Desde que llegó Trump, la situación de inmigración empeoró."],
  ["La economía empeoró cuando llegó Trump y la inmigración lo mismo.", "Desde Trump la inmigración empeoró."],
  ["Ni bajó el paro ni subió el empleo.", "No subió el empleo."],
  ["El paro bajó en España el año pasado, y Francia igual.", "En Francia bajó el paro el año pasado."],
  ["La luz subió y los alquileres también.", "Los alquileres subieron."],
  ["El paro no bajó y la inflación tampoco.", "La inflación no bajó."],
];

test("a resolved ellipsis is grounded in what was heard and does not wait", async (t) => {
  for (const [said, text] of ellipses) {
    assert.deepEqual(groundClaim(text, said, said, undefined, "2026-12-24"), { claim: text });
    assert.equal(openReference(text), false, text);
    t.mock.method(gemini().models, "generateContent", async () => ({ text: JSON.stringify({ frases: [{ n: 1, tipo: "hecho", afirmaciones: [
      { quote: said, claim: text, comprueba: "hecho", sujeto: "claro", reserva: "ninguna", repite: 0, corrige: 0, gate: "falsable", interes: "comprobar", score: 0.7, kind: "hecho" },
    ] }] }) }));
    const [d] = await detectClaims({ context: "", fresh: said });
    assert.deepEqual([d?.claim, d?.hold], [text, undefined]);
    t.mock.restoreAll();
  }
  assert.equal(groundClaim("En Alemania bajó el paro.", "bajó el paro en España", "bajó el paro en España", undefined, "2026-12-24").invented, "name");
});

test("an ellipsis left unresolved waits; the same words with their own verb do not", () => {
  for (const c of ["La inmigración lo mismo.", "El precio de la luz también.", "En Francia pasó lo mismo.", "La inflación tampoco."]) {
    assert.ok(openReference(c), c);
  }
  for (const c of ["Los hombres cobran lo mismo.", "La luz cuesta lo mismo que en 2020.", "El turismo creció también.",
    "El paro subió y la inflación también."]) {
    assert.ok(!openReference(c), c);
  }
});

// ---------------------------------------------------------------- the detector, over simulated answers

test("the detector returns every claim of each sentence and has room for them", async (t) => {
  const requests: { contents: string; config: { systemInstruction: string; maxOutputTokens: number } }[] = [];
  const row = (c: string, quote: string) => ({ claim: c, quote, gate: "falsable", reserva: "ninguna", sujeto: "claro", repite: 0, score: 0.7, kind: "hecho" });
  t.mock.method(gemini().models, "generateContent", async (params: unknown) => {
    requests.push(params as typeof requests[number]);
    return { text: JSON.stringify({ frases: [
      { n: 1, tipo: "hecho", afirmaciones: [row("El paro bajó.", "El paro bajó")] },
      { n: 2, tipo: "hecho", afirmaciones: ["luz", "leche", "fruta", "carne", "gasolina"].map((w) => row(`La ${w} subió.`, `la ${w}`)) },
    ] }) };
  });
  const input: DetectInput = { context: "", fresh: "El paro bajó. Subió la luz, la leche, la fruta, la carne y la gasolina." };
  const found = await detectClaims(input);
  assert.equal(found.length, 6);
  assert.ok(found.every((d) => !d.hold && d.score === 0.7));
  assert.match(requests[0]!.contents, /\[1\] El paro bajó\.\n\[2\] Subió la luz/);
  assert.equal(requests[0]!.config.maxOutputTokens, 4096);
  assert.doesNotMatch(requests[0]!.config.systemInstruction, /como mucho tres/);
});

test("short statements stay apart; fillers, answers and corrections stay with their sentence", () => {
  for (const [text, parts] of [
    ["El paro bajó. La inflación subió.", ["El paro bajó.", "La inflación subió."]],
    ["Claro. Bajó el paro. ¿No? Vale.", ["Claro. Bajó el paro. ¿No? Vale."]],
    ["¿Cuánto subió? Un tres por ciento.", ["¿Cuánto subió? Un tres por ciento."]],
    ["La ley es de 2018. No, de 2019. Subió el IPC.", ["La ley es de 2018. No, de 2019.", "Subió el IPC."]],
  ] as const) assert.deepEqual(splitSentences(text), parts);
});

// ---------------------------------------------------------------- the evaluation cases

const rows = readFileSync(new URL("../../../eval/detector.es.jsonl", import.meta.url), "utf8").trim().split(/\r?\n/)
  .map((l) => JSON.parse(l) as { text: string; context?: string; checkable: boolean; sintetico?: boolean; esperadas?: string[][] });

test("the sentence rules copy no synthetic case of the evaluation", () => {
  const prompt = normalize(SENTENCE_NOTE);
  for (const row of rows.filter((r) => r.sintetico)) {
    const words = normalize(`${row.context ?? ""} ${row.text}`).split(" ");
    for (let i = 0; i + 5 <= words.length; i++) {
      const piece = words.slice(i, i + 5).join(" ");
      assert.ok(!prompt.includes(piece), `«${piece}» is in the prompt`);
    }
  }
});

test("coverage counts one detected claim per expected fact", () => {
  assert.ok(rows.filter((r) => r.esperadas).every((r) => r.sintetico && r.checkable === r.esperadas!.length > 0));
  const expected = [["deuda", "aument"], ["deficit", "aument"]];
  assert.deepEqual(matchExpected(expected, ["El déficit aumentó.", "La deuda aumentó."]), { missing: [], extra: [] });
  assert.deepEqual(matchExpected(expected, ["La deuda y el déficit aumentaron."]).missing, [expected[1]]);
  assert.deepEqual(matchExpected([["paro"]], ["El paro bajó.", "Hizo sol."]).extra, ["Hizo sol."]);
  // The broad expectation gives its claim up to the one that has no other.
  assert.deepEqual(matchExpected([["paro"], ["paro", "juvenil"]], ["El paro juvenil bajó.", "El paro bajó."]).missing, []);
});
