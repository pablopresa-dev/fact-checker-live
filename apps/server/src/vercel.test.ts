import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import type { ServerResponse } from "node:http";
import { test } from "node:test";
import { protect } from "./http-policy.ts";

interface Rule { source: string; headers: { key: string; value: string }[] }
const read = (path: string) => readFileSync(new URL("../../../" + path, import.meta.url), "utf8");
const vercel = JSON.parse(read("vercel.json")) as { rewrites: { source: string; destination: string }[]; headers: Rule[] };
const api = /^VITE_API_ORIGIN=(.+?)\r?$/m.exec(read("apps/web/.env.vercel"))![1]!;

test("Vercel pone las cabeceras del servidor y deja conectar con el origen compilado", () => {
  const own = new Map<string, string>();
  protect({ setHeader: (key: string, value: string) => own.set(key, value) } as unknown as ServerResponse);
  const csp = own.get("Content-Security-Policy")!;
  assert.match(csp, /connect-src [^;]*$/, "connect-src va al final");
  assert.equal(new URL(api).origin, api);
  own.set("Content-Security-Policy", `${csp.trimEnd()} ${api} ${api.replace("https:", "wss:")}`);
  const all = vercel.headers.find((rule) => rule.source === "/(.*)")!;
  assert.deepEqual(Object.fromEntries(all.headers.map(({ key, value }) => [key, value])), Object.fromEntries(own));
});

test("en Vercel solo la navegación acaba en index.html", () => {
  const [rewrite] = vercel.rewrites;
  assert.equal(rewrite!.destination, "/index.html");
  const matches = (path: string) => new RegExp(`^${rewrite!.source}$`).test(path);
  for (const path of ["/", "/historial/42", "/compartir-texto"]) assert.ok(matches(path), path);
  for (const path of ["/api/token", "/api/health", "/ws", "/assets/gone.js", "/assets/x", "/sw.js", "/manifest.webmanifest", "/missing.png"]) {
    assert.ok(!matches(path), path);
  }
});
