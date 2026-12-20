import assert from "node:assert/strict";
import { test } from "node:test";
import { consumeCallStart, consumeInvite } from "../../web/src/lib/server.ts";

function open(t: { after(fn: () => void): void }, href: string) {
  const storage = new Map<string, string>();
  const browser = {
    location: new URL(href),
    history: { state: null, replaceState: (_state: unknown, _title: string, url: URL) => { browser.location = url; } },
    localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
  };
  Object.defineProperty(globalThis, "window", { configurable: true, value: browser });
  t.after(() => { Reflect.deleteProperty(globalThis, "window"); });
  return { browser, storage };
}

test("?inicio=llamada is read once and does not break the invitation", (t) => {
  const { browser, storage } = open(t, "https://beta.invalid/?inicio=llamada&code=a%2Bb&debug=1#x");
  consumeInvite();
  assert.equal(consumeCallStart(), true);
  assert.equal(browser.location.href, "https://beta.invalid/?debug=1#x");
  assert.equal(storage.get("fcl_access_code"), "a+b");
  assert.equal(consumeCallStart(), false);
});

test("any other value starts nothing", (t) => {
  const { browser } = open(t, "https://beta.invalid/?inicio=otra");
  assert.equal(consumeCallStart(), false);
  assert.equal(browser.location.href, "https://beta.invalid/");
});
