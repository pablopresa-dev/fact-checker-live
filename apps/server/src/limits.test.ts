import assert from "node:assert/strict";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { test } from "node:test";
import type { Claim, ClientMsg, ServerMsg, UiLocale } from "@fcl/shared";
import { WebSocket } from "ws";
import { detectClaims } from "./detector.ts";
import { createAppServer } from "./index.ts";
import { Budget, chargeSearch, DAILY_NOTICE, dailyNotice, Limits, networkKey, NETWORK_NOTICE, networkNotice, searchBudget, settings } from "./limits.ts";
import { validMessage } from "./protocol.ts";
import { Session } from "./session.ts";
import { fakeNetwork, geminiBody, json, withConfig } from "./verify/fakes.ts";
import { verify } from "./verify/index.ts";

const production = settings({ NODE_ENV: "production" });
const tick = () => new Promise(resolve => setImmediate(resolve));

test("direct Cloud Run trusts only the last address and local servers ignore forwarding", () => {
  const peer = (xff: string, cloud = true) => networkKey({
    headers: { "x-forwarded-for": xff }, socket: { remoteAddress: "192.0.2.1" },
  } as unknown as IncomingMessage, cloud);
  assert.equal(peer("1.2.3.4, 203.0.113.2"), peer("9.9.9.9, 203.0.113.2"));
  assert.notEqual(peer("1.2.3.4, 203.0.113.2"), peer("1.2.3.4, 203.0.113.3"));
  assert.equal(peer("1.2.3.4", false), peer("9.9.9.9", false));
  assert.equal(peer("9.9.9.9, bad"), peer("", false));
  assert.doesNotMatch(peer("203.0.113.2"), /203\.0/);
});

test("session, rolling network and UTC service quotas across reconnects and midnight", t => {
  t.mock.timers.enable({ apis: ["Date"], now: 1000 });
  const limits = new Limits({ ...production, tokens: 1, tokensDaily: 2, token: 3, checks: 2,
    manual: 1, deep: 1, deepSession: 1, detect: 1 });
  const net = limits.network("a");
  assert.equal(net.token(), undefined);
  assert.equal(limits.network("a").token(), NETWORK_NOTICE);
  t.mock.timers.tick(60000);
  assert.equal(net.token(), undefined);
  t.mock.timers.tick(60000);
  assert.equal(net.token(), NETWORK_NOTICE);
  assert.equal(limits.network("b").token(), undefined);
  assert.equal(limits.network("c").token(), DAILY_NOTICE);
  const one = new Budget(net);
  assert.equal(one.reserve("verify", true), undefined);
  assert.match(one.reserve("verify", true)!, /manuales/);
  assert.equal(one.reserve("verify", false), undefined);
  assert.equal(new Budget(limits.network("a")).reserve("verify", true), NETWORK_NOTICE);
  t.mock.timers.tick(3600000);
  assert.equal(new Budget(net).reserve("deep", true), undefined);
  assert.equal(new Budget(net).reserve("deep", true), DAILY_NOTICE);
  assert.equal(one.reserve("detect", false), undefined);
  assert.equal(one.reserve("detect", false), DAILY_NOTICE);
  t.mock.timers.tick(86400000);
  assert.equal(net.token(), undefined);
  assert.equal(one.reserve("detect", false), undefined);
  assert.throws(() => settings({ DAILY_SEARCH: "-1" }));
});

test("all wire fields are checked before dispatch, including the forthcoming wrap_up", () => {
  for (const v of [null, [], 2, {}, { type: "hello", mode: "bad" }, { type: "hello", mode: "auto", code: [] },
    { type: "set_brief", brief: { participants: [null] } }, { type: "set_brief", brief: { vocabulary: [123] } },
    { type: "check_recent", windowMs: Infinity }, { type: "check_claim", claimId: "x".repeat(129) },
    { type: "text_input", seq: NaN, text: "hi" }, { type: "text_input", seq: 3, text: "x".repeat(12001) },
    { type: "transcript", seq: 1, kind: "final", text: "a", speechAgoMs: -1 },
    { type: "wrap_up", want: ["bad"] }, { type: "wrap_up", want: "topics" }]) assert.equal(validMessage(v), false);
  assert.ok(validMessage({ type: "wrap_up", want: ["topics", "ground"] }));
  assert.ok(validMessage({ type: "transcript", seq: 1, text: "a", kind: "final", speaker: "yo" }));
});

test("the close of a conversation spends from the same limits, and a malformed request reaches nobody", async t => {
  const limits = new Limits({ ...production, detect: 1 });
  const asked: string[] = [];
  const sent: ServerMsg[] = [];
  const session = new Session(msg => sent.push(msg), {
    detect: async () => [],
    verify: async () => { throw Error(); },
    wrapUp: {
      topics: async claims => { asked.push("topics"); return { temas: claims.map((_, i) => ({ id: `a${i + 1}`, tema: "ciencia" })) }; },
      ground: async () => { asked.push("ground"); return {}; },
    },
  }, { budget: new Budget(limits.network("test")) });
  t.after(() => session.close());
  const claims = (session as unknown as { claims: Map<string, Claim> }).claims;
  const add = (id: string) => claims.set(id, { id, claim: `Dato ${id}.`, quote: "", score: 1, kind: "hecho", status: "done", label: "respaldado", sources: [],
    trigger: "auto", surface: true, segSeq: 1, speculative: false, timings: {}, createdAt: 1 });
  const ask = async (msg: unknown) => {
    if (validMessage(msg)) session.handle(msg as ClientMsg);
    await tick();
    await tick();
    return sent.at(-1);
  };
  add("uno");
  for (const want of [undefined, [], "topics", ["bad"], ["topics", "topics"], ["topics", "ground", "topics"], [{}]]) await ask({ type: "wrap_up", want });
  assert.deepEqual(asked, []);
  assert.deepEqual(await ask({ type: "wrap_up", want: ["topics"] }), { type: "wrap_up", status: "done", topics: { uno: "ciencia" } });
  add("dos");
  const last = await ask({ type: "wrap_up", want: ["ground"] });
  assert.deepEqual(last, { type: "wrap_up", status: "error", note: DAILY_NOTICE });
  assert.deepEqual(asked, ["topics"], "over the daily limit no model is called");
  assert.equal(limits.take("detect"), false);
});

test("production requires a code, checks origin and shares failed attempts between WS and token", async t => {
  const old = { ...process.env };
  t.after(() => { process.env = old; });
  process.env.NODE_ENV = "production";
  delete process.env.ALLOW_OPEN_ACCESS;
  assert.throws(() => createAppServer({ accessCode: "" }), /ACCESS_CODE/);
  process.env.ALLOW_OPEN_ACCESS = "true";
  createAppServer({ accessCode: "" }).close();
  const server = createAppServer({ accessCode: "ok", limits: new Limits({ ...production, failures: 1, sockets: 1, messages: 3 }),
    createToken: async () => ({ token: "fake", config: {}, model: "test" }) });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const host = "127.0.0.1:" + address.port;
  const token = (headers: Record<string, string>) => fetch("http://" + host + "/api/token", { method: "POST", headers });
  assert.equal((await token({ Origin: "https://other.com", "X-Access-Code": "ok" })).status, 403);
  assert.equal((await token({ Origin: "https://" + host, "X-Access-Code": "ok" })).status, 200);
  const open = async (origin?: string, query = "") => {
    const ws = new WebSocket("ws://" + host + "/ws" + query, { origin });
    t.after(() => ws.terminate());
    await once(ws, "open");
    return ws;
  };
  const closed = async (ws: WebSocket) => (await once(ws, "close", { signal: AbortSignal.timeout(3000) }))[0];
  assert.equal(await closed(await open("https://evil.com")), 4403);
  const hello = JSON.stringify({ type: "hello", mode: "manual", code: "ok" });
  const ws = await open();
  ws.send(hello);
  assert.equal(JSON.parse(String((await once(ws, "message"))[0])).type, "ready");
  assert.equal(await closed(await open()), 4429);
  ws.send("null"); ws.send("{"); ws.send(hello);
  assert.equal(await closed(ws), 4429);
  const big = await open();
  big.send("x".repeat(65537));
  assert.equal(await closed(big), 1009);
  const bad = await open(undefined, "?code=ok");
  bad.send(JSON.stringify({ type: "hello", mode: "manual" }));
  assert.equal(await closed(bad), 4401);
  assert.equal((await token({})).status, 429);
});

test("a forced check waits for the active detector, repeated clicks coalesce and reset does not restore the budget", async t => {
  const budget = new Budget(new Limits({ ...production, manual: 1 }).network("test"));
  const calls: boolean[] = [];
  let finish!: () => void;
  const session = new Session(() => {}, {
    detect: async input => {
      calls.push(!!input.forced);
      if (!input.forced) await new Promise<void>(done => { finish = done; });
      return [];
    },
    verify: async () => { throw Error(); },
  }, { budget });
  t.after(() => session.close());
  const ask = () => session.handle({ type: "check_recent", windowMs: 60000 });
  session.handle({ type: "text_input", text: "El paro es del 12 por ciento.", seq: 1 });
  ask(); ask();
  assert.deepEqual(calls, [false]);
  finish();
  await tick();
  assert.deepEqual(calls, [false, true]);
  session.handle({ type: "reset" });
  assert.match(budget.reserve("verify", true)!, /manuales/);
});

test("the detector has an output ceiling and both search lanes and retries share a single cap", async t => {
  withConfig(t, { verifyFast: true, detectorStyle: "sentences" });
  const calls = fakeNetwork(t, { gemini: () => json(geminiBody({ text: "{}" })) });
  await detectClaims({ fresh: "El paro es del doce por ciento. ".repeat(240), context: "" });
  assert.equal(JSON.parse(calls[0]!.body).generationConfig.maxOutputTokens, 4096);
  const limits = new Limits({ ...production, search: 1 });
  const input = { claim: "El paro es del doce por ciento.", quote: "El paro es del doce por ciento." };
  const check = () => searchBudget.run(() => limits.take("search"), () => verify(input));
  await check();
  await assert.rejects(check(), /límite/);
  assert.equal(calls.length, 2);
});

test("manual checks share the five slots, and only one deep check runs and consumes its allowance", async t => {
  withConfig(t, { verifyDeep: true });
  const budget = new Budget(new Limits({ ...production, deepSession: 1 }).network("office"));
  const ids = new Set<string>();
  const notes: string[] = [];
  const finish: (() => void)[] = [];
  let deepCalls = 0;
  let endDeep!: () => void;
  const session = new Session(m => {
    if (m.type === "claim") ids.add(m.claim.id);
    if (m.type === "notice") notes.push(m.text);
  }, {
    detect: async ({ fresh }) => [{ claim: fresh, quote: fresh, score: .99, kind: "cifra" }],
    verify: async () => {
      await new Promise<void>(done => finish.push(done));
      return { label: "sin_datos", verifier: "google", summary: "Sin datos", sources: [] };
    },
    verifyDeep: async () => {
      deepCalls++;
      await new Promise<void>(done => { endDeep = done; });
      return { label: "sin_datos", verifier: "google", summary: "Sin datos", sources: [], pagesRead: 0 };
    },
  }, { budget });
  t.after(() => session.close());
  session.handle({ type: "hello", mode: "manual" });
  for (let seq = 1; seq <= 6; seq++) {
    session.handle({ type: "text_input", text: `Hubo ${40 + seq} visitantes.`, seq });
    await tick();
  }
  for (const claimId of ids) session.handle({ type: "check_claim", claimId });
  assert.equal(finish.length, 5);
  finish[0]!();
  await tick();
  assert.equal(finish.length, 6);
  for (const done of finish) done();
  await tick();
  const deepen = (i: number) => session.handle({ type: "check_deep", claimId: [...ids][i]! });
  deepen(0);
  deepen(1);
  assert.equal(deepCalls, 1);
  endDeep();
  await tick();
  deepen(1);
  assert.equal(deepCalls, 1);
  assert.match(notes.join(), /en marcha.*agotado/);
});

test("the daily share of each network has production defaults and no limit in development", () => {
  assert.deepEqual([production.searchDaily, production.deepDaily, production.detectDaily], [500, 15, 5000]);
  const local = settings({ IP_DEEP_PER_DAY: "2" });
  assert.deepEqual([local.searchDaily, local.deepDaily, local.detectDaily], [Infinity, 2, Infinity]);
});

test("a network that spends its daily share stops alone, across sessions, until midnight UTC", t => {
  t.mock.timers.enable({ apis: ["Date"], now: 86400000 - 1000 });
  const limits = new Limits({ ...production, searchDaily: 1, deepDaily: 1, detectDaily: 1 });
  const spend = {
    search: (key: string, locale?: UiLocale) => limits.network(key).take("search", locale),
    deep: (key: string, locale?: UiLocale) => new Budget(limits.network(key)).reserve("deep", true, locale),
    detect: (key: string, locale?: UiLocale) => new Budget(limits.network(key)).reserve("detect", false, locale),
  };
  for (const [kind, take] of Object.entries(spend)) {
    assert.equal(take("a"), undefined, kind);
    assert.equal(take("a"), NETWORK_NOTICE, kind);
    assert.equal(take("a", "en"), networkNotice("en"), kind);
    assert.equal(take("b"), undefined, kind);
  }
  t.mock.timers.tick(1000);
  for (const [kind, take] of Object.entries(spend)) assert.equal(take("a"), undefined, kind);
});

test("what the service refuses gets the daily notice and is not counted in the network", () => {
  for (const kind of ["search", "deep", "detect"] as const) {
    const max = { ...production, [kind]: 1, [`${kind}Daily`]: 1 };
    const limits = new Limits(max);
    assert.equal(limits.network("a").take(kind), undefined);
    const b = limits.network("b");
    assert.equal(b.take(kind), DAILY_NOTICE);
    assert.equal(b.take(kind, "en"), dailyNotice("en"));
    max[kind] = 2;
    assert.equal(b.take(kind), undefined, `${kind}: the refusals left the share of the network intact`);
    assert.equal(b.take(kind), NETWORK_NOTICE);
  }
});

test("the card and the notice name the limit that ran out, in the language of the session", async t => {
  withConfig(t, { verifyCache: false });
  const run = async (limits: Limits, key: string, locale: UiLocale) => {
    const cards = new Map<string, Claim>();
    const notices: string[] = [];
    const session = new Session(m => {
      if (m.type === "claim") cards.set(m.claim.id, structuredClone(m.claim));
      if (m.type === "notice") notices.push(m.text);
    }, {
      detect: async ({ fresh }) => [{ claim: fresh, quote: fresh, score: .99, kind: "cifra" }],
      verify: async () => {
        chargeSearch();
        return { label: "sin_datos", verifier: "google", summary: "Sin datos", sources: [] };
      },
    }, { budget: new Budget(limits.network(key)) });
    t.after(() => session.close());
    session.handle({ type: "hello", mode: "auto", locale });
    session.handle({ type: "text_input", text: "Hubo 41 visitantes.", seq: 1 });
    await tick();
    await tick();
    const [card] = cards.values();
    return { status: card?.status, note: card?.note, notices };
  };
  for (const locale of ["en", "es"] as const) {
    const net = new Limits({ ...production, searchDaily: 1 });
    assert.equal((await run(net, "a", locale)).status, "done");
    assert.deepEqual(await run(net, "a", locale), { status: "error", note: networkNotice(locale), notices: [networkNotice(locale)] });
    assert.equal((await run(net, "b", locale)).status, "done");
    const service = new Limits({ ...production, search: 0 });
    assert.deepEqual(await run(service, "a", locale), { status: "error", note: dailyNotice(locale), notices: [dailyNotice(locale)] });
  }
});
