import { test } from "node:test";
import assert from "node:assert/strict";
import { perplexityUrl } from "../../web/src/components/model.ts";

test("Perplexity recibe solo la afirmación y la pregunta, sin el resumen ni las sugerencias de Google", () => {
  const c = {
    claim: "Subió un 10 %",
    question: "¿En qué año & según quién?",
    summary: "Resumen de Google",
    searchSuggestions: "<div>Búsqueda de Google</div>",
  };
  const url = perplexityUrl(c.claim, c.question, "es");
  assert.equal(url, "https://www.perplexity.ai/search?q=" + encodeURIComponent("«Subió un 10 %.» ¿En qué año & según quién?"));
});

test("en inglés usa comillas dobles y respeta la puntuación", () => {
  const url = new URL(perplexityUrl("It doubled.", "Since when?", "en"));
  assert.equal(url.searchParams.get("q"), '"It doubled." Since when?');
});

test("recorta a 400 caracteres sin partir emojis ni perder la pregunta", () => {
  const url = new URL(perplexityUrl("🌍".repeat(500), "¿Cuándo?", "es"));
  const query = url.searchParams.get("q")!;
  assert.equal([...query].length, 400);
  assert.ok(query.endsWith("…» ¿Cuándo?"));
});
