import { test } from "node:test";
import assert from "node:assert/strict";
import { completedInterimText, isSameClaim, normalize, quoteInPage, splitSentences, textAroundQuote } from "./text.ts";
import { parseJsonObject } from "./gemini.ts";
import { parseGoogleVerdict } from "./verify/google.ts";

test("normalize unifies decimals, accents and punctuation", () => {
  assert.equal(normalize("El paro está en el 10,5%, ¿no?"), "el paro esta en el 10.5% no");
  assert.equal(normalize("Fin de frase."), "fin de frase");
});

test("only completed sentences can trigger a check from an interim transcript", () => {
  assert.equal(completedInterimText("Estamos en un mínimo de muertes por violencia"), "");
  assert.equal(completedInterimText("El IPC subió un 3.5 por ciento. El paro de marzo"), "El IPC subió un 3.5 por ciento.");
  assert.equal(completedInterimText("El IPC subió un 3.5"), "");
  assert.equal(completedInterimText("Estamos en un mínimo de muertes por violencia."), "");
});

test("same claim reworded is a duplicate", () => {
  assert.ok(
    isSameClaim(
      "La tasa de paro en España es del 10,5 % en 2026",
      "En España la tasa de paro es del 10,5% en 2026",
    ),
  );
});

test("different numbers are different claims", () => {
  assert.ok(!isSameClaim("El paro en España es del 11 %", "El paro en España es del 20 %"));
});

test("unrelated claims are not duplicates", () => {
  assert.ok(!isSameClaim("España tiene 49 millones de habitantes", "El Real Madrid ganó la Champions en 2024"));
});

test("quoteInPage ignores case, accents and punctuation", () => {
  const page = "Según el INE, la población de España alcanzó los 49,1 millones de habitantes en 2025.";
  assert.ok(quoteInPage("la poblacion de españa alcanzo los 49,1 millones", page));
  assert.ok(!quoteInPage("la población de España alcanzó los 50 millones", page));
  assert.ok(!quoteInPage("INE", page), "very short quotes never count");
});

test("parseJsonObject handles fences and prose", () => {
  assert.deepEqual(parseJsonObject('Aquí tienes:\n```json\n{"label":"respaldado"}\n```'), { label: "respaldado" });
  assert.equal(parseJsonObject("sin json"), undefined);
});

test("claims about the same year can contradict each other", () => {
  assert.ok(!isSameClaim("El paro en España fue del 11% en 2026", "El paro en España fue del 20% en 2026"));
  assert.ok(!isSameClaim("La Junta censura películas de izquierda", "La Junta no censura películas de izquierda"));
});


test("Google must explicitly confirm that sources answer the claim", () => {
  const verdict = "VEREDICTO: falso\nRESUMEN: La normativa vigente dice otra cosa.";
  assert.equal(parseGoogleVerdict("**ALCANCE:** coincide\n" + verdict).scopeMatches, true);
  assert.equal(parseGoogleVerdict("ALCANCE: no_coincide\n" + verdict).scopeMatches, false);
  assert.equal(parseGoogleVerdict(verdict).scopeMatches, false);
});

test("verification context keeps the qualifier around the current quote", () => {
  const older = "La cuota subió. " + "texto anterior ".repeat(60);
  const recent = "Si subiera el salario un 5 %, hipotéticamente la cuota subió. Es un ejemplo.";
  assert.equal(textAroundQuote(older + recent, "La cuota subió.", older.length).endsWith(recent), true);
  assert.equal(textAroundQuote("Una frase breve.", "frase reescrita"), "Una frase breve.");
  assert.equal(textAroundQuote(older, "frase reescrita"), "");
});

test("sentences for per-sentence detection keep every word and glue tiny pieces", () => {
  const text = "Llegaron más de 80.000 personas el 30 y el 31 de julio. ¿No? Eso es. El paro bajó al 10,5 % en marzo, según el INE.";
  const parts = splitSentences(text);
  assert.equal(parts.length, 2);
  assert.equal(parts.join(" "), text);
  assert.ok(parts[1]?.startsWith("El paro"));
  const long = Array.from({ length: 40 }, (_, i) => `dato ${i}, `).join("") + "fin.";
  for (const p of splitSentences(long)) assert.ok(p.length <= 330);
  assert.equal(splitSentences(long).join(" ").replace(/\s+/g, " "), long.replace(/\s+/g, " ").trim());
});
