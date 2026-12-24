import assert from "node:assert/strict";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { test } from "node:test";
import { WebSocket } from "ws";
import { prepareAudio, watchAudio } from "../../web/src/lib/pcm.ts";
import { ServerLink } from "../../web/src/lib/server.ts";
import { readTokenResponse } from "../../web/src/lib/transcriber.ts";
import { gemini } from "./gemini.ts";
import { createAppServer } from "./index.ts";
import { Session } from "./session.ts";
import { activeVerifier, verify } from "./verify/index.ts";
import { answer, fakeNetwork, geminiBody, json, withConfig } from "./verify/fakes.ts";
import { selectSources } from "./verify/google.ts";
import { readChatCompletion } from "./verify/openrouter.ts";
import { readResponse } from "./verify/responses.ts";

const fact = "El paro registrado bajó en 20.000 personas esta semana en la provincia.";
const input = { claim: fact, quote: fact };

test("a search 429 affects only that check and a permission failure expires after five minutes", async t => {
  t.mock.timers.enable({ apis: ["Date"], now: 100_000 });
  withConfig(t, { verifier: "auto" });
  let status = 429;
  fakeNetwork(t, {
    gemini: () => json({ error: { code: status, message: "billing free tier google_search " + fact } }, status),
    wikipedia: () => json({ query: { search: [] } }),
  });
  const logs: unknown[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => logs.push(args));
  const first = await verify(input);
  assert.equal(first.verifier, "wikipedia");
  assert.equal(activeVerifier(), "google");
  status = 403;
  const second = await verify(input);
  assert.equal(activeVerifier(), "wikipedia");
  assert.doesNotMatch(JSON.stringify([logs, first, second]), /registrado|billing|google_search/);
  t.mock.timers.tick(300001);
  assert.equal(activeVerifier(), "google");
});

test("private URLs and non-web schemes never become evidence in any search adapter", () => {
  const urls = ["file://ine.es/b", "javascript:alert(1)", "https://127.0.0.1/x", "http://[::1]", "http://0x7f000001",
    "http://name.local", "https://site.internal./", "https://a:b@ine.es/", "https://ine.es/x", "http://boe.es/"];
  const expected = urls.slice(-2);
  const list = urls.map(url => ({ url, title: new URL(url).hostname }));
  assert.deepEqual(selectSources(list).map(s => s.url), expected);
  assert.deepEqual(readResponse({ output: [{ type: "web_search_call", results: list }] }).sources.map(s => s.url), expected);
  const annotations = list.map(url_citation => ({ type: "url_citation", url_citation }));
  assert.deepEqual(readChatCompletion({ choices: [{ message: { annotations } }] }).sources.map(s => s.url), expected);
});

test("public errors and service logs exclude request text and provider details", async t => {
  const seen: unknown[] = [];
  t.mock.method(console, "warn", (...args: unknown[]) => seen.push(args));
  const session = new Session(msg => seen.push(msg), {
    detect: async () => { throw Error("Gemini private " + fact); },
    verify: async () => { throw Error("unused"); },
  });
  t.after(() => session.close());
  session.handle({ type: "text_input", text: fact, seq: 1 });
  await new Promise(resolve => setImmediate(resolve));
  assert.match(JSON.stringify(seen), /notice/);
  assert.doesNotMatch(JSON.stringify(seen), /registrado|private|Gemini/);
  await assert.rejects(readTokenResponse(json({ error: "private" }, 429)), /límite de transcripción/);
});

test("the mic context resumes in the gesture, reports interruptions, stale frames and recovery", t => {
  t.mock.timers.enable({ apis: ["Date", "setInterval"], now: 20000 });
  const before = Object.getOwnPropertyDescriptor(globalThis, "AudioContext");
  let resumes = 0;
  class Context extends EventTarget {
    state = "suspended";
    async resume() { resumes++; this.state = "running"; }
  }
  Object.defineProperty(globalThis, "AudioContext", { configurable: true, value: Context });
  t.after(() => {
    if (before) Object.defineProperty(globalThis, "AudioContext", before);
    else Reflect.deleteProperty(globalThis, "AudioContext");
  });
  const ctx = prepareAudio();
  assert.equal(resumes, 1);
  const track = new EventTarget() as MediaStreamTrack;
  const events: boolean[] = [];
  const watch = watchAudio(ctx, track, ok => events.push(ok));
  watch.frame();
  Object.assign(ctx, { state: "interrupted" });
  ctx.dispatchEvent(new Event("statechange"));
  watch.recover();
  assert.equal(resumes, 2);
  watch.frame();
  t.mock.timers.tick(4000);
  watch.frame();
  Object.assign(track, { readyState: "ended" });
  track.dispatchEvent(new Event("ended"));
  watch.stop();
  assert.deepEqual(events, [false, true, false, true, false, true, false]);
});

test("only the last 32 unacknowledged final lines replay, in order, once, and reset discards them", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sockets: Socket[] = [];
  class Socket {
    static OPEN = 1;
    readyState = 1;
    sent: { type: string; seq?: number; resume?: string }[] = [];
    code?: number;
    onopen!: () => void;
    onclose!: (e: { code: number }) => void;
    onmessage!: (e: { data: string }) => void;
    constructor() { sockets.push(this); }
    send(raw: string) { this.sent.push(JSON.parse(raw)); }
    close(code: number) { this.code = code; }
  }
  Object.defineProperty(globalThis, "window", { configurable: true, value: {
    WebSocket: Socket, location: new URL("https://beta.invalid/"), localStorage: { getItem: () => "" },
  } });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  const link = new ServerLink(() => {}, () => link.send({ type: "hello", mode: "manual" }), () => {}, () => {});
  t.after(() => link.close());
  const connect = (through: number) => {
    t.mock.timers.tick(5000);
    const ws = sockets.at(-1)!;
    ws.onopen();
    ws.onmessage({ data: JSON.stringify({ type: "ready", through, resume: "a".repeat(64) }) });
    return ws;
  };
  connect(-1).onclose({ code: 1006 });
  for (let seq = 1; seq <= 40; seq++) link.send({ type: "transcript", kind: "final", seq, text: "prueba" });
  link.send({ type: "transcript", kind: "interim", seq: 41, text: "pendiente" });
  const next = connect(10);
  assert.deepEqual(next.sent.slice(1).map(m => m.seq), Array.from({ length: 30 }, (_, i) => i + 11));
  next.onmessage({ data: '{"type":"ack","seq":40}' });
  next.onclose({ code: 1006 });
  assert.equal(connect(-1).sent.length, 1);
  sockets.at(-1)!.onclose({ code: 1006 });
  link.send({ type: "text_input", seq: 42, text: "olvidar" });
  link.send({ type: "reset" });
  const fresh = connect(-1);
  assert.equal(fresh.sent.length, 1);
  link.send({ type: "reset" });
  fresh.onclose({ code: 1006 }); // lost reset ack: do not reconnect to an old conversation
  const clean = connect(-1);
  assert.equal(clean.sent[0]!.resume, "");
  t.mock.timers.tick(55 * 60000);
  assert.equal(clean.code, 4000);
  clean.onclose({ code: 4000 });
  assert.equal(connect(-1).sent[0]!.resume, "a".repeat(64));
});

test("real sockets resume with an acknowledged sequence, retry an old card, and shut down cleanly", async t => {
  withConfig(t, { detectorStyle: "claims" });
  let calls = 0;
  t.mock.method(gemini().models, "generateContent", async () => {
    if (++calls === 1) return { text: JSON.stringify({ claims: [{ ...input, kind: "cifra", score: .94, gate: "falsable" }] }) };
    return { ...geminiBody({ cites: ["ine.es"] }), text: answer() };
  });
  const server = createAppServer({ accessCode: "prueba" });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { if (server.listening) server.shutdown(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const open = async (resume = "") => {
    const ws = new WebSocket("ws://127.0.0.1:" + address.port + "/ws");
    t.after(() => ws.terminate());
    await once(ws, "open");
    const send = (m: unknown) => ws.send(JSON.stringify(m));
    const wait = (type: string, status?: string) => new Promise<any>((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error("Missing " + type)), 3000);
      const listener = (data: unknown) => {
        const m = JSON.parse(String(data));
        if (m.type !== type || (status && m.claim?.status !== status)) return;
        ws.off("message", listener);
        clearTimeout(timeout);
        resolve(m);
      };
      ws.on("message", listener);
    });
    send({ type: "hello", mode: "manual", code: "prueba", resume });
    return { ws, send, wait, ready: await wait("ready") };
  };
  const a = await open();
  const text = { type: "text_input", text: fact, seq: 1 };
  a.send(text);
  const candidate = await a.wait("claim", "candidate");
  a.ws.terminate();
  await once(a.ws, "close");
  const b = await open(a.ready.resume);
  assert.equal(b.ready.resumed, true);
  assert.equal(b.ready.through, 1);
  b.send(text);
  await b.wait("ack");
  b.send({ type: "check_claim", claimId: candidate.claim.id });
  assert.equal((await b.wait("claim", "done")).claim.id, candidate.claim.id);
  assert.equal(calls, 2);
  const closed = once(b.ws, "close");
  server.shutdown();
  assert.equal((await closed)[0], 1001);
  const docker = await readFile(new URL("../../../Dockerfile", import.meta.url), "utf8");
  assert.match(docker, /CMD \["node", "--import", "tsx", "apps\/server\/src\/index.ts"\]/);
});
