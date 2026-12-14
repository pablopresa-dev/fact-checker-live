import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Claim, ServerMsg } from "@fcl/shared";
import { config } from "./config.ts";
import { detectClaims } from "./detector.ts";
import { gemini } from "./gemini.ts";
import { Session } from "./session.ts";
import type { VerifyOutcome } from "./verify/index.ts";

// Simulated model answers only: any real request fails the test instead of reaching the network.
globalThis.fetch = (() => Promise.reject(new Error("sin red en las pruebas"))) as typeof fetch;
config.apiKey ||= "clave-de-prueba";

const settle = async () => {
  for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 1));
};

const INTRO = "Marta Gil, candidata de Unidad Vecinal, muy buenas noches.";
const FACT = "Esta semana el paro registrado ha bajado en 20.000 personas en la provincia.";
const CLOCK = "Ahora mismo son las nueve en punto, puntuales a nuestra cita de cada semana.";
const FRESH = `${CLOCK} ${INTRO} ${FACT}`;

const raw = {
  clock: { quote: CLOCK, claim: "El debate empieza a las 21:00.", repite: 0, gate: "falsable", score: 0.9, kind: "cifra" },
  intro: { quote: INTRO, claim: "Marta Gil es la candidata de Unidad Vecinal.", repite: 0, gate: "falsable", score: 0.9, kind: "hecho" },
  fact: { quote: FACT, claim: "El paro registrado bajó en 20.000 personas esta semana en la provincia.", repite: 0, gate: "falsable", score: 0.95, kind: "cifra" },
};

function answer(t: TestContext, body: unknown) {
  const calls: unknown[] = [];
  t.mock.method(gemini().models, "generateContent", async (params: unknown) => {
    calls.push(params);
    return { text: JSON.stringify(body) };
  });
  return calls;
}

function withStyle(t: TestContext, style: typeof config.detectorStyle) {
  const before = config.detectorStyle;
  config.detectorStyle = style;
  t.after(() => { config.detectorStyle = before; });
}

test("sentence mode: housekeeping is demoted below the automatic threshold, the moderator's fact is not", async (t) => {
  withStyle(t, "sentences");
  answer(t, {
    frases: [
      { n: 1, tipo: "hecho", afirmaciones: [raw.clock] },
      { n: 2, tipo: "hecho", afirmaciones: [raw.intro] },
      { n: 3, tipo: "hecho", afirmaciones: [raw.fact] },
    ],
  });
  const found = await detectClaims({ context: "", fresh: FRESH });
  assert.deepEqual(found.map((d) => [d.housekeeping, d.kind, d.score]), [
    ["horario", "hecho", config.buttonThreshold],
    ["presentacion", "hecho", config.buttonThreshold],
    [undefined, "cifra", 0.95],
  ]);
});

test("claims mode: the same demotion applies", async (t) => {
  withStyle(t, "claims");
  answer(t, { claims: [raw.intro, raw.fact] });
  const found = await detectClaims({ context: "", fresh: FRESH });
  assert.deepEqual(found.map((d) => d.housekeeping), ["presentacion", undefined]);
  assert.equal(found[0]!.score, config.buttonThreshold);
});

test("the button's own detection is never demoted", async (t) => {
  answer(t, { claims: [raw.intro] });
  const [d] = await detectClaims({ context: "", fresh: INTRO, forced: true });
  assert.equal(d?.housekeeping, undefined);
  assert.equal(d?.score, 0.9);
});

test("in a session the introduction waits as a candidate, the fact is checked, and the button still checks the introduction", async (t) => {
  withStyle(t, "sentences");
  answer(t, {
    frases: [
      { n: 1, tipo: "hecho", afirmaciones: [raw.intro] },
      { n: 2, tipo: "hecho", afirmaciones: [raw.fact] },
    ],
  });
  const claims = new Map<string, Claim>();
  const checked: string[] = [];
  const session = new Session(
    (msg: ServerMsg) => { if (msg.type === "claim") claims.set(msg.claim.id, msg.claim); },
    {
      detect: detectClaims,
      verify: async (claim): Promise<VerifyOutcome> => {
        checked.push(claim.claim);
        return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
      },
    },
  );
  try {
    session.handle({ type: "hello", mode: "auto" });
    session.handle({ type: "text_input", seq: 1, text: `${INTRO} ${FACT}` });
    await settle();
    assert.deepEqual(checked, [raw.fact.claim]);
    const intro = [...claims.values()].find((c) => c.claim === raw.intro.claim);
    assert.equal(intro?.status, "candidate");

    session.handle({ type: "check_recent", windowMs: 60_000 });
    await settle();
    assert.ok(checked.includes(raw.intro.claim), "the button checks the demoted introduction");
  } finally {
    session.close();
  }
});
