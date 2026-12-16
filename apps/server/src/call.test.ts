import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Claim, ServerMsg, Speaker } from "@fcl/shared";
import { config } from "./config.ts";
import type { DetectedClaim, DetectInput } from "./detector.ts";
import { Session } from "./session.ts";

const tick = () => new Promise((r) => setImmediate(r));

const fact = (quote: string, extra: Partial<DetectedClaim> = {}): DetectedClaim =>
  ({ quote, claim: quote, kind: "cifra", score: 0.95, ...extra });

/** A detector that finds the given facts wherever their quote is in the new text. */
const finds = (...facts: DetectedClaim[]) => (input: DetectInput) => facts.filter((f) => input.fresh.includes(f.quote));

function call(t: TestContext, detect: (input: DetectInput, n: number) => DetectedClaim[] | Promise<DetectedClaim[]>) {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const inputs: DetectInput[] = [];
  const cards = new Map<string, Claim>();
  const verified: string[] = [];
  const session = new Session((msg: ServerMsg) => {
    if (msg.type === "claim") cards.set(msg.claim.id, structuredClone(msg.claim));
  }, {
    detect: async (input) => {
      inputs.push(input);
      return detect(input, inputs.length);
    },
    verify: async ({ quote }) => {
      verified.push(quote);
      return { label: "respaldado", summary: "ok", sources: [], verifier: "google" };
    },
  });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  let seq = 0;
  const say = (kind: "final" | "interim") => async (speaker: Speaker | undefined, text: string) => {
    session.handle({ type: "transcript", kind, text, seq: ++seq, ...(speaker && { speaker }) });
    for (let i = 0; i < 4; i++) await tick();
  };
  return { session, inputs, cards: () => [...cards.values()], verified, final: say("final"), interim: say("interim"),
    wait: (ms: number) => t.mock.timers.tick(ms) };
}

const PARO = "El paro bajó un 10 % este año en toda España.";
const IPC = "La inflación subió hasta el 4 % en Alemania durante el mes de octubre.";

test("interleaved interims keep their own state: each sentence is read once, by who said it", async (t) => {
  const h = call(t, finds(fact(PARO), fact(IPC)));
  await h.interim("llamada", `${PARO} Y ahora`);
  await h.interim("llamada", `${PARO} Y ahora os cuento`);
  await h.interim("yo", `${IPC} Y además`);
  await h.interim("llamada", `${PARO} Y ahora os cuento lo demás`);
  h.wait(1000);
  await h.interim("yo", `${IPC} Y además digo otra`);
  assert.deepEqual(h.inputs.map((i) => [i.speaker, i.fresh]), [["llamada", PARO], ["yo", IPC]]);
  assert.deepEqual(h.cards().map((c) => [c.speaker, c.quote]), [["llamada", PARO], ["yo", IPC]]);
});

for (const order of [["yo", "llamada"], ["llamada", "yo"]] as const) {
  test(`finals arriving ${order.join(" then ")} do not close or re-read the other side`, async (t) => {
    const h = call(t, finds(fact(PARO), fact(IPC)));
    const text = { llamada: PARO, yo: IPC };
    await h.interim("llamada", `${PARO} Y ahora`);
    await h.interim("yo", `${IPC} Y además`);
    const more = { llamada: "Luego vimos la exposición de pintura.", yo: "Yo prefiero hablar de otra cosa." };
    for (const speaker of order) await h.final(speaker, `${text[speaker]} ${more[speaker]}`);
    assert.deepEqual(h.inputs.map((i) => [i.speaker, i.fresh]), [
      ["llamada", PARO], ["yo", IPC], ...order.map((s) => [s, more[s]]),
    ]);
    assert.equal(h.cards().length, 2);
    assert.equal(h.verified.length, 2);
  });
}

test("the detector gets the conversation with who says what", async (t) => {
  const h = call(t, () => []);
  await h.final("yo", "¿Cuánto bajó el paro en España el año pasado?");
  await h.final("llamada", "Un diez por ciento, según la EPA.");
  assert.equal(h.inputs[1]?.speaker, "llamada");
  assert.equal(h.inputs[1]?.fresh, "Un diez por ciento, según la EPA.");
  assert.equal(h.inputs[1]?.context, "YO: ¿Cuánto bajó el paro en España el año pasado?");
  await h.interim("llamada", "Y la inflación también");
  await h.final("yo", "Eso no me cuadra con lo que leí.");
  assert.equal(h.inputs[2]?.context, [
    "YO: ¿Cuánto bajó el paro en España el año pasado?",
    "LLAMADA: Un diez por ciento, según la EPA.",
    "LLAMADA: Y la inflación también",
  ].join("\n"));
});

test("while the detector is busy with one side, the other side waits and is not lost", async (t) => {
  let release!: () => void;
  const h = call(t, async (input, n) => {
    if (n === 1) await new Promise<void>((r) => { release = r; });
    return finds(fact(PARO), fact(IPC))(input);
  });
  await h.final("llamada", PARO);
  await h.final("yo", IPC);
  assert.equal(h.inputs.length, 1);
  release();
  for (let i = 0; i < 8; i++) await tick();
  assert.deepEqual(h.cards().map((c) => c.speaker), ["llamada", "yo"]);
});

test("echo after the call: the microphone's copy is not even read", async (t) => {
  const h = call(t, finds(fact(PARO)));
  await h.final("llamada", PARO);
  h.wait(2000);
  await h.final("yo", "El paro bajó un 10 % este año en toda España");
  assert.equal(h.inputs.length, 1);
  assert.deepEqual(h.cards().map((c) => [c.speaker, c.repeats]), [["llamada", undefined]]);
});

test("echo before the call: the claim passes to the call, with no second claim, repetition or check", async (t) => {
  const misheard = "El paro bajó un 10 % este año en toda Espana";
  const h = call(t, finds(fact(PARO, { claim: "En 2026 el paro cayó un 10 % en el conjunto de España" }), fact(misheard)));
  await h.final("yo", misheard);
  assert.equal(h.cards()[0]?.speaker, "yo");
  h.wait(3000);
  await h.final("llamada", PARO);
  assert.deepEqual(h.cards().map((c) => [c.speaker, c.repeats]), [["llamada", undefined]]);
  assert.equal(h.verified.length, 1);
});

test("two facts of one echoed sentence stay two claims", async (t) => {
  const quote = "Comprar casa es un 76 % más caro y alquilar casa un 45 % más caro.";
  const facts = [fact(quote, { claim: "Comprar casa es un 76 % más caro" }), fact(quote, { claim: "Alquilar casa es un 45 % más caro" })];
  const h = call(t, () => facts);
  await h.final("yo", quote);
  await h.final("llamada", quote);
  assert.deepEqual(h.cards().map((c) => [c.claim, c.speaker, c.repeats]), facts.map((f) => [f.claim, "llamada", undefined]));
  assert.equal(h.verified.length, 2);
});

test("echo that arrives while its detection is running is also the call's", async (t) => {
  let release!: () => void;
  const h = call(t, async (input, n) => {
    if (n === 1) await new Promise<void>((r) => { release = r; });
    return finds(fact(PARO))(input);
  });
  await h.final("yo", PARO);
  await h.final("llamada", PARO);
  release();
  for (let i = 0; i < 8; i++) await tick();
  assert.deepEqual(h.cards().map((c) => [c.speaker, c.repeats]), [["llamada", undefined]]);
});

test("echo in interims, and one's own words in the same turn, are told apart", async (t) => {
  const mine = "Yo creo que Francia tiene 68 millones de habitantes.";
  const h = call(t, finds(fact(PARO), fact(mine)));
  await h.interim("llamada", `${PARO} Y ahora`);
  h.wait(1000);
  await h.interim("yo", `${PARO} ${mine} Y bueno`);
  assert.deepEqual(h.inputs.map((i) => [i.speaker, i.fresh]), [["llamada", PARO], ["yo", mine]]);
  assert.deepEqual(h.cards().map((c) => [c.speaker, c.quote]), [["llamada", PARO], ["yo", mine]]);
});

test("the same fact said by both is one claim, with who repeated it", async (t) => {
  const mine = "Pues sí, este año en España el paro ha bajado un 10 %.";
  const h = call(t, (input) => input.speaker === "llamada" ? [fact(PARO)] : [fact(mine, { claim: PARO, repeatOf: 1 })]);
  await h.final("llamada", PARO);
  h.wait(4000);
  await h.final("yo", mine);
  const [card, ...rest] = h.cards();
  assert.equal(rest.length, 0);
  assert.equal(card?.speaker, "llamada");
  assert.deepEqual(card?.repeats?.map((r) => [r.speaker, r.quote]), [["yo", mine]]);
  assert.equal(h.verified.length, 1);
});

test("the same words a minute later are a repetition by the other side, not an echo", async (t) => {
  const h = call(t, finds(fact(PARO)));
  await h.final("llamada", PARO);
  h.wait(60_000);
  await h.final("yo", PARO);
  assert.equal(h.cards().length, 1);
  assert.deepEqual(h.cards()[0]?.repeats?.map((r) => r.speaker), ["yo"]);
});

test("a contradiction between both sides makes two claims, however close in words and time", async (t) => {
  for (const mine of [PARO.replace("10", "12"), PARO.replace("bajó", "subió"), PARO.replace("bajó", "no bajó"), PARO.replace("España", "Francia")]) {
    await t.test(mine, async (t) => {
      const h = call(t, finds(fact(PARO), fact(mine)));
      await h.interim("llamada", `${PARO} Y ahora`);
      await h.final("yo", mine);
      await h.final("llamada", PARO);
      assert.deepEqual(h.cards().map((c) => [c.speaker, c.quote, c.status]), [["llamada", PARO, "done"], ["yo", mine, "done"]]);
    });
  }
});

test("reset forgets both sides, their timers and an answer still on its way", async (t) => {
  let release!: () => void;
  const h = call(t, async (input, n) => {
    if (n === 1) await new Promise<void>((r) => { release = r; });
    return finds(fact(PARO), fact(IPC))(input);
  });
  await h.final("llamada", PARO);
  await h.interim("yo", `${IPC} Y además`);
  h.session.handle({ type: "reset" });
  release();
  for (let i = 0; i < 8; i++) await tick();
  h.wait(1000);
  assert.equal(h.inputs.length, 1);
  assert.equal(h.cards().length, 0);
  // The same words again are new: no echo, context or scanned text survives.
  await h.final("yo", PARO);
  assert.deepEqual([h.inputs[1]?.speaker, h.inputs[1]?.fresh, h.inputs[1]?.context], ["yo", PARO, ""]);
  assert.deepEqual(h.cards().map((c) => c.speaker), ["yo"]);
});

test("both sides share the session's check budget", async (t) => {
  const { maxVerifyPerMin, verifyBurst } = config;
  config.maxVerifyPerMin = config.verifyBurst = 1;
  t.after(() => { Object.assign(config, { maxVerifyPerMin, verifyBurst }); });
  const h = call(t, finds(fact(PARO), fact(IPC)));
  await h.final("llamada", PARO);
  await h.final("yo", IPC);
  assert.deepEqual(h.cards().map((c) => c.status), ["done", "candidate"]);
});

test("the button reads each side on its own", async (t) => {
  const h = call(t, (input) => input.forced ? finds(fact(PARO), fact(IPC))(input) : []);
  await h.final("llamada", PARO);
  await h.final("yo", IPC);
  h.session.handle({ type: "check_recent", windowMs: 60_000 });
  for (let i = 0; i < 8; i++) await tick();
  assert.deepEqual(h.cards().map((c) => [c.speaker, c.trigger]), [["llamada", "button"], ["yo", "button"]]);
});

test("without a speaker nothing changes: no labels, no speaker field and no echo filter", async (t) => {
  const h = call(t, finds(fact(PARO), fact(IPC)));
  await h.interim(undefined, `${PARO} Y ahora`);
  await h.final(undefined, PARO);
  await h.final(undefined, IPC);
  await h.final(undefined, PARO);
  assert.deepEqual(h.inputs, [
    { context: "", fresh: PARO, following: " Y ahora", checkedClaims: [], today: h.inputs[0]?.today },
    { context: PARO, fresh: IPC, following: undefined, checkedClaims: [PARO], today: h.inputs[0]?.today },
    { context: `${PARO} ${IPC}`, fresh: PARO, following: undefined, checkedClaims: [PARO, IPC], today: h.inputs[0]?.today },
  ]);
  assert.equal(h.cards().length, 2);
  assert.ok(h.cards().every((c) => !("speaker" in c) && !c.repeats));
});

test("an unknown speaker from the network is treated as in-person", async (t) => {
  const h = call(t, finds(fact(PARO)));
  await h.final("otro" as Speaker, PARO);
  assert.equal(h.inputs[0]?.speaker, undefined);
  assert.equal(h.cards()[0]?.speaker, undefined);
});
