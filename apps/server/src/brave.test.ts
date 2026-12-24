import { test } from "node:test";
import assert from "node:assert/strict";
import { braveUrl } from "../../web/src/components/model.ts";

test("Brave recibe solo la afirmación y la pregunta, sin el resumen ni las sugerencias de búsqueda", () => {
  const c = {
    claim: "Subió un 10 %",
    question: "¿En qué año & según quién?",
    summary: "Resumen de Google",
    searchSuggestions: "<div>Búsqueda de Google</div>",
  };
  const url = braveUrl(c.claim, c.question, "es");
  assert.equal(url, "https://search.brave.com/ask?q=" + encodeURIComponent("«Subió un 10 %.» ¿En qué año & según quién?"));
});

test("en inglés usa comillas dobles y respeta la puntuación", () => {
  const url = new URL(braveUrl("It doubled.", "Since when?", "en"));
  assert.equal(url.origin + url.pathname, "https://search.brave.com/ask");
  assert.equal(url.searchParams.get("q"), '"It doubled." Since when?');
});

test("sin pregunta usa una genérica en cada idioma", () => {
  for (const question of [undefined, "", "  "]) {
    const es = new URL(braveUrl("Subió un 10 %", question, "es"));
    assert.equal(es.searchParams.get("q"), "«Subió un 10 %.» ¿Es cierto? Explícalo con fuentes.");
    const en = new URL(braveUrl("It doubled", question, "en"));
    assert.equal(en.searchParams.get("q"), '"It doubled." Is this true? Explain with sources.');
  }
});

test("sin pregunta también recorta la afirmación a 400 caracteres", () => {
  for (const [locale, end] of [["es", "…» ¿Es cierto? Explícalo con fuentes."], ["en", '…" Is this true? Explain with sources.']] as const) {
    const query = new URL(braveUrl("🌍".repeat(500), undefined, locale)).searchParams.get("q")!;
    assert.equal([...query].length, 400);
    assert.ok(query.endsWith(end));
  }
});

test("recorta a 400 caracteres sin partir emojis ni perder la pregunta", () => {
  const url = new URL(braveUrl("🌍".repeat(500), "¿Cuándo?", "es"));
  const query = url.searchParams.get("q")!;
  assert.equal([...query].length, 400);
  assert.ok(query.endsWith("…» ¿Cuándo?"));
});
