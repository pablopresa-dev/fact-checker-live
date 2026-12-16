import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Claim } from "@fcl/shared";
import { Session } from "./session.ts";
import { differentFacts, isNearRepeat, isSameClaim } from "./text.ts";

const ANYONE = "El consejero llamó garrapatas a alguien.";
const TEACHERS = "El consejero llamó garrapatas a los maestros.";

/** The same idea: [earlier, later]. */
const same: [string, string][] = [
  [ANYONE, TEACHERS],
  [TEACHERS, ANYONE],
  [TEACHERS, "Llamó garrapatas a los maestros."],
  [TEACHERS, "El consejero dijo que los maestros son garrapatas."],
  ["Llamaron garrapatas a alguien.", "Llamaron garrapatas a los maestros."],
  ["El alcalde cerró la biblioteca del barrio.", "Alguien cerró la biblioteca del barrio."],
];

/** Alike, but each states something of its own. */
const different: [string, string][] = [
  ["El consejero llamó garrapatas a los médicos.", TEACHERS],
  [TEACHERS, "La alcaldesa llamó garrapatas a los maestros."],
  [ANYONE, "El consejero no llamó garrapatas a nadie."],
  [TEACHERS, "El consejero negó que llamara garrapatas a los maestros."],
  ["El alcalde votó a favor de la ley de vivienda.", "El alcalde votó en contra de la ley de vivienda."],
  ["El ministro visitó Ceuta con su equipo.", "El ministro visitó Melilla con su equipo."],
  ["El Gobierno abrió el hospital comarcal.", "El Gobierno cerró el hospital comarcal."],
  ["Marta Gil dijo que el puente está cerrado.", "El puente está cerrado."],
  ["Marta Gil dijo que el puente está cerrado.", "Luis Mora dijo que el puente está cerrado."],
  ["El paro juvenil sube en verano.", "El paro sube en verano."],
  // Who did it is the news: it cannot take the verdict of "alguien".
  ["Alguien robó dinero del ayuntamiento.", "El alcalde robó dinero del ayuntamiento."],
];

test("one idea repeated is recognized; claims with something of their own are not joined", () => {
  for (const [a, b] of same) assert.ok(isNearRepeat(a, b), `${a} / ${b}`);
  for (const [a, b] of different) {
    assert.equal(isNearRepeat(a, b), false, `near: ${a} / ${b}`);
    assert.equal(isSameClaim(a, b), false, `same: ${a} / ${b}`);
  }
  assert.equal(isNearRepeat("El banco prestó dinero a alguien.", "El banco prestó dinero a Marta Gil."), false, "a name is news");
  assert.equal(isNearRepeat("El consejero insultó a 3 maestros.", "El consejero insultó a alguien."), false, "figures have their own rules");
  assert.ok(differentFacts("Votó a favor de la ley.", "Votó en contra de la ley."));
});

function play(t: TestContext) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const cards = new Map<string, Claim>();
  const checked: string[] = [];
  const session = new Session((msg) => { if (msg.type === "claim") cards.set(msg.claim.id, msg.claim); }, {
    detect: async ({ fresh }) => [{ quote: fresh, claim: fresh, kind: "hecho", score: 0.9 }],
    verify: async ({ claim }) => {
      checked.push(claim);
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  let seq = 0;
  return { checked, cards: () => [...cards.values()], wait: (ms: number) => t.mock.timers.tick(ms),
    say: async (text: string) => {
      session.handle({ type: "text_input", seq: ++seq, text });
      for (let i = 0; i < 8; i++) await new Promise((r) => setImmediate(r));
    } };
}

test("seconds later it goes on the same card; minutes later it is checked on its own", async (t) => {
  const h = play(t);
  await h.say(ANYONE);
  h.wait(12_000);
  await h.say(TEACHERS);
  assert.deepEqual(h.checked, [ANYONE]);
  assert.deepEqual(h.cards().map((c) => c.repeats?.map((r) => r.quote)), [[TEACHERS]]);
  h.wait(5 * 60_000);
  await h.say("El consejero llamó garrapatas a los bomberos.");
  assert.equal(h.checked.length, 2);
});

test("different facts said in a row are all checked", async (t) => {
  const h = play(t);
  await h.say("El consejero llamó garrapatas a los médicos.");
  await h.say(TEACHERS);
  await h.say("El alcalde votó a favor de la ley de vivienda.");
  await h.say("El alcalde votó en contra de la ley de vivienda.");
  assert.equal(h.checked.length, 4);
  assert.ok(h.cards().every((c) => !c.repeats?.length));
});
