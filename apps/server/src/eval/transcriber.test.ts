import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { LiveServerMessage, Session } from "@google/genai";
import { pcmLevel, readTokenResponse, Transcriber } from "../../../web/src/lib/transcriber.ts";

test("empty and HTML token errors report the HTTP status and only 401 requests an invitation", async () => {
  let rejected = 0;
  const parse = (status: number, body: string) =>
    readTokenResponse(new Response(body, { status }), () => rejected++);
  for (const body of ["", "<html>Bad gateway</html>"]) {
    await assert.rejects(parse(502, body), { message: "El servidor no responde (HTTP 502)" });
  }
  await assert.rejects(parse(503, '{"error":"En mantenimiento"}'), /En mantenimiento/);
  assert.equal(rejected, 0);
  await assert.rejects(parse(401, ""), /Código de invitación necesario o no válido/);
  await assert.rejects(parse(401, '{"error":"Invitación caducada"}'), /Invitación caducada/);
  assert.equal(rejected, 2);
});

// Test the real callbacks and rotation clock without requesting credentials or sending audio.
async function fixture(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const received: string[] = [];
  const errors: string[] = [];
  const closed: number[] = [];
  const sessions: Session[] = [];
  const transcriber = new Transcriber({
    onInterim: text => received.push("pending " + text),
    onFinal: text => received.push("final " + text),
    onError: text => errors.push(text),
    onStatus: () => {},
  });
  const bridge = transcriber as unknown as {
    open(): Promise<Session>;
    onMessage(m: LiveServerMessage, from: Session): void;
  };
  bridge.open = async () => {
    const id = sessions.length;
    const session = { sendRealtimeInput() {}, close() { closed.push(id); } } as unknown as Session;
    sessions.push(session);
    return session;
  };
  await transcriber.start();
  function send(id: number, text: string, final = false) {
    const field = final ? "inputTranscription" : "interimInputTranscription";
    bridge.onMessage({ serverContent: { [field]: { text } } } as unknown as LiveServerMessage, sessions[id]!);
  }
  async function rotate() {
    t.mock.timers.tick(9 * 60_000);
    await new Promise(r => setImmediate(r));
    assert.equal(sessions.length, 2);
  }
  return { send, rotate, transcriber, received, errors, closed };
}

test("the end of the speech comes from the API's offset, or from the silence when there is none", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: 50_000 });
  const ends: (number | undefined)[] = [];
  const transcriber = new Transcriber({
    onInterim: (_, end) => ends.push(end), onFinal: (_, __, end) => ends.push(end), onError: () => {}, onStatus: () => {},
  });
  t.after(() => transcriber.stop());
  const session = { sendRealtimeInput() {}, close() {} } as unknown as Session;
  const bridge = transcriber as unknown as { open(): Promise<Session>; onMessage(m: unknown, from: Session): void };
  bridge.open = async () => session;
  await transcriber.start();
  const chunk = (sample: number) => {
    transcriber.sendAudio(Buffer.from(new Int16Array(1600).fill(sample).buffer).toString("base64"));
    t.mock.timers.tick(100);
  };
  const says = (field: string, over: object = {}) => bridge.onMessage({ serverContent: { [field]: { text: "Hola.", ...over } } }, session);
  for (let i = 0; i < 5; i++) chunk(6000);
  says("interimInputTranscription");
  for (let i = 0; i < 3; i++) chunk(0);
  says("interimInputTranscription");
  says("inputTranscription", { endOffset: "0.450s" });
  assert.deepEqual(ends, [undefined, 50_400, 50_450]);
});

test("rotation preserves a late final before the next stream, without promoting partial text", async (t) => {
  const h = await fixture(t);
  h.send(0, "Perú");
  await h.rotate();
  h.send(1, "La siguiente");
  h.send(1, "La siguiente intervención", true);
  h.send(1, "Ahora");
  h.send(1, "Ahora bien");
  for (let n = 1; n <= 4; n++) {
    t.mock.timers.tick(3500);
    h.send(0, "Perú " + n);
  }
  assert.deepEqual(h.closed, []);
  h.send(0, "Estuve en Perú", true);
  assert.deepEqual(h.received, ["pending Perú", "final Estuve en Perú", "final La siguiente intervención", "pending Ahora bien"]);
  assert.deepEqual(h.errors, []);
  h.transcriber.stop();
  t.mock.timers.tick(30000);
});

test("a silent old connection releases the next stream with a warning and ignores obsolete replies", async (t) => {
  const h = await fixture(t);
  h.send(0, "No confirmado");
  await h.rotate();
  h.send(1, "Nuevo");
  t.mock.timers.tick(5100);
  h.send(0, "Demasiado tarde", true);
  assert.deepEqual(h.closed, [0]);
  assert.deepEqual(h.received, ["pending No confirmado", "pending Nuevo"]);
  assert.equal(h.errors.length, 1);
  h.transcriber.stop();
});

/** 100 ms of 16 kHz PCM16 at a constant level (0 to 1), base64 as the microphone sends it. */
function chunk(level: number): string {
  const buf = Buffer.alloc(3200);
  for (let i = 0; i < 1600; i++) buf.writeInt16LE(Math.round(level * 32767) * (i % 2 ? 1 : -1), 2 * i);
  return buf.toString("base64");
}

async function longUtterance(t: TestContext) {
  t.mock.timers.enable({ apis: ["setTimeout", "Date"] });
  const opened: Session[] = [];
  const transcriber = new Transcriber({ onInterim() {}, onFinal() {}, onError() {}, onStatus() {} });
  const bridge = transcriber as unknown as { open(): Promise<Session>; onMessage(m: LiveServerMessage, from: Session): void };
  bridge.open = async () => {
    const s = { sendRealtimeInput() {}, close() {} } as unknown as Session;
    opened.push(s);
    return s;
  };
  await transcriber.start();
  const say = (text: string, final = false) => bridge.onMessage(
    { serverContent: { [final ? "inputTranscription" : "interimInputTranscription"]: { text } } } as unknown as LiveServerMessage,
    opened.at(-1)!,
  );
  /** Feeds `seconds` of audio, 100 ms at a time, moving the clock with it. */
  const audio = async (level: number, seconds: number) => {
    for (let i = 0; i < seconds * 10; i++) {
      t.mock.timers.tick(100);
      transcriber.sendAudio(chunk(level));
    }
    await new Promise((r) => setImmediate(r));
  };
  return { transcriber, opened, say, audio };
}

test("pcmLevel reads the loudness of 16-bit audio", () => {
  assert.equal(pcmLevel(chunk(0)), 0);
  assert.ok(Math.abs(pcmLevel(chunk(0.1)) - 0.1) < 0.001);
});

test("a long utterance is closed at the first pause after a minute", async (t) => {
  const h = await longUtterance(t);
  h.say("Empieza a hablar");
  await h.audio(0.1, 50);
  await h.audio(0, 0.3); // a pause before the minute does not cut
  await h.audio(0.1, 15);
  assert.equal(h.opened.length, 1);
  await h.audio(0, 0.3);
  assert.equal(h.opened.length, 2);
  h.transcriber.stop();
  t.mock.timers.tick(30_000);
});

test("speech with no pause is closed anyway, and a final restarts the clock", async (t) => {
  const h = await longUtterance(t);
  h.say("Uno");
  await h.audio(0.1, 50);
  h.say("Uno dos", true);
  await h.audio(0.1, 60);
  assert.equal(h.opened.length, 1, "the final closed the first utterance");
  h.say("Tres");
  await h.audio(0.1, 99);
  assert.equal(h.opened.length, 1);
  await h.audio(0.1, 1.5);
  assert.equal(h.opened.length, 2);
  h.transcriber.stop();
  t.mock.timers.tick(30_000);
});

test("a clean rotation never holds up fresh text", async (t) => {
  const h = await fixture(t);
  h.send(0, "Ya confirmado", true);
  await h.rotate();
  h.send(1, "Nuevo turno");
  assert.deepEqual(h.received, ["final Ya confirmado", "pending Nuevo turno"]);
  assert.deepEqual(h.errors, []);
  h.transcriber.stop();
});
