import { test } from "node:test";
import assert from "node:assert/strict";
import { config } from "../config.ts";
import { verifyDeep } from "./deep.ts";
import { fastInstructions } from "./fast.ts";
import { answer, fakeNetwork, geminiBody, json, later, sse, withConfig } from "./fakes.ts";
import { verifierInstructions } from "./google.ts";
import { verify, type VerifyInput, type VerifyOutcome, type VerifyPartial } from "./index.ts";
import { ONLY_SAID_SUMMARY, onlySaid } from "./only-said.ts";

const FUNDS = "Cuando habla de extranjeros, habla de los fondos buitre extranjeros que acumulan cientos de miles de viviendas";
const SAID = "Ada Colau pronunció esta frase dirigida a Santiago Abascal durante el debate electoral a cuatro de noviembre de 2026.";
const MIXED = "Ada Colau pronunció esta frase en el debate, pero el Banco de España cifra en 180.000 las viviendas de esos fondos.";
const QUOTE = "Ada Colau dijo que los fondos buitre acumulan cientos de miles de viviendas";
const asInput = (claim: string, about?: VerifyInput["about"]): VerifyInput => ({ claim, quote: claim, today: "2026-12-15", ...(about && { about }) });

const whole = (summary: string) => json(geminiBody({ text: answer({ summary }), cites: ["rtve.es"], finish: "STOP" }));
const five = (summary: string) => json(geminiBody({ text: answer({ summary }).split("\n").slice(0, 5).join("\n"), cites: ["rtve.es"], finish: "STOP" }));
type T = Parameters<typeof fakeNetwork>[0];

async function usual(t: T, input: VerifyInput, summary: string) {
  t.mock.restoreAll();
  const calls = fakeNetwork(t, { gemini: () => whole(summary) });
  withConfig(t, { verifyFast: false, verifyStream: false });
  return { calls, result: await verify(input) };
}

async function lanes(t: T, input: VerifyInput, summaries: { fast: string; usual: string }, usualMs = 60) {
  t.mock.restoreAll();
  const calls = fakeNetwork(t, {
    gemini: (url, init) => url.includes(config.fastModel)
      ? later(60 - Math.min(usualMs, 60), () => five(summaries.fast), init?.signal)
      : later(usualMs, () => whole(summaries.usual), init?.signal),
  });
  withConfig(t, { verifyFast: true, verifyStream: false });
  const early: VerifyOutcome[] = [];
  return { calls, early, result: await verify(input, undefined, { onFirst: (r) => early.push(r) }) };
}

async function deep(t: T, input: VerifyInput, summary: string) {
  t.mock.restoreAll();
  const url = "https://www.rtve.es/debate";
  fakeNetwork(t, {
    gemini: () => json(geminiBody({ text: answer({ summary }), cites: ["rtve.es"], finish: "STOP" }, {
      urlContextMetadata: { urlMetadata: [{ retrievedUrl: url, urlRetrievalStatus: "URL_RETRIEVAL_STATUS_SUCCESS" }] },
    })),
  });
  withConfig(t, { verifyDeep: true });
  return verifyDeep(input);
}

test("usual lane: proof that it was said is no verdict, and costs no extra call", async (t) => {
  const { calls, result } = await usual(t, asInput(FUNDS), SAID);
  assert.equal(result.label, "sin_datos");
  assert.equal(result.summary, ONLY_SAID_SUMMARY);
  assert.equal(result.explanation, undefined);
  assert.equal(result.doubtful, true, "«Profundizar» can still settle it");
  assert.equal(calls.length, 1);
});

test("fast lane: it cannot win with it, and the usual check gives the verdict", async (t) => {
  const { calls, early, result } = await lanes(t, asInput(FUNDS), { fast: SAID, usual: "El Banco de España cifra en 180.000 esas viviendas." });
  assert.deepEqual(early, [], "nothing is shown before the usual check ends");
  assert.deepEqual([result.label, result.from], ["respaldado", undefined]);
  assert.equal(result.summary, "El Banco de España cifra en 180.000 esas viviendas.");
  assert.equal(result.second, undefined);
  assert.equal(calls.length, 2);
});

test("both lanes: whichever ends first, two proofs that it was said are no verdict", async (t) => {
  for (const usualMs of [60, 0]) {
    const { result } = await lanes(t, asInput(FUNDS), { fast: SAID, usual: SAID }, usualMs);
    assert.deepEqual([result.label, result.summary], ["sin_datos", ONLY_SAID_SUMMARY]);
  }
});

test("a fast verdict with a fact is not confirmed by a usual check that only found that it was said", async (t) => {
  const { result } = await lanes(t, asInput(FUNDS), { fast: "El Banco de España cifra en 180.000 esas viviendas.", usual: SAID });
  assert.deepEqual([result.label, result.from, result.unconfirmed, result.agreed], ["respaldado", "fast", "no_data", undefined]);
});

test("«Profundizar»: the same", async (t) => {
  const result = await deep(t, asInput(FUNDS), SAID);
  assert.deepEqual([result.label, result.summary, result.pagesRead], ["sin_datos", ONLY_SAID_SUMMARY, 1]);
});

test("a claim about a real quote, and a summary that also gives the fact, keep their verdict everywhere", async (t) => {
  const cases = [[asInput(QUOTE, "dicho"), SAID], [asInput(QUOTE), SAID], [asInput(FUNDS), MIXED], [asInput(FUNDS, "hecho"), MIXED]] as const;
  for (const [input, summary] of cases) {
    const fast = await lanes(t, input, { fast: summary, usual: summary });
    assert.deepEqual([fast.early[0]!.from, fast.early[0]!.label], ["fast", "respaldado"]);
    for (const r of [(await usual(t, input, summary)).result, fast.result, await deep(t, input, summary)]) {
      assert.deepEqual([r.label, r.summary], ["respaldado", summary]);
    }
  }
});

test("a streamed headline never shows the verdict that is going to be discarded", async (t) => {
  fakeNetwork(t, {
    gemini: () => {
      const lines = answer({ summary: SAID }).split("\n");
      return sse([{ text: `${lines.slice(0, 5).join("\n")}\n`, cites: ["rtve.es"] }, { text: lines.slice(5).join("\n"), finish: "STOP" }]);
    },
  });
  withConfig(t, { verifyFast: false, verifyStream: true });
  const seen: VerifyPartial[] = [];
  const result = await verify(asInput(FUNDS), undefined, { onPartial: (p) => seen.push(p) });
  assert.deepEqual(seen.filter((p) => p.kind === "headline"), [{ kind: "headline", label: "sin_datos", summary: ONLY_SAID_SUMMARY }]);
  assert.equal(result.label, "sin_datos");
});

test("summaries that only prove that it was said", () => {
  const PARO = "El paro bajó un 10 %";
  for (const [claim, summary] of [
    [FUNDS, "Ada Colau pronunció exactamente esa frase durante el debate electoral a cuatro frente a Santiago Abascal."],
    [FUNDS, "Ada Colau realizó exactamente esa declaración interpelando a Santiago Abascal durante el debate electoral a cuatro del 26N."],
    [FUNDS, "Ada Colau, candidata del Frente Amplio, pronunció estas palabras en el debate del 26 de noviembre, dirigiéndose a Abascal."],
    [FUNDS, "Durante el debate, Ada Colau pronunció la frase «los fondos buitre acumulan cientos de miles de viviendas»."],
    [FUNDS, "La frase fue pronunciada por Ada Colau en el debate electoral."],
    [FUNDS, "Ada Colau lo dijo así en la entrevista."],
    [PARO, "Pedro Sánchez afirmó en el debate que el paro bajó un 10 %."],
    [PARO, "Pedro Sánchez ha dicho que el paro ha bajado un 10 % durante esta entrevista."],
  ] as const) assert.equal(onlySaid({ claim }, "respaldado", summary), true, summary);
});

test("in doubt, the verdict stays", () => {
  const PARO = "El paro bajó un 10 %";
  for (const [claim, summary] of [
    [FUNDS, MIXED],
    [FUNDS, "Ada Colau pronunció esta frase en el debate y los fondos acumulan esas viviendas."],
    [FUNDS, "Ada Colau pronunció esta frase en el debate, los grandes fondos poseen 2000 viviendas."],
    [FUNDS, "Ada Colau pronunció esta frase sobre unos fondos que poseen esas viviendas."],
    [FUNDS, "Ada Colau no pronunció esta frase en el debate."],
    [PARO, "Sánchez afirmó en el debate que el paro bajó un 10 %, y la EPA lo confirma."],
    [PARO, "Sánchez afirmó en el debate que el paro bajó un 10 %; fue un 9,8 %."],
    [PARO, "Sánchez afirmó en el debate sin respaldo oficial que el paro bajó un 10 %."],
    [PARO, "El INE afirmó que el paro bajó un 10 %."],
    [PARO, "La ministra anunció en una entrevista de enero que el paro bajó un 10 %."],
    ["El debate empezó a las 22:00", "La Academia de Televisión organizó el debate a las 22:00."],
  ] as const) assert.equal(onlySaid({ claim }, "respaldado", summary), false, summary);
  assert.equal(onlySaid({ claim: PARO }, "contradicho", "Sánchez afirmó en el debate que el paro subió."), false);
});

test("claims about words, requests, criticisms, positions and votes are left alone", () => {
  for (const claim of [
    QUOTE, "Feijóo pidió la dimisión de Sánchez", "Abascal criticó a Colau en el debate", "El PP ha votado en contra de la subida",
    "El interlocutor habló de Barcelona en el debate", "Feijóo reprocha a Sánchez no haber contestado", "Vox propone derogar la ley",
    "La frase «puedo prometer y prometo» es de Suárez",
  ]) assert.equal(onlySaid({ claim }, "respaldado", SAID), false, claim);
  assert.equal(onlySaid({ claim: FUNDS, about: "dicho" }, "respaldado", SAID), false);
  assert.equal(onlySaid({ claim: "El INE dice que el paro bajó", about: "hecho" }, "respaldado", SAID), true, "the detector's word goes first");
});

test("the rule is in the instructions of both lanes", () => {
  for (const text of [verifierInstructions(), fastInstructions()]) assert.match(text, /solo encuentras que esa frase se pronunció/);
  assert.doesNotMatch(fastInstructions(), /EXPLICACION|CONTRASTE|siete|En la explicación/);
});
