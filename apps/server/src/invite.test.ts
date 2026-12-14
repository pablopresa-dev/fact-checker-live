import assert from "node:assert/strict";
import { test } from "node:test";
import { consumeInvite, ServerLink } from "../../web/src/lib/server.ts";
import { Transcriber } from "../../web/src/lib/transcriber.ts";

test("the browser consumes the link, waits after 4401 and uses the new code on both transports", async (t) => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const sockets: Socket[] = [];
  class Socket {
    onclose?: (event: { code: number }) => void;
    onmessage?: (event: { data: string }) => void;
    constructor(readonly url: URL) { sockets.push(this); }
    close() {}
  }
  const storage = new Map<string, string>();
  const browser = {
    location: new URL("https://beta.invalid/app?lang=es&code=a%2Bb#inicio"),
    history: { replaceState: (_state: unknown, _title: string, url: URL) => { browser.location = url; } },
    localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
    WebSocket: Socket,
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  consumeInvite();
  assert.equal(browser.location.href, "https://beta.invalid/app?lang=es#inicio");
  assert.equal(storage.get("fcl_access_code"), "a+b");

  let denied = 0;
  const statuses: boolean[] = [];
  const link = new ServerLink(() => {}, () => {}, (ready) => statuses.push(ready), () => denied++);
  t.after(() => link.close());
  assert.equal(sockets[0]?.url.href, "wss://beta.invalid/ws?code=a%2Bb");
  sockets[0]!.onclose!({ code: 4401 });
  t.mock.timers.tick(10_000);
  assert.equal(denied, 1);
  assert.equal(sockets.length, 1);
  link.enter(" nueva ");
  assert.equal(sockets[1]?.url.searchParams.get("code"), "nueva");
  sockets[1]!.onmessage!({ data: '{"type":"ready"}' });
  assert.deepEqual(statuses, [false, true]);

  sockets[1]!.onclose!({ code: 1006 }); // A normal retry is pending when the token fails.
  t.mock.method(globalThis, "fetch", async (url: string, init: RequestInit) => {
    assert.equal(url, "/api/token");
    assert.equal(new Headers(init.headers).get("X-Access-Code"), "nueva");
    return new Response("", { status: 401 });
  });
  const transcriber = new Transcriber({
    onInterim() {}, onFinal() {}, onError() {}, onStatus() {},
    onAuthError() { denied++; link.close(); },
  });
  await assert.rejects(transcriber.start(), /Código de invitación/);
  t.mock.timers.tick(10_000);
  assert.equal(denied, 2);
  assert.equal(sockets.length, 2);
});
