import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import { config } from "../config.ts";
import { cacheable, VerdictCache } from "./cache.ts";
import { verifyDeep } from "./deep.ts";
import { answer, fakeNetwork, geminiBody, json, sse, withConfig, type Reply } from "./fakes.ts";
import { verifyFast } from "./fast.ts";
import { briefInstructions, finishVerdict, verifierInstructions } from "./google.ts";
import { verify } from "./index.ts";
import { literalPassage, MAX_PASSAGE, stanceOf } from "./passage.ts";

const input = { claim: "En 2023 el paro fue del 12,2 %", quote: "en 2023 el paro fue del 12,2 %", today: "2026-12-15" };

test("a passage is the page's own sentence, whole, whatever the model changed when copying", () => {
  const page = "La EPA mide el empleo. En 2023, el paro fue del 12,2 % en España. Después bajó.\n\n== Historia ==\nNo es cierto que el paro subiera en 2022.";
  assert.equal(literalPassage("en 2023 el PARO fue del 12,2%", page), "En 2023, el paro fue del 12,2 % en España.");
  assert.equal(literalPassage("el paro subiera en 2022", page), "No es cierto que el paro subiera en 2022.", "the denial is not lost");
  assert.equal(literalPassage("12,2 % en España. Después bajó", page), "En 2023, el paro fue del 12,2 % en España. Después bajó.");
  assert.equal(literalPassage("2 % en España. Después", page), undefined, "half a figure is another figure");
  assert.equal(literalPassage("Después bajó. Historia No es cierto", page), undefined, "two paragraphs are not one passage");
  assert.equal(literalPassage("en 2023 el paro fue del 13 %", page), undefined);
  assert.equal(literalPassage("La EPA", page), undefined, "too short to prove anything");
  assert.equal(literalPassage("el art. 5 de la ley lo permite", "Antes no. Según EE. UU. el art. 5 de la ley lo permite. Fin."), "Según EE. UU. el art. 5 de la ley lo permite.");
});

test("a long sentence is cut around the quote, with a mark on each side that lost words", () => {
  const filler = (w: string) => Array.from({ length: 60 }, (_, i) => `${w}${i}`).join(" ");
  const passage = literalPassage("el paro fue del 12,2 % en España", `Dicen ${filler("antes")} el paro fue del 12,2 % en España ${filler("luego")}.`)!;
  assert.ok(passage.length <= MAX_PASSAGE, String(passage.length));
  assert.match(passage, /^… .*el paro fue del 12,2 % en España …$/);
  const long = literalPassage(filler("palabra"), `${filler("palabra")}.`)!;
  assert.ok(long.length <= MAX_PASSAGE);
  assert.match(long, /^palabra0 .* …$/);
});

test("the stance follows the verdict, and nothing «apoya» a figure that the passage does not give", () => {
  const { claim } = input;
  assert.equal(stanceOf("respaldado", claim, "El paro fue del 12,2 %."), "apoya");
  assert.equal(stanceOf("respaldado", "El paro es del 10 %", "El paro es del 10,4 %."), "apoya");
  assert.equal(stanceOf("respaldado", claim, "El paro fue del 11,8 %."), undefined);
  assert.equal(stanceOf("respaldado", claim, "El paro bajó mucho."), undefined);
  assert.equal(stanceOf("respaldado", "Franco murió en 1975", "Murió en Madrid en 1975."), "apoya");
  assert.equal(stanceOf("contradicho", claim, "El paro fue del 11,8 %."), "contradice");
  assert.equal(stanceOf("en_parte", claim, "El paro fue del 11,8 %."), "matiza");
  assert.equal(stanceOf("sin_datos", claim, "El paro fue del 12,2 %."), undefined);
});

const PAGES = [
  { title: "Empleo", extract: "El empleo crece cada año. Nada más." },
  { title: "Paro en España", extract: "Introducción. En 2023 el paro fue del 12,2 % según la EPA. Fin." },
];
const wikipedia: Reply = (url) => json(new URL(url).searchParams.get("list") === "search"
  ? { query: { search: PAGES.map(({ title }) => ({ title })) } } : { query: { pages: PAGES } });
const reader = (over: object) => () => json(geminiBody({ text: JSON.stringify({ label: "respaldado", source: 2, quote: "en 2023 el paro fue del 12,2 %", summary: "Sí.", explanation: "x", ...over }), finish: "STOP" }));

async function wiki(t: TestContext, over: object) {
  t.mock.restoreAll();
  fakeNetwork(t, { gemini: reader(over), wikipedia });
  withConfig(t, { verifier: "wikipedia" });
  return verify(input);
}

test("Wikipedia's passage comes with the title and address of the page that has it", async (t) => {
  const r = await wiki(t, {});
  assert.equal(r.label, "respaldado");
  assert.equal(r.passageGap, undefined);
  assert.deepEqual(r.sources, [{
    title: "Wikipedia: Paro en España", url: "https://es.wikipedia.org/wiki/Paro_en_Espa%C3%B1a",
    quote: "En 2023 el paro fue del 12,2 % según la EPA.", stance: "apoya",
  }]);
  // The words of one page are never attributed to another.
  for (const bad of [{ source: 1 }, { source: 0 }, { source: 9 }, { quote: "el paro fue del 14 % en 2023" }, { quote: "" }]) {
    const none = await wiki(t, bad);
    assert.equal(none.label, "sin_datos");
    assert.deepEqual(none.sources, []);
    assert.equal(none.passageGap, "no_encontrado");
  }
});

test("a search with links never has a passage, and Google's suggestions arrive untouched or not at all", async (t) => {
  const html = '<style>.a{color:red}</style><div class="a"><a href="https://www.google.com/search?q=paro">paro 2023</a></div>';
  const ask = async (suggestions: string, stream = false) => {
    t.mock.restoreAll();
    const piece = { text: answer(), cites: ["ine.es"], finish: "STOP", suggestions };
    fakeNetwork(t, { gemini: () => (stream ? sse([piece]) : json(geminiBody(piece))) });
    withConfig(t, { verifyStream: stream, verifyDeep: true });
    return verify(input, undefined, { onPartial: () => {} });
  };
  for (const stream of [false, true]) {
    const r = await ask(html, stream);
    assert.equal(r.passageGap, "buscador");
    assert.equal(r.searchSuggestions, html);
    assert.ok(r.sources.every((s) => !s.quote && !s.stance));
  }
  assert.equal((await ask("x".repeat(30_001))).searchSuggestions, undefined, "too big: left out whole, never cut");
  await ask(html);
  assert.equal((await verifyFast(input, new AbortController().signal)).searchSuggestions, html);
  assert.equal(finishVerdict(answer({ verdict: "sin_datos" }), [], "google").passageGap, undefined);
});

test("«Profundizar» gets no page text, so it shows no passage", async (t) => {
  fakeNetwork(t, { gemini: () => json(geminiBody({ text: answer(), cites: ["ine.es"], finish: "STOP", suggestions: "<b>x</b>" }, {
    urlContextMetadata: { urlMetadata: [{ retrievedUrl: "https://www.ine.es/a", urlRetrievalStatus: "URL_RETRIEVAL_STATUS_SUCCESS" }] },
  })) });
  withConfig(t, { verifyDeep: true });
  const r = await verifyDeep(input);
  assert.equal(r.pagesRead, 1);
  assert.equal(r.passageGap, "no_encontrado");
  assert.ok(r.sources.every((s) => !s.quote));
});

test("Google's results and suggestions stay out of the cache unless somebody turns that on", (t) => {
  withConfig(t, { verifyCache: true });
  assert.equal(config.verifyCacheGoogle, false, "off by default");
  assert.equal(cacheable("google"), false);
  const result = { label: "respaldado", summary: "Sí.", sources: [{ title: "ine.es", url: "https://ine.es" }], verifier: "google", searchSuggestions: "<b>x</b>" } as const;
  const cache = new VerdictCache();
  cache.set(input, { ...result, sources: [...result.sources] });
  assert.equal(cache.get(input, "google")?.searchSuggestions, undefined);
  withConfig(t, { verifyCache: true, verifyCacheGoogle: true });
  cache.set(input, { ...result, sources: [...result.sources] });
  assert.equal(cache.get(input, "google")?.searchSuggestions, "<b>x</b>", "a kept result is shown with them too");
});

test("VERIFY_BRIEF only shortens the two lines after the headline, and is off unless asked for", async (t) => {
  assert.equal(config.verifyBrief, false);
  const [full, brief] = [verifierInstructions(), briefInstructions()];
  const head = (s: string) => s.slice(0, s.indexOf("\nEXPLICACION:"));
  assert.equal(head(brief), head(full));
  assert.match(brief, /exactamente siete líneas/);
  assert.match(brief, /\nEXPLICACION: <una sola frase de máximo 20 palabras[^>]*cifra de partida[^>]*>\nCONTRASTE: <máximo 6 palabras[^>]*>$/);
  for (const verifyBrief of [false, true]) {
    t.mock.restoreAll();
    const calls = fakeNetwork(t, { gemini: () => json(geminiBody({ text: answer(), cites: ["ine.es"], finish: "STOP" })) });
    withConfig(t, { verifyBrief });
    await verify(input);
    assert.equal(calls.length, 1);
    assert.equal(/máximo 55 palabras/.test(calls[0]!.body), !verifyBrief);
  }
});

test("with VERIFY_BRIEF an unusable answer is still retried, and the date of a starting figure still counts", async (t) => {
  const club = { claim: "Recibí el club con 4.000 socios y lo he duplicado", quote: "recibí el club con 4.000 socios y lo he duplicado", today: "2026-12-15" };
  const reply = (explanation: string) => json(geminiBody({ text: answer({ summary: "El club pasó de 4.000 a 8.100 socios.", explanation }), cites: ["ine.es", "elpais.com"], finish: "STOP" }));
  for (const [explanation, label] of [["Tenía 4.000 en mayo de 2021.", "respaldado"], ["Las cuentas coinciden.", "sin_datos"]] as const) {
    t.mock.restoreAll();
    let n = 0;
    const calls = fakeNetwork(t, { gemini: () => (n++ ? reply(explanation) : json(geminiBody({ text: "call:google_search{}", finish: "STOP" }))) });
    withConfig(t, { verifyBrief: true });
    assert.equal((await verify(club)).label, label);
    assert.equal(calls.length, 2);
  }
});
