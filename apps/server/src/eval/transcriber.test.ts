import { test, type TestContext } from "node:test";
import assert from "node:assert/strict";
import type { LiveServerMessage, Session } from "@google/genai";
import { Transcriber } from "../../../web/src/lib/transcriber.ts";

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

test("a clean rotation never holds up fresh text", async (t) => {
  const h = await fixture(t);
  h.send(0, "Ya confirmado", true);
  await h.rotate();
  h.send(1, "Nuevo turno");
  assert.deepEqual(h.received, ["final Ya confirmado", "pending Nuevo turno"]);
  assert.deepEqual(h.errors, []);
  h.transcriber.stop();
});
