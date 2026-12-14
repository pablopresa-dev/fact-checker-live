import { test } from "node:test";
import assert from "node:assert/strict";
import type { Source } from "@fcl/shared";
import {
  finishVerdict,
  MALFORMED_SUMMARY,
  parseGoogleVerdict,
  shouldRetryVerdict,
  verifierInstructions,
  verifierRequest,
  verifierRetryRequest,
  verifyWithRetry,
  type VerifierAttempt,
} from "./google.ts";

const lines = (scope = "coincide", verdict = "verdadero", summary = "El INE da un 10,6 % de paro.") =>
  `ALCANCE: ${scope}\nNUCLEO: cierto\nDETALLES: exactos\nVEREDICTO: ${verdict}\nRESUMEN: ${summary}\nEXPLICACION: Coincide con la EPA.\nCONTRASTE: Consenso.`;
const ine: Source[] = [{ title: "ine.es", url: "https://www.ine.es/epa", lean: "oficial", tag: "Oficial" }];
const input = { claim: "El paro está en el 10,6 %", quote: "el paro está en el diez coma seis", today: "2026-12-14" };

test("ALCANCE: coincide is read with a trailing dot or a short remark, never from no_coincide", () => {
  for (const scope of ["coincide.", "coincide", "coincide (mismo periodo)", "Coincide;", "coincide - las fuentes tratan el mismo dato"]) {
    assert.equal(parseGoogleVerdict(lines(scope)).scopeMatches, true, scope);
  }
  assert.equal(parseGoogleVerdict("**ALCANCE:** coincide.\n" + lines().split("\n").slice(1).join("\n")).scopeMatches, true);
  for (const scope of ["no_coincide", "no_coincide.", "coincide | no_coincide", "coincidencia parcial", "coincide_parcial"]) {
    assert.equal(parseGoogleVerdict(lines(scope)).scopeMatches, false, scope);
  }
});

test("a raw tool call leaking as the answer never reaches the card", () => {
  for (const text of [
    'call:google:search{queries:["paro EPA tercer trimestre 2026"]}',
    'call:google:search{"queries":["paro EPA 2026"]}',
    '```tool_code\nprint(google_search.search(queries=["paro 2026"]))\n```',
    "{roto: sin cerrar",
    "El paro bajó, según varias fuentes, pero no sigo el formato.",
    "",
  ]) {
    const parsed = parseGoogleVerdict(text);
    assert.equal(parsed.malformed, true, text);
    assert.equal(parsed.label, "sin_datos", text);
    assert.equal(parsed.summary, MALFORMED_SUMMARY, text);
    const card = finishVerdict(text, ine, "google");
    assert.equal(card.summary, MALFORMED_SUMMARY, text);
    assert.equal(card.label, "sin_datos");
    assert.doesNotMatch(JSON.stringify(card), /call:|google:search|tool_code|queries/, text);
  }
});

test("a tool call inside the verdict or the summary line is malformed; inside the explanation it is dropped", () => {
  const leakSummary = parseGoogleVerdict(lines("coincide", "verdadero", 'call:google:search{queries:["x"]}'));
  assert.equal(leakSummary.malformed, true);
  assert.equal(leakSummary.summary, MALFORMED_SUMMARY);
  assert.equal(parseGoogleVerdict(lines("coincide", 'call:google:search{queries:["x"]}')).malformed, true);

  const leakExplanation = parseGoogleVerdict(lines().replace("Coincide con la EPA.", 'call:google:search{queries:["x"]}'));
  assert.equal(leakExplanation.malformed, undefined);
  assert.equal(leakExplanation.label, "respaldado");
  assert.equal(leakExplanation.explanation, undefined);
});

test("well-formed answers and plain JSON answers are not malformed", () => {
  const ok = parseGoogleVerdict(lines());
  assert.equal(ok.malformed, undefined);
  assert.equal(ok.label, "respaldado");
  assert.equal(ok.summary, "El INE da un 10,6 % de paro.");
  const json = parseGoogleVerdict('{"scope":"coincide","label":"falso","summary":"El INE da otra cifra."}');
  assert.equal(json.malformed, undefined);
  assert.equal(json.label, "contradicho");
  assert.equal(json.scopeMatches, true);
});

test("a retry is due for an unreadable answer or a concrete verdict without cited sources, and only then", () => {
  assert.equal(shouldRetryVerdict('call:google:search{queries:["x"]}', ine), true);
  assert.equal(shouldRetryVerdict(lines(), []), true, "verdict from memory");
  assert.equal(shouldRetryVerdict(lines("coincide", "falso"), []), true);
  assert.equal(shouldRetryVerdict(lines(), ine), false);
  assert.equal(shouldRetryVerdict(lines("coincide", "sin_datos"), []), false, "no data is an honest answer");
  assert.equal(shouldRetryVerdict(lines("no_coincide", "falso"), []), false, "out of scope is settled without sources");
});

function stub(...answers: (VerifierAttempt | Error)[]) {
  const calls: boolean[] = [];
  const attempt = async (retry: boolean): Promise<VerifierAttempt> => {
    calls.push(retry);
    const next = answers[calls.length - 1];
    if (!next) throw new Error("unexpected extra call");
    if (next instanceof Error) throw next;
    return next;
  };
  return { attempt, calls };
}

test("a good first answer makes a single call", async () => {
  const { attempt, calls } = stub({ text: lines(), sources: ine });
  const r = await verifyWithRetry(attempt, "google");
  assert.deepEqual(calls, [false]);
  assert.equal(r.label, "respaldado");
});

test("a malformed answer is retried once with the stricter request and the retry's verdict is used", async () => {
  const { attempt, calls } = stub({ text: 'call:google:search{queries:["paro"]}', sources: [] }, { text: lines(), sources: ine });
  const r = await verifyWithRetry(attempt, "google");
  assert.deepEqual(calls, [false, true]);
  assert.equal(r.label, "respaldado");
  assert.equal(r.summary, "El INE da un 10,6 % de paro.");
});

test("a verdict without sources is retried once; a second failure ends with no label and no third call", async () => {
  const { attempt, calls } = stub({ text: lines(), sources: [] }, { text: lines(), sources: [] });
  const r = await verifyWithRetry(attempt, "google");
  assert.deepEqual(calls, [false, true]);
  assert.equal(r.label, "sin_datos");
  assert.match(r.summary, /no devolvió fuentes/);
});

test("two malformed answers end in the clean message, never raw text", async () => {
  const { attempt, calls } = stub({ text: "call:google:search{q}", sources: [] }, { text: "```json\n{roto", sources: [] });
  const r = await verifyWithRetry(attempt, "google");
  assert.deepEqual(calls, [false, true]);
  assert.equal(r.summary, MALFORMED_SUMMARY);
});

test("a malformed retry after a readable first answer keeps the first answer", async () => {
  const { attempt } = stub({ text: lines(), sources: [] }, { text: "call:google:search{q}", sources: [] });
  const r = await verifyWithRetry(attempt, "google");
  assert.match(r.summary, /no devolvió fuentes/);
});

test("a failing retry falls back to the first answer, but an abort is not swallowed", async () => {
  const failing = stub({ text: "call:google:search{q}", sources: [] }, new Error("503"));
  assert.equal((await verifyWithRetry(failing.attempt, "google")).summary, MALFORMED_SUMMARY);

  const controller = new AbortController();
  const aborted = stub({ text: "call:google:search{q}", sources: [] }, { text: lines(), sources: ine });
  const first = aborted.attempt;
  const abortingAttempt = async (retry: boolean) => {
    const out = await first(retry);
    controller.abort(new Error("cancelled"));
    return out;
  };
  await assert.rejects(verifyWithRetry(abortingAttempt, "google", controller.signal), /cancelled/);
  assert.deepEqual(aborted.calls, [false], "no retry after the abort");

  const controller2 = new AbortController();
  const abortDuringRetry = async (retry: boolean): Promise<VerifierAttempt> => {
    if (!retry) return { text: "call:google:search{q}", sources: [] };
    controller2.abort();
    throw new Error("aborted");
  };
  await assert.rejects(verifyWithRetry(abortDuringRetry, "google", controller2.signal), /aborted/);
});

test("the retry request insists on the search and on the seven plain lines", () => {
  const retry = verifierRetryRequest(input);
  assert.ok(retry.startsWith(verifierRequest(input)));
  assert.match(retry, /obligatoriamente la búsqueda de Google/);
  assert.match(retry, /siete líneas/);
  assert.match(retry, /sin bloques de código/);
  assert.match(retry, /llamadas a herramientas/);
  assert.match(verifierRetryRequest(input, "Bing"), /búsqueda de Bing/);
});

test("the verifier prompt prefers primary official sources and human checkers over videos, forums and AI summaries", () => {
  const prompt = verifierInstructions();
  assert.match(prompt, /Prioriza fuentes primarias oficiales \(BOE, INE, ministerios, OCDE, Eurostat, sentencias\)/);
  assert.match(prompt, /verificadores humanos/);
  assert.match(prompt, /YouTube, foros o resumidores automáticos de IA/);
});
