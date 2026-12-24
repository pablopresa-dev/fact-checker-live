import type { Server } from "node:http";
import { WebSocketServer } from "ws";
import type { ServerMsg } from "@fcl/shared";
import { extractAccessCode, INVITE_ERROR } from "./auth.ts";
import { Connections, type Conversation } from "./continuity.ts";
import { type Limits, networkKey, networkNotice, NETWORK_NOTICE, WindowCount } from "./limits.ts";
import { allowedOrigin, validMessage } from "./protocol.ts";

export function sockets(server: Server, accessCode: string, limits: Limits, production: boolean, origins: readonly string[] = []) {
  const wss = new WebSocketServer({ server, path: "/ws", maxPayload: 64 * 1024 });
  const pool = new Connections();
  server.on("close", () => pool.stop());
  wss.on("connection", (ws, req) => {
    ws.on("error", () => { if (ws.readyState === ws.OPEN) ws.terminate(); });
    if (!allowedOrigin(req, production, origins)) return ws.close(4403);
    const net = limits.network(networkKey(req));
    if (net.open >= limits.max.sockets) return ws.close(4429, NETWORK_NOTICE);
    net.open++;
    const legacy = production ? "" : extractAccessCode(req, new URL(req.url!, "http://localhost"));
    const frequency = new WindowCount(1000, limits.max.messages);
    let chat: Conversation | undefined;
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
      if (frequency.full()) return ws.close(4429, chat?.session.locale === "en" ? "Too many messages. Wait a moment." : "Demasiados mensajes. Espera un momento.");
      frequency.add();
      if (binary) return ws.close(1003);
      let msg: unknown;
      try { msg = JSON.parse(String(data)); } catch { return; }
      if (!validMessage(msg)) return;
      if (!chat) {
        if (msg.type !== "hello") return ws.close(4401, INVITE_ERROR);
        const status = net.authorize(msg.code?.trim() ?? legacy, accessCode);
        if (status === 429) return ws.close(4429, networkNotice(msg.locale ?? "es"));
        if (status !== 200) return ws.close(4401, msg.locale === "en" ? "Missing or invalid invitation code." : INVITE_ERROR);
        clearTimeout(authTimer);
        chat = pool.attach(ws, msg, net);
        return;
      } else if (chat.ws !== ws || msg.type === "hello") return;
      try {
        chat.handle(msg);
      } catch {
        send({ type: "notice", level: "error", text: chat.session.locale === "en" ? "Could not process your request. Please try again." : "No se pudo atender la petición. Vuelve a intentarlo." });
      }
    });
    ws.on("close", code => {
      clearTimeout(authTimer);
      clearInterval(heartbeat);
      net.open--;
      net.last = Date.now();
      if (chat) pool.detach(ws, chat, code);
    });
  });
  return wss;
}
