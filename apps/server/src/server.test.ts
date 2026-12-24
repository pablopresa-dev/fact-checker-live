import assert from "node:assert/strict";
import { once } from "node:events";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import { config, publicConfig } from "./config.ts";
import { createAppServer } from "./index.ts";

const code = "beta+123&456";
const denied = "Código de invitación necesario o no válido.";

async function fixture(t: TestContext, accessCode: string, staticDir?: string) {
  let tokens = 0;
  const server = createAppServer({
    accessCode, staticDir,
    createToken: async () => ({ token: `fake-${++tokens}`, model: "test", config: {} }),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `127.0.0.1:${address.port}`;
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));

  function socket(path: string, headers?: Record<string, string>) {
    const ws = new WebSocket(`ws://${origin}${path}`, { headers });
    ws.on("open", () => ws.send(JSON.stringify({ type: "hello", mode: "manual" })));
    return ws;
  }

  async function ready(path: string, headers?: Record<string, string>) {
    const ws = socket(path, headers);
    try {
      const [data] = await once(ws, "message", { signal: AbortSignal.timeout(5000) });
      assert.deepEqual(JSON.parse(String(data)), { type: "ready", mode: "manual", config: publicConfig() });
    } finally {
      ws.terminate();
    }
  }

  return {
    origin, socket, ready,
    health: async () => {
      const res = await fetch(`http://${origin}/api/health`);
      assert.equal(res.status, 200);
      const body = await res.json();
      assert.deepEqual(body, { ok: true, hasKey: !!config.apiKey, inviteRequired: !!accessCode, config: publicConfig() });
      assert.doesNotMatch(JSON.stringify(body), /accessCode|apiKey|beta\+123/);
    },
    token: (headers?: Record<string, string>, query = "") =>
      fetch(`http://${origin}/api/token${query}`, { method: "POST", headers }),
    tokens: () => tokens,
  };
}

test("an empty invitation code keeps token issuance and sessions open", async (t) => {
  const app = await fixture(t, "");
  await app.health();
  assert.equal((await app.token()).status, 200);
  assert.equal(app.tokens(), 1);
  await app.ready("/ws");
});

test("health stays public, token authorization happens before issuance", async (t) => {
  const app = await fixture(t, code);
  await app.health();
  for (const headers of [undefined, { "X-Access-Code": "wrong" }]) {
    const res = await app.token(headers);
    assert.equal(res.status, 401);
    assert.deepEqual(await res.json(), { error: denied });
  }
  assert.equal(app.tokens(), 0);
  assert.equal((await app.token({ "X-Access-Code": code })).status, 200);
  assert.equal((await app.token({ Authorization: `Bearer ${code}` })).status, 200);
  assert.equal((await app.token(undefined, "?code=" + encodeURIComponent(code))).status, 200);
  assert.equal(app.tokens(), 3);
});

test("WebSocket rejects unauthorized hello with 4401 and accepts an invitation by query or header", async (t) => {
  const app = await fixture(t, code);
  for (const path of ["/ws", "/ws?code=wrong"]) {
    const ws = app.socket(path);
    const messages: unknown[] = [];
    ws.on("message", (msg) => messages.push(msg));
    try {
      const [status, reason] = await once(ws, "close", { signal: AbortSignal.timeout(5000) });
      assert.equal(status, 4401);
      assert.equal(String(reason), denied);
      assert.deepEqual(messages, []);
    } finally {
      ws.terminate();
    }
  }
  await app.ready("/ws?code=" + encodeURIComponent(code));
  await app.ready("/ws", { "X-Access-Code": code });
});

test("static frontend, worklet, cache headers, SPA navigation and raw traversal paths", async (t) => {
  const dir = await mkdtemp(join(process.cwd(), ".test-static-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const dist = join(dir, "dist");
  await mkdir(join(dist, "assets"), { recursive: true });
  await writeFile(join(dir, "secret.txt"), "private");
  await writeFile(join(dist, "index.html"), "<main>beta</main>");
  await writeFile(join(dist, "pcm-worklet.js"), "registerProcessor()");
  await writeFile(join(dist, "assets", "bundle.css"), "body {}");
  const { origin } = await fixture(t, code, dist);
  const get = (path: string, method = "GET") => fetch(`http://${origin}${path}`, { method });
  for (const path of ["/", "/index.html?code=test", "/historial/42"]) {
    const res = await get(path);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "no-cache");
    assert.equal(res.headers.get("referrer-policy"), "no-referrer");
    assert.equal(res.headers.get("x-content-type-options"), "nosniff");
    const csp = res.headers.get("content-security-policy")!;
    for (const rule of ["frame-ancestors 'none'", "script-src 'self'", "worker-src 'self'", "font-src 'self'",
      "frame-src 'self' about:", "wss://generativelanguage.googleapis.com", "style-src 'self' 'unsafe-inline'"]) {
      assert.ok(csp.includes(rule), rule);
    }
    assert.doesNotMatch(csp, /script-src[^;]*unsafe/);
    assert.match(res.headers.get("permissions-policy")!, /microphone=\(self\).*display-capture=\(self\).*screen-wake-lock=\(self\)/);
    assert.match(res.headers.get("content-type")!, /text\/html/);
    assert.equal(await res.text(), "<main>beta</main>");
  }
  const head = await get("/historial", "HEAD");
  assert.equal(head.status, 200);
  assert.equal(await head.text(), "");
  const worklet = await get("/pcm-worklet.js");
  assert.match(worklet.headers.get("content-type")!, /javascript/);
  assert.equal(await worklet.text(), "registerProcessor()");
  const css = await get("/assets/bundle.css");
  assert.match(css.headers.get("content-type")!, /text\/css/);
  assert.equal(css.headers.get("cache-control"), "public, max-age=31536000, immutable");
  for (const path of ["/assets/missing", "/assets/gone.js", "/missing.png", "/api/unknown", "/ws"]) {
    assert.equal((await get(path)).status, 404, path);
  }
  assert.equal((await get("/historial", "POST")).status, 404);

  // fetch normalizes /../ before sending it, so use the raw HTTP request path.
  for (const path of ["/../secret.txt", "/%2e%2e/secret.txt", "/..%2fsecret.txt", "/..%5csecret.txt", "/../"]) {
    const req = request(`http://${origin}`, { path });
    const response = once(req, "response");
    req.end();
    const [res] = await response;
    res.resume();
    assert.equal(res.statusCode, 404, path);
  }
});
