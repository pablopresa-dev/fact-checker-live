import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { test } from "node:test";
import { SERVICES, appAddress, appOrigins, meetingAt, originsOf, recent, startAddress } from "../meetings.js";

const dir = new URL("../", import.meta.url);
const read = (name) => readFileSync(new URL(name, dir), "utf8");
const MEET = "https://meet.google.com/abc-defg-hij";

test("recognises meeting pages by their address", () => {
  const same = [
    [MEET, "meet:abc-defg-hij"],
    [`${MEET}?authuser=1#x`, "meet:abc-defg-hij"],
    ["https://app.zoom.us/wc/12345678901/join?pwd=x", "zoom:12345678901"],
    ["https://app.zoom.us/wc/12345678901/start", "zoom:12345678901"],
    ["https://zoom.us/wc/join/12345678901", "zoom:12345678901"],
    ["https://teams.microsoft.com/l/meetup-join/19%3ameeting_x%40thread.v2/0?context=y", "teams:19:meeting_x@thread.v2"],
    ["https://teams.microsoft.com/v2/?meetingjoin=true#/l/meetup-join/19:meeting_x@thread.v2/0", "teams:19:meeting_x@thread.v2"],
    ["https://teams.live.com/meet/9312345678901?p=x", "teams:9312345678901"],
    ["https://teams.cloud.microsoft/light-meetings/launch?coords=abc", "teams:abc"],
  ];
  for (const [address, key] of same) assert.equal(meetingAt(address)?.key, key, address);
});

test("ignores home pages, lookalikes and anything that is not https", () => {
  for (const address of [
    "https://meet.google.com/",
    "https://meet.google.com/landing",
    "https://meet.google.com/new",
    "https://meet.google.com/abc-defg-hij/extra",
    "https://app.zoom.us/wc/home",
    "https://zoom.us/pricing",
    "https://zoom.us/j/12345678901",
    "https://teams.microsoft.com/",
    "https://teams.microsoft.com/v2/",
    "https://teams.microsoft.com/dl/launcher/launcher.html?url=%2Fl%2Fmeetup-join%2Fx",
    "https://meet.google.com.ejemplo.com/abc-defg-hij",
    "https://ejemplo.com/meet.google.com/abc-defg-hij",
    "https://ejemplo.com/?u=https://meet.google.com/abc-defg-hij",
    "https://meet.google.com@ejemplo.com/abc-defg-hij",
    "https://xmeet.google.com/abc-defg-hij",
    "https://falsozoom.us/wc/12345678901/join",
    "https://teams.microsoft.com.ejemplo.com/meet/9312345678901",
    "https://meet.google.com:8443/abc-defg-hij",
    "http://meet.google.com/abc-defg-hij",
    "no es una dirección",
  ]) assert.equal(meetingAt(address), undefined, address);
});

test("accepts only https or this computer as the application's address", () => {
  assert.equal(appAddress(" http://127.0.0.1:8795 "), "http://127.0.0.1:8795/");
  assert.equal(appAddress("http://localhost:5173/"), "http://localhost:5173/");
  assert.equal(appAddress("https://beta.invalid/app?code=secreto#x"), "https://beta.invalid/app");
  for (const bad of ["", "127.0.0.1:8795", "http://beta.invalid/", "http://localhost.ejemplo.com/", "http://127.0.0.1.ejemplo.com/",
    "http://localhost@ejemplo.com/", "https://ana:clave@beta.invalid/", "javascript:alert(1)", "file:///C:/x", "chrome://settings"])
    assert.equal(appAddress(bad), undefined, bad);
  assert.equal(startAddress("http://127.0.0.1:8795/"), "http://127.0.0.1:8795/?inicio=llamada");
  assert.deepEqual(appOrigins("https://beta.invalid/"), []);
});

test("a meeting is forgotten after twelve hours", () => {
  const hour = 3_600_000;
  assert.deepEqual(recent([["a", 0], ["b", 2 * hour]], 13 * hour), [["b", 2 * hour]]);
});

test("the package asks for exactly the documented permissions and has no remote code", () => {
  const manifest = JSON.parse(read("manifest.json"));
  assert.deepEqual(manifest.permissions, ["scripting", "storage"]);
  const optional = [...Object.keys(SERVICES).flatMap(originsOf), "http://127.0.0.1/*", "http://localhost/*"];
  assert.deepEqual(manifest.optional_host_permissions, optional);
  for (const key of ["host_permissions", "optional_permissions", "content_scripts", "externally_connectable", "web_accessible_resources", "content_security_policy"])
    assert.equal(manifest[key], undefined, key);

  const section = /## Aviso de reunión[\s\S]*?(?=\n## )/.exec(readFileSync(new URL("../../README.md", dir), "utf8"))?.[0] ?? "";
  for (const permission of [...manifest.permissions, ...optional.map((o) => o.slice(0, -2))])
    assert.ok(section.includes(`\`${permission}\``), `README: ${permission}`);

  for (const file of readdirSync(dir).filter((f) => /\.(js|html)$/.test(f)))
    assert.doesNotMatch(read(file), /\bfetch\(|XMLHttpRequest|WebSocket|sendBeacon|\beval\(|new Function|import\(|(?:src|href)="(?:https?:)?\/\//, file);
});

/** A browser with only what background.js uses. Nothing is real here. */
function fakeChrome() {
  const event = () => {
    const listeners = [];
    return { addListener: (fn) => listeners.push(fn), fire: (...args) => Promise.all(listeners.map((fn) => fn(...args))) };
  };
  const area = () => {
    const data = {};
    return { data, get: async (key) => ({ [key]: data[key] }), set: async (value) => void Object.assign(data, value) };
  };
  const state = { granted: new Set(), tabs: [], injected: [], created: [], updated: [], focused: [], injectable: true };
  return {
    state,
    runtime: { id: "yo", onMessage: event(), onInstalled: event(), openOptionsPage: async () => {} },
    action: { onClicked: event() },
    storage: { session: area(), local: area() },
    permissions: {
      contains: async ({ origins }) => origins.every((o) => state.granted.has(o)),
      remove: async ({ origins }) => origins.forEach((o) => state.granted.delete(o)),
    },
    scripting: {
      executeScript: async (call) => {
        if (!state.injectable) throw new Error("no access");
        state.injected.push(call);
      },
    },
    tabs: {
      onUpdated: event(),
      query: async () => state.tabs,
      create: async (tab) => state.created.push(tab),
      update: async (id, change) => state.updated.push([id, change]),
    },
    windows: { update: async (id) => state.focused.push(id) },
  };
}

test("offers once per meeting, obeys «no avisar» and opens or focuses the application", async () => {
  const chrome = fakeChrome();
  const { state } = chrome;
  globalThis.chrome = chrome;
  await import("../background.js");
  const visit = (url) => chrome.tabs.onUpdated.fire(7, { url });
  const settle = () => new Promise((done) => setTimeout(done, 5));
  const answer = async (action, key, id = "yo") => {
    await chrome.runtime.onMessage.fire({ action, key }, { id, tab: { id: 7 } });
    await settle();
  };

  await visit(MEET);
  assert.equal(state.injected.length, 0, "off until the person chooses the service");

  originsOf("meet").forEach((o) => state.granted.add(o));
  await visit("https://meet.google.com/");
  await visit("https://app.zoom.us/wc/12345678901/join");
  assert.equal(state.injected.length, 0);
  await visit(MEET);
  assert.deepEqual(state.injected.map((c) => [c.target.tabId, c.args]), [[7, ["meet:abc-defg-hij"]]]);

  await answer("shown", "meet:abc-defg-hij");
  await visit(`${MEET}?authuser=0`);
  assert.equal(state.injected.length, 1, "once per meeting");
  assert.equal(state.created.length, 0, "showing it opens nothing");
  await visit("https://meet.google.com/zzz-zzzz-zzz");
  assert.equal(state.injected.length, 2, "another meeting is offered");
  await answer("later", "meet:zzz-zzzz-zzz");
  assert.equal(state.created.length, 0);

  await answer("open", "meet:abc-defg-hij", "otra");
  assert.equal(state.created.length, 0, "messages from elsewhere are ignored");
  await answer("open", "meet:abc-defg-hij");
  assert.deepEqual(state.created, [{ url: "http://127.0.0.1:8795/?inicio=llamada" }], "nothing about the meeting");

  // Already open: focus it and tell the page, without reloading it.
  state.granted.add("http://127.0.0.1/*");
  state.tabs = [{ id: 3, windowId: 1, url: "http://127.0.0.1:5173/" }, { id: 4, windowId: 2, url: "http://127.0.0.1:8795/" }];
  await chrome.action.onClicked.fire();
  assert.equal(state.created.length, 1);
  assert.deepEqual(state.updated, [[4, { active: true }]]);
  assert.deepEqual(state.focused, [2]);
  assert.equal(state.injected.at(-1).target.tabId, 4);

  // The tab shows an error page: load the application again.
  state.injectable = false;
  await chrome.action.onClicked.fire();
  assert.deepEqual(state.updated.at(-1), [4, { url: "http://127.0.0.1:8795/?inicio=llamada" }]);
  state.injectable = true;

  const before = state.injected.length;
  await answer("never", "meet:abc-defg-hij");
  await visit("https://meet.google.com/yyy-yyyy-yyy");
  assert.equal(state.injected.length, before, "«no avisar» switches the service off");
  assert.deepEqual(Object.keys(chrome.storage.local.data), [], "nothing about meetings on disk");
});
