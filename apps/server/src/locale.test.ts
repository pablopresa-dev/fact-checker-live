import assert from "node:assert/strict";
import { once } from "node:events";
import { test } from "node:test";
import type { Claim, ServerMsg } from "@fcl/shared";
import { WebSocket } from "ws";
import { Connections } from "./continuity.ts";
import { detectClaims } from "./detector.ts";
import { createAppServer } from "./index.ts";
import { Budget, Limits, settings } from "./limits.ts";
import { validMessage } from "./protocol.ts";
import { Session } from "./session.ts";
import { fakeNetwork, geminiBody, json, withConfig } from "./verify/fakes.ts";
import { cleanGround, groundRequest, type GroundInput } from "./wrap-up.ts";

const tick = () => new Promise(resolve => setImmediate(resolve));
const claim = "The unemployment rate fell to 5% in 2023.";
const detected = { quote: claim, claim, kind: "cifra", score: 0.98 } as const;

test("hello accepts an optional locale and set_locale requires a supported one", () => {
  const hello = { type: "hello", mode: "auto" };
  assert.ok(validMessage(hello));
  assert.ok(!validMessage({ type: "set_locale" }));
  for (const locale of ["en", "es", "EN", "fr", "", null, 1, ["en"]]) {
    const valid = locale === "es" || locale === "en";
    assert.equal(validMessage({ ...hello, locale }), valid);
    assert.equal(validMessage({ type: "set_locale", locale }), valid);
  }
});

test("a resumed conversation keeps its latest locale unless hello explicitly changes it", t => {
  const pool = new Connections();
  t.after(() => pool.stop());
  const net = new Limits(settings({})).network("test");
  const socket = () => ({ terminate() {} } as WebSocket);
  const hello = { type: "hello", mode: "auto", resume: "" } as const;
  const chat = pool.attach(socket(), hello, net);
  assert.equal(chat.session.locale, "es");
  chat.handle({ type: "set_locale", locale: "en" });
  pool.detach(chat.ws!, chat, 1006);
  const resumed = pool.attach(socket(), { ...hello, resume: chat.key }, net);
  assert.equal(resumed.session.locale, "en");
  assert.equal(pool.attach(socket(), { ...hello, resume: chat.key, locale: "es" }, net).session.locale, "es");
});

test("the detector requests English claims and keeps the original quote in either style", async t => {
  withConfig(t, { detectorStyle: "sentences" });
  const quote = "En 2023 el paro bajó al 5%.";
  const row = { ...detected, quote, gate: "falsable", sujeto: "claro", reserva: "ninguna" };
  const result = { frases: [{ n: 1, tipo: "hecho", afirmaciones: [row] }], claims: [row] };
  const calls = fakeNetwork(t, { gemini: () => json(geminiBody({ text: JSON.stringify(result) })) });
  for (const forced of [false, true]) {
    const [d] = await detectClaims({ context: "", fresh: quote, locale: "en", forced });
    assert.equal(d?.claim, claim);
    assert.equal(d?.quote, quote);
    assert.equal(d?.hold, undefined);
    assert.equal(d?.score, detected.score);
    assert.match(calls.at(-1)!.body, /natural English.*quote verbatim/);
  }
  const input = { context: "", fresh: quote, today: "2026-12-20" };
  await detectClaims(input);
  await detectClaims({ ...input, locale: "es" });
  assert.equal(calls[2]!.body, calls[3]!.body);
  assert.doesNotMatch(calls[2]!.body, /natural English/);
});

test("set_locale reaches detection, verification, questions and wrap-up in one session", async t => {
  const inputs: (string | undefined)[] = [];
  const cards: Claim[] = [];
  const sent: ServerMsg[] = [];
  const session = new Session(msg => {
    sent.push(msg);
    if (msg.type === "claim") cards.push(structuredClone(msg.claim));
  }, {
    detect: async input => { inputs.push(input.locale); return [detected]; },
    verify: async input => {
      inputs.push(input.locale);
      return { label: "contradicho", summary: "The rate was 6%.", sources: [], verifier: "google" };
    },
  });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "manual", locale: "en" });
  session.handle({ type: "text_input", text: claim, seq: 1 });
  await tick();
  assert.match(cards[0]!.note!, /Manual mode/);
  session.handle({ type: "check_claim", claimId: cards[0]!.id });
  await tick();
  assert.deepEqual(inputs, ["en", "en"]);
  assert.match(cards.at(-1)!.question!, /source.*5%/);
  session.handle({ type: "wrap_up", want: ["ground"] });
  await tick();
  const last = sent.at(-1);
  assert.ok(last?.type === "wrap_up" && last.note?.includes("at least two"));
  session.handle({ type: "set_locale", locale: "es" });
  session.handle({ type: "wrap_up", want: ["ground"] });
  await tick();
  const es = sent.at(-1);
  assert.ok(es?.type === "wrap_up" && es.note?.startsWith("Hacen falta"));
});

test("English common ground keeps call attribution, question punctuation and factual checks", () => {
  const input: GroundInput = { locale: "en", call: true, people: [], claims: [
    { id: "a", claim: "The train costs less.", label: "respaldado", who: "yo" },
    { id: "b", claim: "The bus costs less.", label: "contradicho", who: "llamada" },
    { id: "c", claim: "The train takes 40 minutes.", label: "respaldado" },
  ] };
  assert.match(String(groundRequest(input).config?.systemInstruction), /conversational English/);
  const result = cleanGround({
    titulares: ["You both agree.", "The train costs less."],
    preguntas: ["How would you travel?"],
    opuestas: [{ a: "a1", b: "a2" }],
    yo: { acierta: { texto: "The train is cheaper.", afirmaciones: ["a1"] } },
    llamada: { sobra: { texto: "The bus isn’t cheaper.", afirmaciones: ["a2"] } },
    claro: [{ texto: "The train takes 30 minutes.", afirmaciones: ["a3"] },
      { texto: "The train takes 40 million minutes.", afirmaciones: ["a3"] },
      { texto: "The train takes 40 minutes.", afirmaciones: ["a3"] }],
    abierto: ["Whether comfort matters more than cost."],
  }, input);
  assert.equal(result?.headline, "The train costs less.");
  assert.equal(result.question, "How would you travel?");
  assert.deepEqual(result.sides.map(s => s.name), ["You", "The call"]);
  assert.match(result.sides[1]!.loose!, /hold up/);
  assert.deepEqual(result.agreed, [{ text: "The train takes 40 minutes.", claimIds: ["c"] }]);
  assert.equal(result.open.length, 1);
});

test("English limits, queue and failed checks use session language", async t => {
  const budget = new Budget(new Limits({ ...settings({}), detect: 0, checks: 0 }).network("test"));
  assert.match(budget.reserve("detect", false, "en")!, /^Daily limit reached/);
  assert.match(budget.reserve("verify", true, "en")!, /^This network has reached/);
  withConfig(t, { maxVerifyPerMin: 0, verifyBurst: 0 });
  const cards: Claim[] = [];
  const session = new Session(msg => {
    if (msg.type === "claim") cards.push(structuredClone(msg.claim));
  }, { detect: async () => [detected], verify: async () => { throw Error("private"); } });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "auto", locale: "en" });
  session.handle({ type: "text_input", seq: 1, text: claim });
  await tick();
  assert.match(cards.at(-1)!.note!, /^In queue/);
  session.handle({ type: "check_claim", claimId: cards.at(-1)!.id });
  await tick();
  assert.match(cards.at(-1)!.note!, /^Could not check this claim/);
});

test("WebSocket authentication and message limits use the selected locale", async t => {
  const server = createAppServer({ accessCode: "ok", limits: new Limits({ ...settings({}), messages: 2 }) });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  for (const code of ["wrong", "ok"]) {
    const ws: WebSocket = new WebSocket("ws://127.0.0.1:" + address.port + "/ws");
    t.after(() => ws.terminate());
    await once(ws, "open");
    const closed = once(ws, "close", { signal: AbortSignal.timeout(3000) });
    ws.send(JSON.stringify({ type: "hello", mode: "manual", locale: code === "ok" ? "es" : "en", code }));
    if (code === "ok") {
      ws.send(JSON.stringify({ type: "set_locale", locale: "en" }));
      ws.send(JSON.stringify({ type: "reset" }));
    }
    const [status, reason] = await closed;
    assert.equal(status, code === "ok" ? 4429 : 4401);
    assert.match(String(reason), code === "ok" ? /Too many messages/ : /invitation code/);
  }
});
