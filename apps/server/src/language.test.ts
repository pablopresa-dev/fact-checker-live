import assert from "node:assert/strict";
import { test } from "node:test";
import { LiveServerMessage, type Session } from "@google/genai";
import { Transcriber } from "../../web/src/lib/transcriber.ts";

const events = { onInterim() {}, onFinal() {}, onStatus() {}, onError() {} };
const flush = () => new Promise<void>((resolve) => setImmediate(resolve));

test("the token request posts a JSON language preference including explicit auto", async (t) => {
  const requests: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/token");
    assert.equal(init.method, "POST");
    assert.equal(new Headers(init.headers).get("content-type"), "application/json");
    requests.push(JSON.parse(String(init.body)));
    return Response.json({ error: "mock" }, { status: 400 });
  });
  for (const codes of [undefined, ["en-US"], []]) {
    await assert.rejects(new Transcriber(events, codes).start(), /mock/);
  }
  assert.deepEqual(requests, [{ languageCodes: ["es-ES"] }, { languageCodes: ["en-US"] }, { languageCodes: [] }]);
});

test("rapid language changes discard stale connections and preserve pending finals in order", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const received: string[] = [];
  const transcriber = new Transcriber({ ...events, onFinal: (text) => received.push(text) });
  const bridge = transcriber as unknown as {
    open(codes: readonly string[]): Promise<Session>;
    onMessage(message: LiveServerMessage, from: Session): void;
  };
  const sessions: Session[] = [];
  const opened: string[] = [];
  const closed: number[] = [];
  bridge.open = async (codes) => {
    const id = sessions.length;
    opened.push(codes.join());
    const session = { sendRealtimeInput() {}, close() { closed.push(id); } } as unknown as Session;
    sessions.push(session);
    return session;
  };
  const say = (index: number, text: string, final = false) => {
    const field = final ? "inputTranscription" : "interimInputTranscription";
    const message = new LiveServerMessage();
    message.serverContent = { [field]: { text } };
    bridge.onMessage(message, sessions[index]!);
  };
  try {
    await transcriber.start();
    say(0, "Primera");
    transcriber.setLanguageCodes(["es-ES"]);
    assert.deepEqual(opened, ["es-ES"]);
    transcriber.setLanguageCodes(["en-US"]);
    transcriber.setLanguageCodes([]);
    await flush();
    assert.deepEqual(opened, ["es-ES", "en-US", ""]);
    assert.deepEqual(closed, [1]);
    say(2, "Segunda frase", true);
    say(2, "Otra");
    transcriber.setLanguageCodes(["en-US"]);
    assert.equal(opened.length, 3);
    assert.deepEqual(received, []);
    say(0, "Primera frase", true);
    await flush();
    assert.deepEqual(opened, ["es-ES", "en-US", "", "en-US"]);
    say(3, "Last sentence", true);
    say(2, "Otra frase", true);
    assert.deepEqual(received, ["Primera frase", "Segunda frase", "Otra frase", "Last sentence"]);
  } finally {
    transcriber.stop();
    t.mock.timers.tick(30_000);
  }
});
