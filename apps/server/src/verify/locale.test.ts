import assert from "node:assert/strict";
import { test } from "node:test";
import { VerdictCache } from "./cache.ts";
import { matchFactChecks, searchFactChecks, worthLookingUp } from "./factcheck.ts";
import { answer, fakeNetwork, geminiBody, json, withConfig } from "./fakes.ts";
import { fastInstructions } from "./fast.ts";
import { briefInstructions, finishVerdict, verifierInstructions, verifyWithGoogle } from "./google.ts";
import { classifySource, sourceTier, summarizeConsensus } from "./lean.ts";
import { suggestQuestion, type Questioned } from "./question.ts";
import { verifyWithWikipedia } from "./wikipedia.ts";

const claim = "The unemployment rate fell to 5% in 2023.";
const input = { claim, quote: claim, locale: "en", today: "2026-12-01" } as const;

test("English verification keeps the seven fields, limits, closed labels and cited sources", async t => {
  withConfig(t, { verifyBrief: false });
  const summary = "The rate fell to 5% in 2023.";
  const explanation = "The official series confirms the figure.";
  const text = answer({ summary, explanation }).replace("Hay consenso.", "Both sources agree.");
  const calls = fakeNetwork(t, { gemini: () => json(geminiBody({ text, cites: ["bls.gov", "reuters.com"] })) });
  const result = await verifyWithGoogle(input);
  assert.match(calls[0]!.body, /natural English/);
  assert.equal(result.label, "respaldado");
  assert.equal(result.summary, summary);
  assert.equal(result.explanation, explanation);
  assert.equal(result.consensus, "Both sources agree.");
  assert.deepEqual(result.sources.map(s => s.tag), ["Official", "Center"]);
  for (const prompt of [verifierInstructions("web", "en"), fastInstructions("en"), briefInstructions("en")]) {
    assert.match(prompt, /natural English/);
    assert.doesNotMatch(prompt, /en español/);
    assert.match(prompt, /RESUMEN: .*20 palabras/);
  }
  assert.doesNotMatch(fastInstructions("en"), /EXPLICACION:/);
  assert.match(briefInstructions("en"), /CONTRASTE: .*6 palabras/);
  assert.match(finishVerdict(text, [], "openai", input).summary, /no links/);
  assert.match(finishVerdict("{}", [], "google", input).summary, /Could not read/);
});

test("source labels are translated without changing their rank or lean", () => {
  for (const [host, tag] of Object.entries({
    "bls.gov": "Official", "theguardian.com": "Left", "reuters.com": "Center", "wsj.com": "Right",
    "diario.example": "Local press", "snopes.com": "Fact-checker", "nature.com": "Science",
    "economia.example": "Economy", "en.wikipedia.org": "Encyclopedia", "youtube.com": "Video",
  })) {
    const en = classifySource(host, "en"), es = classifySource(host);
    assert.equal(en.tag, tag);
    assert.equal(en.lean, es.lean);
    assert.equal(sourceTier(en), sourceTier(es));
    assert.deepEqual(es, classifySource(host, "es"));
  }
  assert.match(summarizeConsensus([{ title: "bls.gov", url: "https://bls.gov", lean: "oficial" }], undefined, "en")!, /official/);
});

test("a dated English review can give a verdict only in the selected language", async t => {
  const reviews = (languageCode: string) => ({ claims: [{ text: claim, claimReview: [{
    languageCode, textualRating: "False", url: "https://www.snopes.com/fact-check/example/",
  }] }] });
  const calls = fakeNetwork(t, { factcheck: () => json(reviews("en-US")) });
  const { direct } = await searchFactChecks(input);
  assert.equal(new URL(calls[0]!.url).searchParams.get("languageCode"), "en");
  assert.equal(direct?.label, "contradicho");
  assert.match(direct.summary, /rated this claim/);
  assert.equal(direct.sources[0]!.tag, "Fact-checker");
  assert.deepEqual(matchFactChecks(input, reviews("es")), { related: [] });
  assert.equal(worthLookingUp({ ...input, claim: "My family moved in 2023." }), false);
});

test("verdict cache isolates English and defaults to Spanish", () => {
  const cache = new VerdictCache();
  const result = { label: "respaldado", summary: "Confirmed.", verifier: "google",
    sources: [{ title: "bls.gov", url: "https://bls.gov" }] } as const;
  const save = (entry: { claim: string; quote: string; locale?: "en" | "es" }) =>
    cache.set({ ...entry, today: input.today }, { ...result, sources: [...result.sources] });
  save(input);
  assert.equal(cache.get(input, "google")?.summary, "Confirmed.");
  assert.equal(cache.get({ ...input, locale: "es" }, "google"), undefined);
  const spanish = { claim: "El paro bajó en 2023", quote: "El paro bajó en 2023" };
  save(spanish);
  assert.equal(cache.get({ ...spanish, today: input.today, locale: "es" }, "google")?.summary, "Confirmed.");
});

test("Wikipedia searches the English edition and requires a literal passage", async t => {
  withConfig(t, {});
  const passage = "The unemployment rate fell to 5% in 2023 after several years of steady declines.";
  const calls = fakeNetwork(t, {
    wikipedia: url => json({ query: url.includes("list=search") ? { search: [{ title: "Unemployment" }] }
      : { pages: [{ title: "Unemployment", extract: passage }] } }),
    gemini: () => json(geminiBody({ text: JSON.stringify({
      label: "respaldado", source: 1, summary: claim, explanation: "The figures match.", quote: passage, consensus: "Only Wikipedia was consulted.",
    }) })),
  });
  const result = await verifyWithWikipedia(input);
  assert.ok(calls[0]!.url.startsWith("https://en.wikipedia.org/"));
  assert.match(calls.at(-1)!.body, /concise English/);
  assert.equal(result.consensus, "Only Wikipedia was consulted.");
  assert.equal(result.sources[0]?.quote, passage);
  assert.equal(result.sources[0]?.url, "https://en.wikipedia.org/wiki/Unemployment");
});

test("English clarification questions ask for a missing date, figure, source, place or comparison", () => {
  const ask = (claim: string, extra: Partial<Questioned> = {}) =>
    suggestQuestion({ claim, quote: claim, label: "contradicho", ...extra }, "en");
  assert.match(ask("Unemployment is 5%.")!, /date.*5%/);
  assert.match(ask(claim)!, /source.*5%/);
  assert.match(ask("In 2023, 50,000 homes were built.", { summary: "Spain built fewer homes." })!, /country or region/);
  assert.match(ask("Prices rose from $5 to $10.")!, /starting and ending/);
  assert.match(ask("France spends more than Italy.", { summary: "Italy spends more per capita." })!, /per person/);
  assert.match(ask("The mayor said it.", { about: "dicho" })!, /When and where/);
  assert.equal(ask("We will build 5,000 homes."), undefined);
  assert.equal(ask(claim, { label: "respaldado" }), undefined);
});
