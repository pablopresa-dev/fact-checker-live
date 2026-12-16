import { test } from "node:test";
import assert from "node:assert/strict";
import { matchFactChecks, ratingLabel } from "./factcheck.ts";
import { answer, fakeNetwork, geminiBody, json, later, sse, withConfig, type Reply } from "./fakes.ts";
import { verify } from "./index.ts";
import type { VerifyPartial } from "./types.ts";

const claim = "El Gobierno aprobó en 2021 un impuesto a las mascotas";
const input = { claim, quote: "el Gobierno aprobó en 2021 un impuesto a las mascotas", today: "2026-12-15" };
const review = (over: object = {}) => ({
  publisher: { name: "Newtral", site: "newtral.es" },
  url: "https://www.newtral.es/impuesto-mascotas/20211001/",
  title: "No hay un impuesto a las mascotas",
  reviewDate: "2021-10-01T00:00:00Z",
  textualRating: "Falso",
  languageCode: "es",
  ...over,
});
const found = (text = claim, ...reviews: object[]) => ({ claims: [{ text, claimReview: reviews.length ? reviews : [review()] }] });
const engineSays = (verdict: string, core: string) => () => json(geminiBody({ text: answer({ verdict, core }), cites: ["ine.es"], finish: "STOP" }));

test("a clear match with a clear rating is a direct verdict, with the reviewer named", () => {
  const { direct } = matchFactChecks(input, found("Gobierno aprobó en 2021 un impuesto a las mascotas."));
  assert.equal(direct?.label, "contradicho");
  assert.match(direct!.summary, /newtral\.es .*«Falso»/);
  assert.equal(direct!.sources[0]!.tag, "Verificador");
  const reworded = matchFactChecks(input, found("El Gobierno ha creado en 2021 un impuesto a las mascotas"));
  assert.equal(reworded.direct, undefined, "other words: check it");
});

test("ambiguous ratings, reviewers that disagree and unknown publishers give no verdict", () => {
  for (const r of ["Engañoso", "Sin pruebas", "No es falso", "Falso, pero con matices", "Falta contexto", "Mostly false", "constructor", ""]) {
    assert.equal(ratingLabel(r), undefined, r);
    assert.equal(matchFactChecks(input, found(claim, review({ textualRating: r }))).direct, undefined, r);
  }
  assert.equal(ratingLabel("FALSO."), "contradicho");
  assert.equal(ratingLabel("Verdad a medias"), "en_parte");
  const disagree = matchFactChecks(input, found(claim, review(), review({ url: "https://maldita.es/x", textualRating: "Verdadero" })));
  assert.equal(disagree.direct, undefined);
  assert.equal(disagree.related.length, 2);
  const halfClear = matchFactChecks(input, found(claim, review(), review({ url: "https://maldita.es/x", textualRating: "Engañoso" })));
  assert.equal(halfClear.direct, undefined);
  assert.deepEqual(matchFactChecks(input, found(claim, review({ url: "https://verdades-ya.com/x" }))), { related: [] });
  assert.equal(matchFactChecks(input, found(claim, review({ languageCode: "en" }))).direct, undefined);
});

test("the opposite claim or another year is never matched, and an undated claim gets at most a related review", () => {
  assert.deepEqual(matchFactChecks(input, found("El Gobierno no aprobó en 2021 un impuesto a las mascotas")), { related: [] });
  assert.deepEqual(matchFactChecks(input, found("El Gobierno aprobó en 2022 un impuesto a las mascotas")), { related: [] });
  const undated = { ...input, claim: "El Gobierno aprobó un impuesto a las mascotas", quote: "el Gobierno aprobó un impuesto a las mascotas" };
  const r = matchFactChecks(undated, found(undated.claim));
  assert.equal(r.direct, undefined, "an old review may no longer hold");
  assert.match(r.related[0]!.title, /Falso.*2021-10-01/);
  const asCondition = { ...input, quote: "si el Gobierno aprobó en 2021 un impuesto a las mascotas" };
  assert.equal(matchFactChecks(asCondition, found()).direct, undefined);
});

test("unexpected or hostile bodies are ignored", () => {
  for (const body of [null, {}, { claims: "x" }, { claims: [null, { text: 3 }, { text: claim }, { text: claim, claimReview: [null, { url: 5 }] }] }]) {
    assert.deepEqual(matchFactChecks(input, body), { related: [] });
  }
  for (const url of ["http://127.0.0.1/newtral.es", "https://newtral.es@evil.com/", "javascript:alert(1)", "https://newtral.es.evil.com/x"]) {
    assert.deepEqual(matchFactChecks(input, found(claim, review({ url }))), { related: [] }, url);
  }
  assert.deepEqual(matchFactChecks(input, found(claim, review({ textualRating: '{"a":1}' }))), { related: [] });
  assert.deepEqual(matchFactChecks({ ...input, today: "2021-09-01" }, found()), { related: [] }, "reviewed after the day being judged");
});

test("verify: a direct verdict wins over a slower engine, which is stopped", async (t) => {
  let stopped = false;
  const calls = fakeNetwork(t, {
    factcheck: () => json(found()),
    gemini: (_, init) => later(5000, engineSays("falso", "falso"), init?.signal).catch((e) => {
      stopped = true;
      throw e;
    }),
  });
  withConfig(t, { factCheck: true, factCheckApiKey: "fc-key" });
  const t0 = Date.now();
  const r = await verify(input);
  assert.ok(Date.now() - t0 < 2000);
  assert.equal(r.from, "factcheck");
  assert.equal(r.label, "contradicho");
  assert.equal(stopped, true);
  assert.deepEqual(r.lanes?.map((l) => [l.lane, l.outcome]), [["factcheck", "direct"], ["engine", "cancelled"]]);
  const asked = calls.find((c) => c.to === "factcheck")!;
  assert.equal(asked.headers.get("X-Goog-Api-Key"), "fc-key");
  assert.doesNotMatch(asked.url, /fc-key/);
});

test("verify: a slow or failing fact-check changes neither the verdict nor the wait", async (t) => {
  const run = async (factcheck: Reply) => {
    t.mock.restoreAll();
    fakeNetwork(t, { factcheck, gemini: engineSays("verdadero", "cierto") });
    withConfig(t, { factCheck: true, factCheckApiKey: "fc-key" });
    const t0 = Date.now();
    const r = await verify(input);
    assert.equal(r.label, "respaldado");
    assert.equal(r.from, undefined);
    assert.ok(Date.now() - t0 < 1000);
    return r;
  };
  const slow = await run((_, init) => later(5000, () => json(found()), init?.signal));
  assert.deepEqual(slow.lanes?.map((l) => [l.lane, l.outcome]), [["engine", "ok"], ["factcheck", "cancelled"]]);
  await run(() => json({ error: {} }, 503));
  await run(() => {
    throw new TypeError("fetch failed");
  });
  await run(() => new Response("<html>"));
});

test("verify: an ambiguous review stays apart from the engine's sources", async (t) => {
  fakeNetwork(t, {
    factcheck: () => json(found(claim, review({ textualRating: "Engañoso" }))),
    gemini: () => later(50, engineSays("verdadero", "cierto")),
  });
  withConfig(t, { factCheck: true, factCheckApiKey: "fc-key" });
  const r = await verify(input);
  assert.equal(r.label, "respaldado");
  assert.deepEqual(r.sources.map((s) => s.title), ["ine.es"]);
  assert.match(r.related![0]!.title, /newtral\.es: «Engañoso»/);
});

test("verify: a fact-check past its limit is dropped; when the engine fails, its error is the one reported", async (t) => {
  fakeNetwork(t, {
    factcheck: (_, init) => later(5000, () => json(found()), init?.signal),
    gemini: () => json({ error: { code: 500, message: "boom" } }, 500),
  });
  withConfig(t, { factCheck: true, factCheckApiKey: "fc-key", factCheckTimeoutMs: 40 });
  await assert.rejects(verify(input), /boom/);
});

test("verify: once a headline is out, a fact-check that arrives later cannot contradict it", async (t) => {
  const seen: VerifyPartial[] = [];
  const lines = answer().split("\n").map((l) => l + "\n");
  fakeNetwork(t, {
    factcheck: (_, init) => later(150, () => json(found()), init?.signal),
    gemini: () => sse([{ text: lines.slice(0, 5).join(""), cites: ["ine.es"] }, {}, {}, {}, {}, {}, {}, { text: lines.slice(5).join(""), finish: "STOP" }], { gapMs: 40 }),
  });
  withConfig(t, { factCheck: true, factCheckApiKey: "fc-key", verifyStream: true });
  const r = await verify(input, undefined, { onPartial: (p) => seen.push(p) });
  assert.equal(seen.at(-1)?.kind, "headline");
  assert.equal(r.label, "respaldado");
  assert.equal(r.from, undefined);
});

test("verify: no key, the switch off or a claim about the speaker means no request", async (t) => {
  const calls = fakeNetwork(t, { gemini: engineSays("verdadero", "cierto") });
  withConfig(t, { factCheck: true, factCheckApiKey: "" });
  await verify(input);
  withConfig(t, { factCheckApiKey: "fc-key", factCheck: false });
  await verify(input);
  withConfig(t, { factCheckApiKey: "fc-key", factCheck: true });
  await verify({ ...input, claim: "El entrevistado votó en 2021 a favor" });
  assert.deepEqual(calls.map((c) => c.to), ["gemini", "gemini", "gemini"]);
});
