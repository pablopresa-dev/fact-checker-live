import { test } from "node:test";
import assert from "node:assert/strict";
import { VerdictCache, verdictCache } from "./cache.ts";
import { answer, fakeNetwork, geminiBody, json, withConfig } from "./fakes.ts";
import { verify } from "./index.ts";
import { claimKey, isStableClaim, sameFact } from "./same-claim.ts";
import type { VerifyInput, VerifyResult } from "./types.ts";

const today = "2026-12-15";
const claim = "En 2023 el paro bajó un 10,4 % en España";
const input = (over: Partial<VerifyInput> = {}): VerifyInput => ({ claim, quote: over.claim ?? claim, today, ...over });
const verdict = (over: Partial<VerifyResult> = {}): VerifyResult => ({
  label: "respaldado",
  summary: "El INE lo confirma.",
  sources: [{ title: "ine.es", url: "https://www.ine.es/x" }],
  verifier: "openai",
  ...over,
});
const cacheOf = (max = 10, ttlMs = 1000) => {
  const clock = { now: 0 };
  return { clock, cache: new VerdictCache(() => ({ max, ttlMs }), () => clock.now) };
};

test("the same claim is recognised with another case, spacing or way of writing the figure", () => {
  const { cache } = cacheOf();
  cache.set(input(), verdict());
  for (const same of [claim, "en 2023, el paro bajó un 10,4% en España.", "En 2023 el paro bajó un 10.4 por ciento en España"]) {
    assert.equal(cache.get(input({ claim: same }), "openai")?.label, "respaldado", same);
  }
  assert.equal(claimKey("La deuda fue de 1.500 millones"), claimKey("la deuda fue de 1500 millones"));
});

test("another figure, date, place, name, sign, currency, direction or a negation is another claim", () => {
  const { cache } = cacheOf();
  cache.set(input(), verdict());
  for (const other of [
    "En 2023 el paro bajó un 10,5 % en España",
    "En 2023 el paro bajó un 104 % en España",
    "En 2022 el paro bajó un 10,4 % en España",
    "En marzo de 2023 el paro bajó un 10,4 % en España",
    "En 2023 el paro no bajó un 10,4 % en España",
    "En 2023 el paro subió un 10,4 % en España",
    "En 2023 el paro bajó un 10,4 % en Francia",
    "En 2023 el paro juvenil bajó un 10,4 % en España",
    "En 2023 el paro bajó un -10,4 % en España",
    "En 2023 el paro bajó un 10,4 % en España y en Portugal",
  ]) assert.equal(cache.get(input({ claim: other }), "openai"), undefined, other);
  const differ: [string, string][] = [
    ["Francia ganó a España en 2023", "España ganó a Francia en 2023"],
    ["Costó 10 € en 2023", "Costó 10 $ en 2023"],
    ["No subió en 2023", "No, subió en 2023"],
    ["El aumento en 2023", "Él aumentó en 2023"],
    ["Fue de 3.500 euros", "Fue de 3,500 euros"],
  ];
  for (const [a, b] of differ) {
    assert.notEqual(claimKey(a), claimKey(b));
    assert.equal(sameFact(a, b), false, `${a} / ${b}`);
  }
});

test("a claim that depends on the speaker or on the day is never kept", () => {
  for (const c of [
    "El paro está en el 10,6 %",
    "Hoy el paro es del 10,6 %",
    "El paro ha bajado desde 2018",
    "El paro bajó más que en 2019",
    "El alquiler costó 2000 euros",
    "En 2000 euros se quedó el alquiler",
    "En 2026 el paro bajó un 3 %",
    "En diciembre de 2026 el paro bajó un 3 %",
    "En 2027 bajó el IVA",
    "En 2023 nosotros bajamos el IVA",
    "El hablante votó en contra en 2023",
    "En 2023 Pedro Sánchez dijo una mentira",
    "Pedro Sánchez prometió en 2023 bajar el IVA",
    "El edificio inaugurado en 2019 cuesta 3 millones",
    "¿Bajó el paro en 2023?",
  ]) assert.equal(isStableClaim(c, today), false, c);
  for (const c of [
    claim,
    "La Constitución española se aprobó en 1978",
    "España ganó el Mundial el 11 de julio de 2010",
    "En marzo de 2026 el paro bajó un 3 %",
  ]) assert.equal(isStableClaim(c, today), true, c);
});

test("a verdict is not reused when this time it was said as a promise, a condition or with other data", () => {
  const { cache } = cacheOf();
  cache.set(input({ quote: "en 2023 el paro bajó un 10,4 %" }), verdict());
  for (const quote of ["si el paro bajó un 10,4 %", "bajaremos el paro un 10,4 %", "el paro no bajó un 10,4 %", "el paro bajó un 14 %", "¿bajó el paro un 10,4 %?"]) {
    assert.equal(cache.get(input({ quote }), "openai"), undefined, quote);
  }
  assert.ok(cache.get(input({ quote: "pues en 2023 el paro bajó un 10,4 %" }), "openai"));
});

test("no data, doubtful, degraded or unsourced results are not kept", () => {
  for (const over of [{ label: "sin_datos" }, { doubtful: true }, { note: "Google falló" }, { sources: [] }] as Partial<VerifyResult>[]) {
    const { cache } = cacheOf();
    cache.set(input(), verdict(over));
    assert.equal(cache.size, 0, JSON.stringify(over));
  }
});

test("it keeps neither the quote nor the context, and drops a verdict whose text repeats what was heard", () => {
  const { cache } = cacheOf();
  const quote = "mira Paco en 2023 el paro bajó un 10,4 % en España";
  cache.set(input({ quote, context: "secreto de familia" }), verdict());
  assert.equal(cache.size, 1);
  const kept = JSON.stringify([...(cache as unknown as { entries: Map<string, unknown> }).entries]);
  assert.doesNotMatch(kept, /paco|secreto/i);
  const other = cacheOf().cache;
  other.set(input({ quote }), verdict({ explanation: `Se oyó «${quote}» y coincide.` }));
  assert.equal(other.size, 0);
});

test("an entry expires, the oldest leaves when it is full, and a reader cannot change it", () => {
  const { cache, clock } = cacheOf(2, 1000);
  const of = (year: number) => input({ claim: `En ${year} el paro bajó un 3 %` });
  cache.set(of(2001), verdict());
  cache.set(of(2002), verdict());
  cache.get(of(2001), "openai")!.sources.pop(); // also makes it the most recently used
  cache.set(of(2003), verdict());
  assert.equal(cache.size, 2);
  assert.equal(cache.get(of(2002), "openai"), undefined);
  assert.equal(cache.get(of(2001), "openai")?.sources.length, 1);
  clock.now = 999;
  assert.ok(cache.get(of(2001), "openai"));
  clock.now = 1000;
  assert.equal(cache.get(of(2001), "openai"), undefined);
  const off = cacheOf(0).cache;
  off.set(of(2001), verdict());
  assert.equal(off.size, 0);
});

test("another day or another engine checks again", () => {
  const { cache } = cacheOf();
  cache.set(input(), verdict());
  assert.equal(cache.get(input({ today: "2026-12-16" }), "openai"), undefined);
  assert.equal(cache.get(input(), "google"), undefined);
});

test("verify: Google's verdicts are cached only with their own switch, and a hit makes no call", async (t) => {
  verdictCache.clear();
  t.after(() => verdictCache.clear());
  const calls = fakeNetwork(t, { gemini: () => json(geminiBody({ text: answer(), cites: ["ine.es"], finish: "STOP" })) });
  withConfig(t, { verifyCache: true, verifyCacheGoogle: false });
  await verify(input());
  const second = await verify(input());
  assert.equal(second.from, undefined);
  assert.equal(calls.length, 2);
  withConfig(t, { verifyCache: true, verifyCacheGoogle: true });
  await verify(input());
  const hit = await verify(input({ quote: "en 2023 el paro bajó un 10,4 % en España" }));
  assert.equal(hit.from, "cache");
  assert.equal(hit.label, "respaldado");
  assert.deepEqual(hit.lanes?.map((l) => [l.lane, l.outcome]), [["cache", "hit"]]);
  assert.equal(calls.length, 3);
});

test("verify: a failed check leaves nothing in the cache", async (t) => {
  verdictCache.clear();
  t.after(() => verdictCache.clear());
  fakeNetwork(t, { gemini: () => json({ error: { code: 500, message: "boom" } }, 500) });
  withConfig(t, { verifyCache: true, verifyCacheGoogle: true });
  await assert.rejects(verify(input()));
  assert.equal(verdictCache.size, 0);
});
