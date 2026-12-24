import type { Server } from "node:http";
import { WebSocketServer } from "ws";
import type { ClientMsg, ServerMsg } from "@fcl/shared";
import { extractAccessCode, INVITE_ERROR } from "./auth.ts";
import { config } from "./config.ts";
import { Budget, type Limits, networkKey, NETWORK_NOTICE, WindowCount } from "./limits.ts";
import { allowedOrigin, validMessage } from "./protocol.ts";
import { Session } from "./session.ts";

export function sockets(server: Server, accessCode: string, limits: Limits, production: boolean) {
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 64 * 1024 });
  wss.on("connection", (ws, req) => {
    ws.on("error", () => { if (ws.readyState === ws.OPEN) ws.terminate(); });
    if (!allowedOrigin(req, production)) return ws.close(4403);
    const net = limits.network(networkKey(req));
    if (net.open >= limits.max.sockets) return ws.close(4429, NETWORK_NOTICE);
    net.open++;
    const legacy = production ? "" : extractAccessCode(req, new URL(req.url!, "http://localhost"));
    const frequency = new WindowCount(1000, limits.max.messages);
    let session: Session | undefined;
    const send = (msg: ServerMsg) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    const authTimer = setTimeout(() => ws.terminate(), 5000);
    let alive = true;
    ws.on("pong", () => { alive = true; });
    const heartbeat = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      if (ws.readyState === ws.OPEN) ws.ping();
    }, 30_000);
    ws.on("message", (data, binary) => {
      if (ws.readyState !== ws.OPEN) return;
      if (frequency.full()) return ws.close(4429, "Demasiados mensajes. Espera un momento.");
      frequency.add();
      if (binary) return ws.close(1003);
      let msg: unknown;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (!validMessage(msg)) return;
      if (!session) {
        if (msg.type !== "hello") return ws.close(4401, INVITE_ERROR);
        const status = net.authorize(msg.code?.trim() ?? legacy, accessCode);
        if (status === 429) return ws.close(4429, NETWORK_NOTICE);
        if (status !== 200) return ws.close(4401, INVITE_ERROR);
        clearTimeout(authTimer);
        session = new Session(send, undefined, {
          budget: new Budget(net),
          today: process.env.SESSION_TODAY,
          onTimes: times => {
            if (config.verifyTimings) console.log(`[claim] ${JSON.stringify(times)}`);
          },
        });
        msg = { type: "hello", mode: msg.mode };
      } else if (msg.type === "hello") return;
      try {
        session.handle(msg as ClientMsg); // wrap_up is validated ahead of the shared type.
      } catch {
        send({ type: "notice", level: "error", text: "No se pudo atender la petición. Vuelve a intentarlo." });
      }
    });
    ws.on("close", () => {
      clearTimeout(authTimer);
      clearInterval(heartbeat);
      net.open--;
      net.last = Date.now();
      session?.close();
    });
  });
  return wss;
}
