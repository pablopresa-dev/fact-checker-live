import assert from "node:assert/strict";
import { once } from "node:events";
import type { IncomingMessage } from "node:http";
import { test, type TestContext } from "node:test";
import { WebSocket } from "ws";
import { socketUrl, tokenUrl } from "../../web/src/lib/origin.ts";
import { originList } from "./config.ts";
import { createAppServer } from "./index.ts";
import { allowedOrigin } from "./protocol.ts";

const WEB = "https://dehecho.vercel.app";
const CORS = ["access-control-allow-origin", "access-control-allow-methods", "access-control-allow-headers", "access-control-max-age", "vary"];

async function produccion(t: TestContext, allowedOrigins: string[]) {
  const before = process.env.NODE_ENV;
  process.env.NODE_ENV = "production";
  t.after(() => { if (before === undefined) delete process.env.NODE_ENV; else process.env.NODE_ENV = before; });
  const server = createAppServer({
    accessCode: "ok", allowedOrigins, createToken: async () => ({ token: "fake", model: "test", config: {} }),
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(() => { server.close(); });
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const host = "127.0.0.1:" + address.port;
  return {
    host,
    token: (method: string, origin?: string, code = "ok") =>
      fetch(`http://${host}/api/token`, { method, headers: { "X-Access-Code": code, ...(origin && { Origin: origin }) } }),
    /** El primer mensaje si acepta la conexión; el código de cierre si no. */
    async socket(origin: string) {
      const ws = new WebSocket(`ws://${host}/ws`, { origin });
      t.after(() => ws.terminate());
      const signal = AbortSignal.timeout(5000);
      const closed = once(ws, "close", { signal }).then(([code]) => code as number);
      const message = once(ws, "message", { signal }).then(([data]) => JSON.parse(String(data)).type as string);
      closed.catch(() => {});
      message.catch(() => {});
      await once(ws, "open", { signal });
      ws.send(JSON.stringify({ type: "hello", mode: "manual", code: "ok" }));
      return Promise.race([closed, message]);
    },
  };
}

const headers = (res: Response) => Object.fromEntries(CORS.flatMap((name) => res.headers.has(name) ? [[name, res.headers.get(name)]] : []));

test("un origen de ALLOWED_ORIGINS obtiene token, lee los errores y abre el WebSocket", async (t) => {
  const app = await produccion(t, ["https://otra.example", WEB]);
  const preflight = await app.token("OPTIONS", WEB);
  assert.equal(preflight.status, 204);
  assert.deepEqual(headers(preflight), {
    "access-control-allow-origin": WEB, "access-control-allow-methods": "POST",
    "access-control-allow-headers": "Content-Type, X-Access-Code", "access-control-max-age": "7200", vary: "Origin",
  });
  for (const [code, status] of [["ok", 200], ["mal", 401]] as const) {
    const res = await app.token("POST", WEB, code);
    assert.equal(res.status, status);
    assert.deepEqual(headers(res), { "access-control-allow-origin": WEB, vary: "Origin" });
  }
  assert.equal(await app.socket(WEB), "ready");
});

test("cualquier otro origen recibe 403 sin cabeceras CORS, y el WebSocket se cierra", async (t) => {
  const app = await produccion(t, [WEB]);
  for (const origin of ["https://evil.example", "http://dehecho.vercel.app", WEB + ":8443", "https://a.dehecho.vercel.app", WEB + ".evil.example", "null"]) {
    for (const method of ["OPTIONS", "POST"]) {
      const res = await app.token(method, origin);
      assert.equal(res.status, 403, `${method} ${origin}`);
      assert.deepEqual(headers(res), { vary: "Origin" });
    }
    assert.equal(await app.socket(origin), 4403, origin);
  }
  // El propio origen y quien no lo dice siguen igual, y no necesitan CORS.
  for (const origin of [`https://${app.host}`, undefined]) {
    const res = await app.token("POST", origin);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("access-control-allow-origin"), null);
  }
});

test("sin ALLOWED_ORIGINS no hay CORS ni orígenes nuevos", async (t) => {
  const app = await produccion(t, []);
  const preflight = await app.token("OPTIONS", WEB);
  assert.equal(preflight.status, 404);
  assert.deepEqual(headers(preflight), {});
  const res = await app.token("POST", WEB);
  assert.equal(res.status, 403);
  assert.deepEqual(headers(res), {});
  assert.equal(await app.socket(WEB), 4403);
  const req = { headers: { origin: WEB, host: "servidor.example" } } as IncomingMessage;
  assert.equal(allowedOrigin(req, true), false);
  assert.equal(allowedOrigin(req, true, [WEB]), true);
});

test("ALLOWED_ORIGINS solo admite orígenes exactos", () => {
  assert.deepEqual(originList(""), []);
  assert.deepEqual(originList(` ${WEB} , http://localhost:4173,`), [WEB, "http://localhost:4173"]);
  for (const bad of ["*", "null", "dehecho.vercel.app", WEB + "/", WEB + "/app", "https://*.vercel.app/", "https://Dehecho.vercel.app", "ftp://a.example"]) {
    assert.throws(() => originList(bad), /ALLOWED_ORIGINS/, bad);
  }
});

test("la web llama a su mismo origen salvo que se compile con VITE_API_ORIGIN", () => {
  assert.equal(tokenUrl(), "/api/token");
  assert.equal(socketUrl(new URL("https://beta.example/app?x=1#y")).href, "wss://beta.example/ws");
  assert.equal(socketUrl(new URL("http://localhost:5173/")).href, "ws://localhost:5173/ws");
  for (const api of ["https://servidor.example", "https://servidor.example/"]) {
    assert.equal(tokenUrl(api), "https://servidor.example/api/token");
    assert.equal(socketUrl(new URL(WEB), api).href, "wss://servidor.example/ws");
  }
  assert.equal(socketUrl(new URL("http://localhost:4173/"), "http://127.0.0.1:8787").href, "ws://127.0.0.1:8787/ws");
});
