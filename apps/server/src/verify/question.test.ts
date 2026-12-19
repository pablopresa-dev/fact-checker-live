import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { suggestQuestion, type Questioned } from "./question.ts";
import { UNDATED_BASE_SUMMARY } from "./summary-checks.ts";

const ask = (claim: string, over: Partial<Questioned> = {}) =>
  suggestQuestion({ claim, quote: claim, label: "contradicho", summary: "Las fuentes dan otro dato.", ...over });

test("the question is about the date, source, territory, measure or comparison that is missing, and it agrees", () => {
  const cases: [string, string, Partial<Questioned>?][] = [
    ["El paro en España es del 12,2 %.", "¿A qué fecha exacta corresponde ese 12,2 %?"],
    ["El agujero era de 5.000 millones.", "¿A qué fecha exacta corresponden esos 5.000 millones?"],
    ["El hospital costó 1 millón de euros.", "¿A qué fecha exacta corresponde ese millón?"],
    ["España tiene más de cuarenta y ocho millones de habitantes", "¿A qué fecha exacta corresponden esos cuarenta y ocho millones?"],
    ["Se contrataron 50.000 funcionarios.", "¿A qué fecha exacta corresponde esa cifra de 50.000 funcionarios?"],
    ["La recaudación aumentó un 40 %.", "¿Con qué fecha se compara ese aumento del 40 %?"],
    ["El paro bajó al 11 %.", "¿A qué fecha exacta corresponde ese 11 %?"],
    ["La deuda pasó de 4.000 millones a 12.000.", "¿De qué fecha es cada cifra, la de partida y la final?"],
    ["En 2023 el paro fue del 12,2 %.", "¿De qué fuente sale ese 12,2 %?"],
    ["En 2023 se construyeron 90.000 viviendas.", "¿A qué territorio corresponde esa cifra de 90.000 viviendas?", { summary: "En España se terminaron 89.000 viviendas en 2023." }],
    ["España es el país que más gasta en sanidad de Europa.", "¿Esa comparación se hace en cifras totales, por habitante o en porcentaje del PIB?", { summary: "Es quinta en gasto por habitante." }],
    ["El turismo batió un récord.", "¿Desde qué año se mide ese récord?"],
    ["La ley permite echar a un okupa en 48 horas.", "¿En qué norma y en qué artículo figura eso?", { kind: "ley" }],
    ["Marta Gil dijo que el paro bajó.", "¿De qué fecha y de qué medio es esa declaración?", { about: "dicho" }],
    ["El club tenía 5.000 socios y se ha triplicado.", "¿De qué fecha exacta es la cifra de partida?", { label: "sin_datos", doubtful: true, summary: UNDATED_BASE_SUMMARY }],
  ];
  for (const [claim, question, over] of cases) assert.equal(ask(claim, over), question, claim);
});

test("two checks that disagree on the year are asked about the year", () => {
  const second = { label: "contradicho", summary: "El INE da un 11,8 % en 2023." } as const;
  assert.equal(ask("El paro es del 12,2 %.", { label: "respaldado", summary: "El INE da un 12,2 % en 2022.", second }), "¿Ese 12,2 % es de 2022 o de 2023?");
  assert.equal(ask("El paro es del 12,2 %.", { label: "respaldado" }), undefined, "a confirmed claim needs no question");
});

test("no question for a supposition, a promise, a joke, what the check found to be no datum, or with nothing concrete to ask", () => {
  for (const claim of [
    "Si te suben un 4 % el sueldo, pagas más.", "Supongamos que el paro es del 20 %.", "Vamos a construir 100.000 viviendas.", "Bajaremos el IVA al 5 %.",
    "El IVA será del 5 %.", "Sí claro, y España tiene 900 millones de habitantes, no te fastidia.", "Creo que el paro está en el 20 %.",
    "El hospital de Lorca cerró.", "El tren llegó a las 10 de la mañana.", "Hace 20 años que pasó.", "El artículo 47 reconoce la vivienda.",
    "El salario es de mil ciento ochenta y cuatro euros.",
  ]) assert.equal(ask(claim), undefined, claim);
  assert.equal(ask("Se construyen 100.000 viviendas.", { label: "sin_datos", verifier: "google" }), undefined);
  assert.ok(ask("Se construyen 100.000 viviendas.", { label: "sin_datos", verifier: "google", doubtful: true }));
  assert.equal(ask("Marta Gil nunca dijo eso.", { about: "dicho" }), undefined);
});

test("over the phrases of eval/, every question is short and only holds figures that were said", () => {
  const root = new URL("../../../../eval/", import.meta.url);
  const lines = (file: string) => readFileSync(new URL(file, root), "utf8").split("\n").filter((l) => l.trim()).map((l) => JSON.parse(l) as { text?: string; texto?: string });
  const said = ["detector.es.jsonl", "careo-replays/sexta/feijoo-1.jsonl", "careo-replays/sexta/sanchez-2.jsonl"].flatMap(lines).flatMap((r) => r.text ?? r.texto ?? []);
  const asked = said.flatMap((claim) => {
    const question = ask(claim);
    return question ? [{ claim, question }] : [];
  });
  assert.ok(said.length > 100 && asked.length > 20);
  for (const { claim, question } of asked) {
    assert.match(question, /^¿.+\?$/);
    assert.ok(question.split(" ").length <= 18, question);
    for (const n of question.match(/\d+(?:[.,]\d+)*/g) ?? []) assert.ok(claim.includes(n), `${question} << ${claim}`);
    assert.doesNotMatch(question, /mentira|falso|miente|engañ/i);
  }
});
