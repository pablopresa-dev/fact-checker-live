import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { config } from "../config.ts";
import { answer, fakeNetwork, geminiBody, json, later, withConfig, type Reply } from "./fakes.ts";
import { fastInstructions } from "./fast.ts";
import { verify, type VerifyOutcome } from "./index.ts";

const input = { claim: "En 2023 el paro fue del 12,2 %", quote: "en 2023 el paro fue del 12,2 %", today: "2026-12-15" };
const FALSE = { verdict: "falso", core: "falso" };
const NO_DATA = { verdict: "sin_datos", core: "dudoso" };
const says = (over: Parameters<typeof answer>[0] = {}, cites: string[] | undefined = ["ine.es"]) => () =>
  json(geminiBody({ text: answer(over), cites, finish: "STOP" }));
/** The five lines of the fast lane. */
const short = (over: Parameters<typeof answer>[0] = {}, cites: string[] | undefined = ["epdata.es"]) => () =>
  json(geminiBody({ text: answer({ summary: "Rápido.", ...over }).split("\n").slice(0, 5).join("\n"), cites, finish: "STOP" }));
const after = (ms: number, reply: () => Response): Reply => (_, init) => later(ms, reply, init?.signal);
const fails: Reply = () => json({ error: { code: 400, message: "boom" } }, 400);

async function run(t: TestContext, lanes: { fast: Reply; usual: Reply }, opts: { signal?: AbortSignal; values?: Partial<typeof config> } = {}) {
  t.mock.restoreAll();
  const calls = fakeNetwork(t, { gemini: (url, init) => (url.includes(config.fastModel) ? lanes.fast : lanes.usual)(url, init) });
  withConfig(t, { verifyFast: true, ...opts.values });
  const early: VerifyOutcome[] = [];
  const t0 = Date.now();
  let earlyMs = Infinity;
  const result = await verify(input, opts.signal, {
    onFirst: (r) => {
      earlyMs = Date.now() - t0;
      early.push(r);
    },
  });
  const outcomes = Object.fromEntries(result.lanes!.map((l) => [l.lane, l.outcome]));
  return { calls, result, early, earlyMs, ms: Date.now() - t0, outcomes };
}

test("the request is the measured one: five lines, a forced search, the light model at its own level", async (t) => {
  const text = fastInstructions();
  assert.match(text, /exactamente cinco líneas/);
  assert.match(text, /En el resumen di qué parte/);
  assert.match(text, /haz siempre al menos una búsqueda/);
  assert.doesNotMatch(text, /EXPLICACION|CONTRASTE|siete/);
  const { calls } = await run(t, { fast: short(), usual: after(40, says()) });
  const asked = calls.find((c) => c.url.includes("gemini-3.6-flash"))!;
  const body = JSON.parse(asked.body);
  assert.deepEqual(body.tools, [{ googleSearch: {} }]);
  assert.equal(body.generationConfig.thinkingConfig.thinkingLevel, "LOW");
  assert.equal(calls.length, 2);
});

test("the fast lane wins and the usual check agrees: the verdict stays and the explanation arrives", async (t) => {
  const { early, earlyMs, result, ms, outcomes } = await run(t, { fast: short(), usual: after(250, says()) });
  assert.equal(early.length, 1);
  assert.ok(earlyMs < 200 && ms >= 240, `${earlyMs} / ${ms}`);
  assert.equal(early[0]!.from, "fast");
  assert.equal(early[0]!.label, "respaldado");
  assert.equal(early[0]!.summary, "Rápido.");
  assert.deepEqual(early[0]!.sources.map((s) => s.title), ["epdata.es"]);
  assert.equal(early[0]!.explanation, undefined);
  assert.equal(result.label, "respaldado");
  assert.equal(result.summary, "Rápido.");
  assert.equal(result.explanation, "Coincide con la EPA.");
  assert.deepEqual(result.sources.map((s) => s.title), ["epdata.es", "ine.es"], "the explanation brings its links");
  assert.equal(result.second, undefined);
  assert.deepEqual(outcomes, { fast: "ok", engine: "ok" });
});

test("the fast lane wins and the usual check does not agree: the verdict stays and the other one is reported", async (t) => {
  const disagree = await run(t, { fast: short(), usual: after(40, says(FALSE)) });
  assert.equal(disagree.result.label, "respaldado");
  assert.equal(disagree.result.second?.label, "contradicho");
  assert.deepEqual(disagree.result.second?.sources.map((s) => s.title), ["ine.es"]);
  assert.deepEqual(disagree.result.sources.map((s) => s.title), ["epdata.es"], "each verdict keeps its own links");
  assert.equal(disagree.result.explanation, undefined, "the other check's reasons do not explain this verdict");
  assert.equal(disagree.result.doubtful, true);
  const noData = await run(t, { fast: short(FALSE), usual: after(40, says(NO_DATA)) });
  assert.equal(noData.result.label, "contradicho");
  assert.equal(disagree.result.agreed, false);
  assert.equal(noData.result.second, undefined, "finding nothing is not another verdict");
  assert.equal(noData.result.agreed, undefined, "nor a confirmation");
  assert.equal(noData.result.unconfirmed, "no_data");
});

test("the usual check wins when it ends first: shown at once, and a fast verdict that disagrees is still reported", async (t) => {
  const { calls, early, earlyMs, result, ms, outcomes } = await run(t, { fast: after(250, short(FALSE)), usual: says() });
  assert.equal(early.length, 1);
  assert.ok(earlyMs < 200 && ms >= 240, `${earlyMs} / ${ms}`);
  for (const r of [early[0]!, result]) {
    assert.equal(r.label, "respaldado");
    assert.equal(r.from, undefined);
    assert.equal(r.explanation, "Coincide con la EPA.");
    assert.deepEqual(r.sources.map((s) => s.title), ["ine.es"], "its own links and no others");
  }
  assert.equal(early[0]!.second, undefined);
  assert.equal(result.second?.label, "contradicho");
  assert.equal(result.second?.summary, "Rápido.");
  assert.deepEqual(result.second?.sources.map((s) => s.title), ["epdata.es"]);
  assert.equal(result.agreed, false);
  assert.deepEqual(outcomes, { engine: "ok", fast: "ok" });
  assert.equal(calls.length, 2, "no extra request");
});

test("behind the usual check, a fast answer that agrees, finds nothing, fails or runs out of time leaves the card as it was", async (t) => {
  for (const [fast, agreed] of [
    [short(), true], [short(NO_DATA), undefined], [short(FALSE, []), undefined], [fails, undefined], [() => later(5000, short(FALSE)), undefined],
  ] as const) {
    const { calls, early, result, ms } = await run(t, {
      fast: (url, init) => later(40, () => null, init?.signal).then(() => Promise.race([fast(url, init), later(5000, short(), init?.signal)])),
      usual: says(),
    }, { values: { fastTimeoutMs: 120 } });
    const { lanes, agreed: both, ...card } = result;
    assert.ok(lanes);
    assert.equal(both, agreed);
    assert.deepEqual(card, early[0]);
    assert.ok(ms < 1000);
    assert.equal(calls.length, 2);
  }
});

test("a fast answer without links, without data or that fails waits for the usual check", async (t) => {
  for (const fast of [short({}, []), short(NO_DATA), fails, () => new Response("<html>")] satisfies Reply[]) {
    const { early, result } = await run(t, { fast, usual: after(40, says(FALSE)) });
    assert.equal(early.length, 0);
    assert.equal(result.label, "contradicho");
    assert.equal(result.from, undefined);
    assert.equal(result.second, undefined);
  }
});

test("a usual check with no data waits for the fast one, only up to its deadline", async (t) => {
  const late = await run(t, { fast: after(80, short(FALSE)), usual: says(NO_DATA) });
  assert.equal(late.early.length, 1);
  assert.equal(late.result.label, "contradicho");
  assert.equal(late.result.second, undefined);
  assert.equal(late.result.unconfirmed, "no_data");
  const never = await run(t, { fast: after(5000, short()), usual: says(NO_DATA) }, { values: { fastTimeoutMs: 60 } });
  assert.equal(never.result.label, "sin_datos");
  assert.ok(never.ms < 1000);
  assert.equal(never.outcomes.fast, "timeout");
});

test("one lane failing does not bring down the other; both failing is the usual check's error", async (t) => {
  const alone = await run(t, { fast: short(), usual: fails });
  assert.equal(alone.result.label, "respaldado");
  assert.equal(alone.result.from, "fast");
  assert.equal(alone.result.unconfirmed, "failed");
  assert.equal(alone.result.second, undefined);
  const other = await run(t, { fast: () => json({ error: { code: 500, message: "rápido roto" } }, 500), usual: says() });
  assert.equal(other.result.label, "respaldado");
  await assert.rejects(run(t, { fast: () => json({ error: { code: 400, message: "rápido roto" } }, 400), usual: fails }), /boom/);
  const none = await run(t, { fast: short(NO_DATA), usual: says({ ...NO_DATA, summary: "El de siempre." }) });
  assert.equal(none.result.summary, "El de siempre.");
});

test("cancelling stops both lanes, before and after the first verdict of either", async (t) => {
  for (const [fast, usual] of [[after(5000, short()), after(5000, says())], [short(), after(5000, says())], [after(5000, short()), says()]] as const) {
    t.mock.restoreAll();
    let stopped = 0;
    const watch = (reply: Reply): Reply => (url, init) => {
      init?.signal?.addEventListener("abort", () => stopped++);
      return reply(url, init);
    };
    fakeNetwork(t, { gemini: (url, init) => watch(url.includes(config.fastModel) ? fast : usual)(url, init) });
    withConfig(t, { verifyFast: true });
    const ctl = new AbortController();
    setTimeout(() => ctl.abort(new Error("cancelado")), 60);
    const t0 = Date.now();
    await assert.rejects(verify(input, ctl.signal));
    assert.ok(Date.now() - t0 < 1000);
    assert.equal(stopped, 2);
  }
});

test("it only runs when switched on and next to the Google verifier", async (t) => {
  const off = await run(t, { fast: short(), usual: says() }, { values: { verifyFast: false } });
  assert.equal(off.calls.length, 1);
  assert.equal(off.early.length, 0);
});
