import { createServer } from "node:http";
import { WebSocketServer } from "ws";
import type { ClientMsg, ServerMsg } from "@fcl/shared";
import { config, publicConfig, verifierModelFor } from "./config.ts";
import { errorMessage } from "./gemini.ts";
import { Session } from "./session.ts";
import { createLiveToken, InvalidTokenRequest, tokenLanguageCodes } from "./token.ts";

function json(res: import("node:http").ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url ?? "/", "http://localhost");
  try {
    if (req.method === "GET" && url.pathname === "/api/health") {
      return json(res, 200, { ok: true, hasKey: !!config.apiKey, config: publicConfig() });
    }
    if (req.method === "POST" && url.pathname === "/api/token") {
      let raw = "";
      req.setEncoding("utf8");
      for await (const chunk of req.iterator({ destroyOnReturn: false })) {
        raw += chunk;
        if (raw.length > 1024) return json(res, 413, { error: "Solicitud demasiado grande." });
      }
      return json(res, 200, await createLiveToken(tokenLanguageCodes(raw)));
    }
    json(res, 404, { error: "not found" });
  } catch (err) {
    if (err instanceof InvalidTokenRequest) return json(res, 400, { error: err.message });
    console.error("[http]", url.pathname, errorMessage(err));
    json(res, 500, { error: errorMessage(err) });
  }
});

const wss = new WebSocketServer({ server, path: "/ws" });
wss.on("connection", (ws) => {
  const send = (msg: ServerMsg) => {
    if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
  };
  const session = new Session(
    send,
    undefined,
    process.env.SESSION_TODAY ? { today: process.env.SESSION_TODAY } : undefined,
  );
  ws.on("message", (data) => {
    let msg: ClientMsg;
    try {
      msg = JSON.parse(String(data)) as ClientMsg;
    } catch {
      return;
    }
    try {
      session.handle(msg);
    } catch (err) {
      send({ type: "notice", level: "error", text: errorMessage(err) });
    }
  });
  ws.on("close", () => session.close());
});

server.listen(config.port, config.host, () => {
  console.log(`[server] http://${config.host}:${config.port}  (key: ${config.apiKey ? "sí" : "NO — falta GEMINI_API_KEY"})`);
  console.log(
    `[server] transcribe=${config.transcribeModel} detector=${config.detectorModel} verifier=${config.verifier}/${verifierModelFor(config.verifier)}`,
  );
});
