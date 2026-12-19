/** The session around the checks: two lanes on one card, «Profundizar», taking a card away and the times. */
import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { Claim, Mode, ServerMsg } from "@fcl/shared";
import { config, publicConfig } from "./config.ts";
import { Session, type ClaimTimes } from "./session.ts";
import { summarizeTimes, timesReport } from "./eval/timings.ts";
import type { DeepResult, VerifyOptions, VerifyOutcome } from "./verify/index.ts";
import { withConfig } from "./verify/fakes.ts";

const tick = () => new Promise((r) => setTimeout(r, 5));
const src = (title: string) => [{ title, url: `https://${title}/x` }];
const SAID = "En 2023 el paro fue del 12,2 por ciento.";
const FAST: VerifyOutcome = { label: "respaldado", summary: "Rápido.", sources: src("epdata.es"), verifier: "google", from: "fast" };
const DEEP: DeepResult = { label: "contradicho", summary: "A fondo.", explanation: "La tabla dice 11,8.", sources: src("ine.es"), verifier: "google", pagesRead: 2 };

interface Check {
  signal: AbortSignal;
  first(r: VerifyOutcome): void;
  end(r: VerifyOutcome): void;
  fail(err: Error): void;
}

/** A session whose checks end when the test says so. Nobody obeys the signal: the session must not depend on it. */
function harness(t: TestContext, mode: Mode = "auto") {
  withConfig(t, { verifyDeep: true });
  const sent: Claim[] = [];
  const checks: Check[] = [];
  const deeps: { signal: AbortSignal; end(r: DeepResult): void; fail(err: Error): void }[] = [];
  const times: ClaimTimes[] = [];
  const session = new Session(
    (msg: ServerMsg) => {
      if (msg.type === "claim") sent.push(msg.claim);
    },
    {
      detect: async ({ fresh }) => [{ quote: fresh, claim: fresh, kind: "cifra", score: 0.9 }],
      verify: (_, signal, options: VerifyOptions = {}) =>
        new Promise((end, fail) => checks.push({ signal: signal!, first: (r) => options.onFirst!(r), end, fail })),
      verifyDeep: (_, signal) => new Promise((end, fail) => deeps.push({ signal: signal!, end, fail })),
    },
    { onTimes: (x) => times.push(x) },
  );
  t.after(() => session.close());
  session.handle({ type: "hello", mode });
  const card = () => sent.at(-1)!;
  return {
    session, sent, checks, deeps, times, card,
    say: async (text = SAID, seq = 1) => {
      session.handle({ type: "text_input", text, seq });
      await tick();
    },
    deepen: () => session.handle({ type: "check_deep", claimId: card().id }),
    dismiss: () => session.handle({ type: "dismiss_claim", claimId: card().id }),
  };
}

test("the card shows the fast verdict at once and is completed later; it counts as one check", async (t) => {
  const h = harness(t);
  await h.say();
  h.checks[0]!.first(FAST);
  assert.equal(h.card().status, "done");
  assert.equal(h.card().from, "fast");
  assert.equal(h.card().completing, true);
  assert.equal(h.card().surface, true);
  const cards = h.sent.length;
  h.checks[0]!.end({ ...FAST, explanation: "Coincide.", agreed: true });
  await tick();
  assert.equal(h.sent.length, cards + 1);
  assert.equal(h.card().completing, undefined);
  assert.equal(h.card().label, "respaldado");
  assert.equal(h.card().explanation, "Coincide.");
  assert.equal(h.checks.length, 1);
  assert.equal(h.times.length, 1);
  assert.equal(h.times[0]!.lane, "fast");
  assert.equal(h.times[0]!.agreed, true);
  assert.ok(h.times[0]!.completeMs! >= h.times[0]!.verifyMs!);
});

test("with both lanes one automatic check spends one from the session's cap", async (t) => {
  const h = harness(t);
  withConfig(t, { maxVerifyPerSession: 2, verifyDeep: true });
  await h.say();
  h.checks[0]!.first(FAST);
  h.checks[0]!.end(FAST);
  await h.say("La deuda pública bajó al 101 por ciento del PIB.", 2);
  assert.equal(h.checks.length, 2);
  await h.say("La inflación de julio fue del 3,4 por ciento.", 3);
  assert.equal(h.checks.length, 2);
  assert.match(h.card().note!, /límite de comprobaciones de la sesión/);
  h.session.handle({ type: "check_claim", claimId: h.card().id });
  assert.equal(h.checks.length, 3, "a person can still ask");
});

test("what a person asks for does not slow down the automatic checks", async (t) => {
  const h = harness(t, "manual");
  withConfig(t, { maxVerifyPerMin: 1, verifyBurst: 1, verifyDeep: true });
  for (const [i, text] of [SAID, "La deuda pública bajó al 101 por ciento del PIB.", "La inflación de julio fue del 3,4 por ciento."].entries()) {
    await h.say(text, i + 1);
    h.session.handle({ type: "check_claim", claimId: h.card().id });
  }
  assert.equal(h.checks.length, 3);
  h.session.handle({ type: "set_mode", mode: "auto" });
  await h.say("El Congreso tiene 350 diputados desde 1977.", 4);
  assert.equal(h.checks.length, 4);
});

test("a second check that disagrees is always on the card, and in radar it interrupts", async (t) => {
  const h = harness(t, "radar");
  await h.say();
  h.checks[0]!.first(FAST);
  assert.equal(h.card().surface, false, "a confirmed fact does not interrupt");
  h.checks[0]!.end({ ...FAST, doubtful: true, agreed: false, second: { label: "contradicho", summary: "Otro dato.", sources: src("ine.es") } });
  await tick();
  assert.equal(h.card().label, "respaldado");
  assert.equal(h.card().second?.label, "contradicho");
  assert.equal(h.card().surface, true);
  assert.equal(h.times[0]!.agreed, false);
});

const USUAL: VerifyOutcome = { label: "respaldado", summary: "El de siempre.", explanation: "Por esto.", sources: src("ine.es"), verifier: "google" };

test("a usual verdict is shown at once and the fast one that disagrees later is added to the same card", async (t) => {
  const h = harness(t, "radar");
  await h.say();
  h.checks[0]!.first(USUAL);
  const { id } = h.card();
  assert.equal(h.card().status, "done");
  assert.equal(h.card().explanation, "Por esto.");
  assert.equal(h.card().completing, true);
  assert.equal(h.card().surface, false);
  h.checks[0]!.end({ ...USUAL, agreed: false, second: { label: "contradicho", summary: "Rápido.", sources: src("epdata.es") } });
  await tick();
  assert.equal(h.card().id, id);
  assert.equal(h.card().label, "respaldado");
  assert.equal(h.card().explanation, "Por esto.");
  assert.deepEqual(h.card().sources.map((s) => s.title), ["ine.es"]);
  assert.equal(h.card().second?.label, "contradicho");
  assert.equal(h.card().completing, undefined);
  assert.equal(h.card().surface, true);
  assert.equal(h.times[0]!.lane, "usual");
  assert.equal(h.times[0]!.agreed, false);
});

test("waiting for the fast lane behind the usual check does not delay the next claims", async (t) => {
  const h = harness(t);
  const topics = ["paro", "deuda", "inflación", "vivienda", "pensión", "turismo"];
  for (const [i, x] of topics.entries()) await h.say(`El dato de ${x} fue de ${20 + i * 7} en 2023.`, i + 1);
  assert.equal(h.checks.length, 5, "all the slots are taken");
  h.checks[0]!.first(USUAL);
  assert.equal(h.checks.length, 6);
  h.checks[0]!.end(USUAL);
  await h.say("El dato de empleo fue de 81 en 2023.", 7);
  assert.equal(h.checks.length, 6, "the slot is given back only once");
});

test("behind the usual verdict too, taking the card away or a reset stops the fast lane", async (t) => {
  for (const stop of ["dismiss", "reset"] as const) {
    const h = harness(t);
    await h.say();
    h.checks[0]!.first(USUAL);
    if (stop === "dismiss") h.dismiss();
    else h.session.handle({ type: "reset" });
    assert.equal(h.checks[0]!.signal.aborted, true);
    const sent = h.sent.length;
    h.checks[0]!.end({ ...USUAL, second: { label: "contradicho", summary: "Rápido.", sources: src("epdata.es") } });
    await tick();
    assert.equal(h.sent.length, sent);
    if (stop === "dismiss") assert.equal(h.card().label, "respaldado");
  }
});

test("if the second check fails the fast verdict stays and the card says it is alone", async (t) => {
  const h = harness(t);
  await h.say();
  h.checks[0]!.first(FAST);
  h.checks[0]!.fail(new Error("se cayó"));
  await tick();
  assert.equal(h.card().status, "done");
  assert.equal(h.card().label, "respaldado");
  assert.equal(h.card().completing, undefined);
  assert.equal(h.card().unconfirmed, "failed");
  assert.equal(h.times[0]!.agreed, undefined);
});

test("a reset or closing stops the check, and nothing of it arrives later", async (t) => {
  for (const stop of ["reset", "close"] as const) {
    for (const early of [false, true]) {
      const h = harness(t);
      await h.say();
      if (early) h.checks[0]!.first(FAST);
      const sent = h.sent.length;
      if (stop === "reset") h.session.handle({ type: "reset" });
      else h.session.close();
      assert.equal(h.checks[0]!.signal.aborted, true);
      if (!early) h.checks[0]!.first(FAST);
      h.checks[0]!.end(FAST);
      await tick();
      assert.equal(h.sent.length, sent);
    }
  }
});

test("taking the card away stops both lanes; the same words do not bring it back, saying it again does", async (t) => {
  const h = harness(t);
  await h.say();
  h.dismiss();
  assert.equal(h.checks[0]!.signal.aborted, true);
  assert.equal(h.card().status, "candidate");
  assert.equal(h.card().surface, false);
  assert.match(h.card().note!, /Pulsa Comprobar/);
  h.checks[0]!.first(FAST);
  assert.equal(h.card().status, "candidate");
  await h.say(SAID, 2);
  assert.equal(h.checks.length, 1);
  h.session.handle({ type: "check_claim", claimId: h.card().id });
  assert.equal(h.checks.length, 2);
  h.checks[1]!.first(FAST);
  h.dismiss();
  assert.equal(h.checks[1]!.signal.aborted, true);
  assert.equal(h.card().label, "respaldado", "a verdict already given stays in the history");
  assert.equal(h.card().surface, false);
  assert.equal(h.card().completing, undefined);
});

test("a check that ignores the cancellation does not keep its slot", async (t) => {
  const h = harness(t);
  const topics = ["paro", "deuda", "inflación", "vivienda", "pensión", "turismo"];
  for (const [i, x] of topics.entries()) {
    await h.say(`El dato de ${x} fue de ${20 + i * 7} en 2023.`, i + 1);
    if (i < 5) h.dismiss();
  }
  assert.equal(h.checks.length, 6);
});

test("«Profundizar» replaces the verdict only when it reads something better, and says what was there before", async (t) => {
  const h = harness(t);
  await h.say();
  h.deepen();
  assert.equal(h.deeps.length, 0, "there is no verdict yet");
  h.checks[0]!.first(FAST);
  h.deepen();
  assert.equal(h.deeps.length, 0, "the second check is still running");
  h.checks[0]!.end({ ...FAST, second: { label: "en_parte", summary: "Casi.", sources: src("elpais.com") }, related: src("newtral.es") });
  await tick();
  assert.equal(h.deeps.length, 0, "never on its own");
  h.deepen();
  h.deepen();
  assert.equal(h.deeps.length, 1);
  assert.equal(h.card().deep?.status, "running");
  assert.equal(h.card().label, "respaldado");
  h.deeps[0]!.end(DEEP);
  await tick();
  assert.equal(h.card().label, "contradicho");
  assert.equal(h.card().from, "deep");
  assert.deepEqual(h.card().deep, { status: "done", before: ["respaldado", "en_parte"] });
  assert.deepEqual(h.card().sources.map((s) => s.title), ["ine.es"]);
  assert.deepEqual(h.card().related?.map((s) => s.title), ["newtral.es"], "human reviews stay apart");
  h.deepen();
  assert.equal(h.deeps.length, 1, "already done");
});

test("«Profundizar» that fails, times out or reads nothing keeps the verdict and can be tried again", async (t) => {
  const h = harness(t);
  await h.say();
  h.checks[0]!.end({ ...FAST, from: undefined, doubtful: true });
  await tick();
  const kept = () => {
    assert.equal(h.card().label, "respaldado");
    assert.equal(h.card().summary, "Rápido.");
    assert.match(h.card().deep!.note!, /Se mantiene el veredicto/);
  };
  h.deepen();
  h.deeps[0]!.fail(new Error('{"error":{"code":500}}'));
  await tick();
  kept();
  assert.equal(h.card().deep?.status, "error");
  assert.doesNotMatch(h.card().deep!.note!, /\{/);
  h.deepen();
  h.deeps[1]!.end({ ...DEEP, label: "sin_datos", pagesRead: 0 });
  await tick();
  kept();
  assert.equal(h.card().deep?.status, "kept");
  h.deepen();
  h.dismiss();
  assert.equal(h.deeps[2]!.signal.aborted, true);
  assert.equal(h.card().deep, undefined);
  assert.equal(h.card().label, "respaldado");
  withConfig(t, { verifyDeep: true, deepTimeoutMs: -1980 });
  h.deepen();
  await new Promise((r) => setTimeout(r, 60));
  kept();
  assert.match(h.card().deep!.note!, /demasiado/);
});

test("with the switch off, or another verifier, «Profundizar» is neither offered nor obeyed", async (t) => {
  const h = harness(t);
  await h.say();
  h.checks[0]!.end(FAST);
  await tick();
  for (const values of [{ verifyDeep: false }, { verifyDeep: true, verifier: "wikipedia" as const }]) {
    withConfig(t, values);
    assert.equal(publicConfig().deep, false);
    h.deepen();
    assert.equal(h.deeps.length, 0);
  }
});

test("the times follow the sentence from the audio to the verdict and hold no text", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: 1_000_000 });
  const flush = async () => {
    for (let i = 0; i < 10; i++) await new Promise((r) => setImmediate(r));
  };
  const times: ClaimTimes[] = [];
  let check: { fast: (r: VerifyOutcome) => void; end: (r: VerifyOutcome) => void } | undefined;
  let found: (() => void) | undefined;
  const session = new Session(() => {}, {
    detect: ({ fresh }) => new Promise((ok) => {
      found = () => ok([{ quote: SAID, claim: fresh, kind: "cifra", score: 0.9 }]);
    }),
    verify: (_, __, o) => new Promise((end) => (check = { fast: o!.onFirst!, end })),
  }, { onTimes: (x) => times.push(x) });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  // Half the sentence, then all of it 700 ms after it was said, then the final 900 ms later.
  session.handle({ type: "transcript", kind: "interim", text: "En 2023 el paro", seq: 1 });
  t.mock.timers.tick(100);
  session.handle({ type: "transcript", kind: "interim", text: SAID, seq: 2, speechAgoMs: 700 });
  t.mock.timers.tick(340);
  session.handle({ type: "transcript", kind: "final", text: SAID, seq: 3, speechAgoMs: 1040 });
  await flush();
  t.mock.timers.tick(800);
  found!();
  await flush();
  t.mock.timers.tick(2_500);
  check!.fast(FAST);
  t.mock.timers.tick(3_000);
  check!.end({ ...FAST, agreed: true });
  await flush();
  const { id, ...rest } = times[0]!;
  assert.ok(id);
  assert.deepEqual(rest, {
    status: "done", label: "respaldado", trigger: "auto", speculative: false, agreed: true, lane: "fast",
    transcribeMs: 700, settleMs: 340, queueMs: 0, detectMs: 800, waitMs: 0, verifyMs: 2500, completeMs: 5500, totalMs: 3640,
    speechToCardMs: 4340,
  });
  assert.doesNotMatch(JSON.stringify(times), /paro/);
});

test("the report gives each stage and who won, without any text", () => {
  const base = { id: "a", trigger: "auto", speculative: false, status: "done" } as const;
  const s = summarizeTimes([
    { ...base, lane: "fast", verifyMs: 2000, completeMs: 6000, agreed: true },
    { ...base, lane: "fast", verifyMs: 3000, completeMs: 7000, agreed: false },
    { ...base, lane: "usual", verifyMs: 5000 },
    { ...base, status: "error", verifyMs: 9000 },
  ]);
  assert.deepEqual(s.lanes, { fast: 2, usual: 1 });
  assert.equal(s.errors, 1);
  assert.equal(s.compared, 2);
  assert.equal(s.disagreed, 1);
  assert.deepEqual(s.stages.verifyMs, { n: 4, median: 3000, p90: 9000, max: 9000 });
  assert.equal(s.stages.transcribeMs, undefined);
  assert.match(timesReport(s), /comprobación → primer veredicto\s+4\s+3000\s+9000/);
});

test("the report says how many cards came in under 5 s, and how many could not be timed", () => {
  const base = { id: "a", trigger: "auto", speculative: false, status: "done" } as const;
  const s = summarizeTimes([{ ...base, speechToCardMs: 4_999 }, { ...base, speechToCardMs: 5_000 }, { ...base, speechToCardMs: 9_000 }, base]);
  assert.deepEqual(s.speechToCard, { measured: 3, unmeasured: 1, under5sPct: 33 });
  assert.deepEqual(s.stages.speechToCardMs, { n: 3, median: 5_000, p90: 9_000, max: 9_000 });
  assert.match(timesReport(s), /menos de 5 s: 33 % de 3 medidas\. Sin poder medirse: 1/);
  assert.match(timesReport(summarizeTimes([base])), /sin medir\. Sin poder medirse: 1/);
});

test("a card without sources, or one that a person asks for later, has no time from the end of the sentence", async (t) => {
  for (const [sources, label] of [[[], "sin_datos"], [src("ine.es"), "respaldado"]] as const) {
    const h = harness(t);
    h.session.handle({ type: "transcript", kind: "final", text: SAID, seq: 1, speechAgoMs: 500 });
    await tick();
    if (label === "sin_datos") h.checks[0]!.end({ ...FAST, label, sources: [...sources], from: undefined });
    else {
      h.checks[0]!.fail(new Error("se cayó"));
      await tick();
      h.session.handle({ type: "check_claim", claimId: h.card().id });
      h.checks[1]!.end(FAST);
    }
    await tick();
    assert.equal(h.card().status, "done");
    assert.equal(h.times.at(-1)!.speechToCardMs, undefined);
  }
});

test("the card carries the search suggestions, why there is no passage and a question, and a new check clears them", async (t) => {
  const h = harness(t);
  await h.say("El paro es del 12,2 por ciento.");
  const { id } = h.card();
  h.checks[0]!.end({ ...FAST, from: undefined, label: "contradicho", passageGap: "buscador", searchSuggestions: "<div>a</div>" });
  await tick();
  assert.equal(h.card().passageGap, "buscador");
  assert.equal(h.card().searchSuggestions, "<div>a</div>");
  assert.equal(h.card().question, "¿A qué fecha exacta corresponde ese 12,2 por ciento?");
  h.deepen();
  h.deeps[0]!.end({ ...DEEP, label: "respaldado", passageGap: "no_encontrado", searchSuggestions: "<div>b</div>" });
  await tick();
  assert.equal(h.card().id, id);
  assert.equal(h.card().passageGap, "no_encontrado");
  assert.equal(h.card().searchSuggestions, "<div>b</div>");
  assert.equal(h.card().question, undefined);
});

test("what was held as irony gets no question, even when somebody asks for the check", async (t) => {
  withConfig(t, {});
  const sent: Claim[] = [];
  const session = new Session((m) => { if (m.type === "claim") sent.push(m.claim); }, {
    detect: async ({ fresh }) => [{ quote: fresh, claim: fresh, kind: "cifra", score: 0.9, hold: "ironia" }],
    verify: async () => ({ ...FAST, from: undefined, label: "contradicho" }),
  });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  session.handle({ type: "text_input", text: "El paro es del 99 por ciento.", seq: 1 });
  await tick();
  session.handle({ type: "check_claim", claimId: sent.at(-1)!.id });
  await tick();
  assert.equal(sent.at(-1)!.label, "contradicho");
  assert.equal(sent.at(-1)!.question, undefined);
});

test("the checks are told whether the claim is about words or about the fact", async (t) => {
  withConfig(t, {});
  const asked: unknown[] = [];
  let about: "dicho" | "hecho" | undefined;
  const session = new Session(() => {}, {
    detect: async ({ fresh }) => [{ quote: fresh, claim: fresh, kind: "cifra", score: 0.9, ...(about && { about }) }],
    verify: async (input) => {
      asked.push(input.about);
      return FAST;
    },
    verifyDeep: async () => DEEP,
  });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto" });
  const said = [[undefined, SAID], ["hecho", "La inflación de 2022 fue del 8,4 por ciento."], ["dicho", "Marta Gil dijo que el hospital de Lorca cerró en 2019."]] as const;
  for (const [i, [kind, text]] of said.entries()) {
    about = kind;
    session.handle({ type: "text_input", text, seq: i + 1 });
    await tick();
  }
  assert.deepEqual(asked, [undefined, "hecho", "dicho"]);
});
