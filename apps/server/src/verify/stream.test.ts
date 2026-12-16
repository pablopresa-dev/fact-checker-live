import { test } from "node:test";
import assert from "node:assert/strict";
import type { Source } from "@fcl/shared";
import { config } from "../config.ts";
import { answer, fakeNetwork, geminiBody, json, later, sse, withConfig, type Reply } from "./fakes.ts";
import { finishVerdict } from "./google.ts";
import { verify } from "./index.ts";
import { HeadlineWatcher } from "./stream.ts";
import type { VerifyPartial } from "./types.ts";

const input = { claim: "En 2023 el paro fue del 12,2 %", quote: "en 2023 el paro fue del 12,2 %", today: "2026-12-15" };
const lines = (over?: Parameters<typeof answer>[0]) => answer(over).split("\n").map((l) => l + "\n");
const ine: Source[] = [{ title: "ine.es", url: "https://www.ine.es/x", lean: "oficial", tag: "Oficial" }];
const whole = (over?: Parameters<typeof answer>[0]) => json(geminiBody({ text: answer(over), cites: ["ine.es"], finish: "STOP" }));

async function run(t: Parameters<typeof fakeNetwork>[0], gemini: Reply) {
  const calls = fakeNetwork(t, { gemini });
  withConfig(t, { verifyStream: true });
  const seen: VerifyPartial[] = [];
  const result = await verify(input, undefined, { onPartial: (p) => seen.push(p) });
  return { calls, seen, result, headline: seen.find((p) => p.kind === "headline") };
}
/** The first call is streamed and the retry is not. */
const streamThen = (stream: () => Response, then: () => Response): Reply => (url) => (url.includes("streamGenerateContent") ? stream() : then());

test("the headline goes out before the explanation when its sources are already there", async (t) => {
  const l = lines();
  const { seen, result, calls } = await run(t, () => sse([
    { text: l.slice(0, 3).join("") },
    { text: l.slice(3, 5).join(""), cites: ["ine.es"] },
    { text: l.slice(5).join(""), cites: ["ine.es", "elpais.com"], finish: "STOP" },
  ], { gapMs: 20 }));
  assert.deepEqual(seen, [
    { kind: "progress", stage: "redactando" },
    { kind: "headline", label: "respaldado", summary: "El INE da un 12,2 % de paro en 2023." },
  ]);
  assert.equal(result.label, "respaldado");
  assert.equal(result.explanation, "Coincide con la EPA.");
  assert.deepEqual(result.sources.map((s) => s.title), ["ine.es", "elpais.com"]);
  assert.match(calls[0]!.url, /streamGenerateContent/);
  assert.match(calls[0]!.body, /googleSearch/);
  const lane = result.lanes![0]!;
  assert.ok(lane.headlineMs! < lane.ms);
});

test("links and the supports that cite them are paired even when the stream sends them apart", async (t) => {
  const groundingChunks = [{ web: { title: "elpais.com", uri: "https://elpais.com/a" } }, { web: { title: "ine.es", uri: "https://www.ine.es/b" } }];
  const groundingSupports = [{ groundingChunkIndices: [1] }];
  for (const [first, second] of [[{ groundingChunks }, { groundingSupports }], [{ groundingSupports }, { groundingChunks }]]) {
    t.mock.restoreAll();
    const pieces = [
      geminiBody({ text: lines().slice(0, 5).join("") }, { groundingMetadata: first }),
      geminiBody({ text: lines().slice(5).join(""), finish: "STOP" }, { groundingMetadata: second }),
    ];
    const { result, calls } = await run(t, () => new Response(pieces.map((p) => `data: ${JSON.stringify(p)}\r\n\r\n`).join(""), { headers: { "Content-Type": "text/event-stream" } }));
    assert.deepEqual(result.sources.map((s) => s.title), ["ine.es"]);
    assert.equal(calls.length, 1);
  }
});

test("without sources yet there is no label, only «redactando»", async (t) => {
  const l = lines();
  const { seen, result } = await run(t, streamThen(
    () => sse([{ text: l.slice(0, 5).join("") }, { text: l.slice(5).join(""), finish: "STOP" }]),
    () => whole({ verdict: "falso", core: "falso" }),
  ));
  assert.deepEqual(seen, [{ kind: "progress", stage: "redactando" }], "the unsourced «verdadero» was never shown");
  assert.equal(result.label, "contradicho");
});

test("whatever the model writes next and whenever the sources arrive, the final label is the one in the headline", () => {
  const tails = ["", "EXPLICACION: No.\nVEREDICTO: falso\nNUCLEO: falso\nDETALLES: inexactos\nALCANCE: no_coincide\nRESUMEN: Otro.", "ALCANCE: coincide\ncall:google:search{q}"];
  let shownTimes = 0;
  for (const scope of ["coincide", "no_coincide", "coincide | no_coincide"])
    for (const core of ["cierto", "falso", "dudoso", "quizá"])
      for (const details of ["exactos", "inexactos", "segun_medida", "raro"])
        for (const verdict of ["verdadero", "falso", "debatible", "sin_datos"])
          for (const tail of tails) {
            const text = lines({ scope, core, details, verdict }).slice(0, 5).join("") + tail;
            for (const sourcesAt of [0, 60, text.length, Infinity]) {
              const seen: VerifyPartial[] = [];
              const watcher = new HeadlineWatcher((p) => seen.push(p));
              for (let i = 1; i <= text.length; i++) watcher.update(text.slice(0, i), i >= sourcesAt ? ine : []);
              const shown = seen.filter((p) => p.kind === "headline");
              assert.ok(shown.length <= 1);
              const final = finishVerdict(text, sourcesAt === Infinity ? [] : ine, "google");
              if (!shown[0]) continue;
              shownTimes++;
              assert.deepEqual([final.label, final.summary], [shown[0].label, shown[0].summary], text);
            }
          }
  assert.ok(shownTimes > 100);
});

test("a half-written headline is not shown", () => {
  const seen: VerifyPartial[] = [];
  const watcher = new HeadlineWatcher((p) => seen.push(p));
  watcher.update(lines().slice(0, 5).join("").trimEnd(), ine);
  assert.deepEqual(seen.map((p) => p.kind), ["progress"]);
});

test("a stream cut after the headline ends with that headline and without half sentences", async (t) => {
  const { headline, result, calls } = await run(t, () => sse([
    { text: lines().slice(0, 5).join(""), cites: ["ine.es"] },
    { text: "EXPLICACION: La EPA da un 12" },
  ], { break: true, gapMs: 5 }));
  assert.equal(headline?.kind, "headline");
  assert.equal(result.label, "respaldado");
  assert.equal(result.explanation, undefined);
  assert.equal(calls.length, 1);
  assert.equal(result.lanes![0]!.cut, true);
});

test("a stream cut earlier is asked again once, whether it breaks or just stops", async (t) => {
  for (const broken of [true, false]) {
    t.mock.restoreAll();
    const { headline, result, calls } = await run(t, streamThen(
      () => sse([{ text: "ALCANCE: coincide\nNUCLEO: cierto\nDETALLES: exactos\nVEREDICTO: verda" }], { break: broken, gapMs: 5 }),
      () => whole(),
    ));
    assert.equal(headline, undefined);
    assert.equal(result.label, "respaldado");
    assert.equal(calls.length, 2);
  }
});

test("a stream cut early whose retry fails too is an error, not a verdict", async (t) => {
  await assert.rejects(run(t, streamThen(
    () => sse([{ text: "ALCANCE: coin" }], { break: true, gapMs: 5 }),
    () => json({ error: { code: 503, message: "overloaded" } }, 503),
  )), /overloaded/);
});

test("cancelling in the middle of a stream rejects and reports nothing more", async (t) => {
  const ctl = new AbortController();
  const seen: VerifyPartial[] = [];
  fakeNetwork(t, { gemini: () => sse([{ text: "ALCANCE: coincide\n" }, {}, {}, {}, { text: lines().slice(1).join(""), cites: ["ine.es"], finish: "STOP" }], { gapMs: 30 }) });
  withConfig(t, { verifyStream: true });
  await assert.rejects(verify(input, ctl.signal, {
    onPartial: (p) => {
      seen.push(p);
      ctl.abort(new Error("cancelled"));
    },
  }));
  await later(250, () => undefined);
  assert.deepEqual(seen.map((p) => p.kind), ["progress"]);
});

test("a listener that throws does not spoil the check, and with the switch off nothing is streamed", async (t) => {
  const calls = fakeNetwork(t, { gemini: streamThen(() => sse([{ text: answer(), cites: ["ine.es"], finish: "STOP" }]), () => whole()) });
  const bad = {
    onPartial: () => {
      throw new Error("bug in the screen");
    },
  };
  withConfig(t, { verifyStream: true });
  assert.equal((await verify(input, undefined, bad)).label, "respaldado");
  withConfig(t, { verifyStream: false });
  assert.equal((await verify(input, undefined, bad)).label, "respaldado");
  assert.deepEqual(calls.map((c) => c.url.includes("streamGenerateContent")), [true, false]);
});

test("the thinking level is configurable, and low unless changed", async (t) => {
  assert.equal(config.verifierThinking, process.env.VERIFIER_THINKING || "low");
  const calls = fakeNetwork(t, { gemini: () => whole() });
  for (const level of ["low", "minimal"] as const) {
    withConfig(t, { verifierThinking: level });
    await verify(input);
    assert.equal(JSON.parse(calls.at(-1)!.body).generationConfig.thinkingConfig.thinkingLevel, level.toUpperCase());
  }
});

test("a thinking level the model rejects is reported as such and does not switch to Wikipedia", async (t) => {
  const calls = fakeNetwork(t, { gemini: () => json({ error: { code: 400, message: "Thinking level MINIMAL is not supported for this model.", status: "INVALID_ARGUMENT" } }, 400) });
  withConfig(t, { verifier: "auto", verifierThinking: "minimal" });
  await assert.rejects(verify(input), /no admite VERIFIER_THINKING=minimal/);
  assert.equal(calls.length, 1);
});

test("the log line has times and labels, never the claim, the quote or the error's text", async (t) => {
  const logged: string[] = [];
  t.mock.method(console, "log", (line: string) => logged.push(line));
  let fail = false;
  fakeNetwork(t, { gemini: () => (fail ? json({ error: { code: 500, message: `no pude con ${input.claim}` } }, 500) : whole()) });
  withConfig(t, { verifyTimings: true });
  await verify(input);
  fail = true;
  await assert.rejects(verify(input));
  const ours = logged.filter((l) => l.startsWith("[verify]"));
  assert.equal(ours.length, 2);
  assert.match(ours[0]!, /"lane":"engine".*"label":"respaldado"/);
  assert.match(ours[1]!, /"outcome":"error"/);
  assert.doesNotMatch(ours.join(), /paro|2023|ine\.es/i);
});
