import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../config.ts";
import { finishVerdict, parseGoogleVerdict, reconcileVerdict, verifierInstructions, verifierRequest } from "./google.ts";
import { verify } from "./index.ts";
import { LABEL_RULES, outOfScope } from "./types.ts";

const answer = (scope: string, core: string, details: string, verdict: string) =>
  `ALCANCE: ${scope}\nNUCLEO: ${core}\nDETALLES: ${details}\nVEREDICTO: ${verdict}\nRESUMEN: x\nEXPLICACION: y\nCONTRASTE: z`;
const source = [{ title: "INE", url: "https://www.ine.es/x" }];

test("a ranking or figure that depends on the period, metric or denominator is partly right, not true or false", () => {
  const label = (core: string, details: string, verdict: string) => parseGoogleVerdict(answer("coincide", core, details, verdict)).label;
  assert.equal(label("cierto", "segun_medida", "verdadero"), "en_parte", "first in euros, fifth per head");
  assert.equal(label("cierto", "segun_medida", "falso"), "en_parte");
  assert.equal(label("dudoso", "segun_medida", "falso"), "sin_datos", "an unclear core stays no label");
  assert.equal(label("falso", "segun_medida", "falso"), "contradicho", "false under every measure stays false");
  assert.equal(label("cierto", "según medida", "verdadero"), "en_parte", "the accented spelling is read too");
  assert.equal(label("cierto", "segun_medida", "debatible"), "en_parte");
  assert.equal(parseGoogleVerdict(answer("coincide", "cierto", "segun_medida", "verdadero")).details, "segun_medida");
  // A solid match and a clearly false core keep their verdicts.
  assert.equal(label("cierto", "exactos", "verdadero"), "respaldado");
  assert.equal(label("falso", "inexactos", "falso"), "contradicho");
  assert.equal(reconcileVerdict("contradicho", undefined, "segun_medida"), "en_parte");
  assert.equal(reconcileVerdict("respaldado", undefined, "segun_medida"), "en_parte");
});

test("the verifier prompts ask for en parte when the answer depends on the measure, and for no label on examples", () => {
  for (const prompt of [verifierInstructions(), verifierInstructions("Bing")]) {
    assert.match(prompt, /DETALLES: exactos \| inexactos \| segun_medida \| no_aplica/);
    assert.match(prompt, /denominador/);
    assert.match(prompt, /por habitante/);
    assert.match(prompt, /supuesto o un ejemplo ilustrativo/);
    assert.match(prompt, /esta conversación[^\n]*ALCANCE: no_coincide/);
  }
  assert.match(LABEL_RULES, /en_parte:[^\n]*denominador/);
  assert.match(LABEL_RULES, /supuesto o un ejemplo ilustrativo/);
});

test("an answer that says the example or the remark is out of scope gets no label even with sources", () => {
  const r = finishVerdict(answer("no_coincide", "falso", "no_aplica", "falso"), source, "google");
  assert.equal(r.label, "sin_datos");
});

test("remarks about what was said in this conversation are not checked", () => {
  for (const claim of [
    "El hablante hace referencia al objetivo del 3,5 % del PIB en defensa",
    "La entrevistada menciona la reforma laboral",
    "El moderador alude a la última encuesta del CIS",
    "Quien habla se refiere al acuerdo de financiación autonómica",
    "El hablante ha hablado del precio de la vivienda",
    "El candidato mencionó la inflación",
  ]) assert.ok(outOfScope({ claim, quote: "x" }), claim);
  for (const claim of [
    "El hablante menciona que el paro bajó un 10 % en 2025",
    "El hablante hace referencia a que la deuda supera el 100 % del PIB",
    "El objetivo de gasto en defensa de la OTAN es del 3,5 % del PIB",
    "Pedro Sánchez mencionó la reforma laboral en el Congreso",
    "El hablante estuvo en Bruselas la semana pasada",
  ]) assert.equal(outOfScope({ claim, quote: "x" }), undefined, claim);
});

test("a made-up example or supposition is not checked, a real fact inside the same words is", () => {
  const hypothetical = [
    "si te suben un 4 % el sueldo pagas 300 euros más de IRPF",
    "Supongamos que una familia gana 30.000 euros al año",
    "imagínate que el alquiler sube 100 euros",
    "pongamos por caso que un autónomo factura 2.000 euros",
    "y si a un pensionista le suben la pensión un 3 %, pierde poder adquisitivo",
    "por ejemplo, un trabajador con 1.500 euros cobra 90 euros más",
  ];
  for (const quote of hypothetical) {
    assert.ok(outOfScope({ claim: "Una subida salarial del 4 % supone pagar 300 euros más de IRPF", quote }), quote);
  }
  // A year or a named norm says it is about something real; a rhetorical «si te fijas» is no example.
  assert.equal(outOfScope({ claim: "La ley de vivienda de 2023 limitó las subidas del alquiler al 3 %", quote: "imagina que la ley de vivienda de 2023 limitó al 3 %" }), undefined);
  assert.equal(outOfScope({ claim: "El paro ha bajado del 11 %", quote: "si te fijas el paro ha bajado del 11 %" }), undefined);
  assert.equal(outOfScope({ claim: "El paro ha bajado del 11 %", quote: "el paro ha bajado del 11 %" }), undefined);
});

test("verify returns no label for an example or a remark without calling any engine", async (t) => {
  // Any engine would have to reach the network: fail loudly instead, so this test never spends a call.
  let calls = 0;
  t.mock.method(globalThis, "fetch", async () => {
    calls++;
    throw new Error("network is off in tests");
  });
  const before = config.verifier;
  config.verifier = "wikipedia";
  const aborted = AbortSignal.abort();
  try {
    const r = await verify({ claim: "El hablante hace referencia al objetivo del 3,5 %", quote: "como he dicho antes, el 3,5 %" }, aborted);
    assert.equal(r.label, "sin_datos");
    assert.deepEqual(r.sources, []);
    assert.match(r.summary, /conversación/);
    const h = await verify({ claim: "Una subida del 4 % supone 300 euros más de IRPF", quote: "si te suben un 4 % pagas 300 euros más" }, aborted);
    assert.equal(h.label, "sin_datos");
    assert.match(h.summary, /supuesto o un ejemplo/);
  } finally {
    config.verifier = before;
  }
  assert.equal(calls, 0);
});

test("the verifier request carries the session's date when one is given", () => {
  assert.match(verifierRequest({ claim: "c", quote: "q", today: "2025-11-05" }), /^Fecha de hoy: 2025-11-05\n/);
  assert.match(verifierRequest({ claim: "c", quote: "q" }), new RegExp(`^Fecha de hoy: ${new Date().toISOString().slice(0, 10)}\\n`));
});
