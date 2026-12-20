import { createServer, type ServerResponse } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { WebSocketServer } from "ws";
import type { ClientMsg, ServerMsg } from "@fcl/shared";
import { extractAccessCode, INVITE_ERROR, isAuthorized } from "./auth.ts";
import { config, publicConfig, verifierModelFor } from "./config.ts";
import { errorMessage } from "./gemini.ts";
import { Session } from "./session.ts";
import { serveStatic, staticRoot } from "./static.ts";
import { createLiveToken, InvalidTokenRequest, tokenLanguageCodes, tokenVocabulary } from "./token.ts";

/** Characters of a token request: the languages and the names of a full brief, even if every letter is escaped. */
const MAX_TOKEN_BODY = 32 * 1024;

interface AppServerOptions {
  accessCode?: string;
  staticDir?: string;
  createToken?: typeof createLiveToken;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

export function createAppServer(opts: AppServerOptions = {}) {
  const accessCode = (opts.accessCode ?? config.accessCode).trim();
  const createToken = opts.createToken ?? createLiveToken;
  const root = staticRoot(opts.staticDir || config.staticDir || fileURLToPath(new URL("../../web/dist", import.meta.url)));

  const server = createServer(async (req, res) => {
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/api/health") {
        return json(res, 200, { ok: true, hasKey: !!config.apiKey, inviteRequired: !!accessCode, config: publicConfig() });
      }
      if (req.method === "POST" && url.pathname === "/api/token") {
        if (!isAuthorized(extractAccessCode(req, url), accessCode)) {
          return json(res, 401, { error: INVITE_ERROR });
        }
        let raw = "";
        req.setEncoding("utf8");
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          raw += chunk;
          if (raw.length > MAX_TOKEN_BODY) return json(res, 413, { error: "Solicitud demasiado grande." });
        }
        return json(res, 200, await createToken(tokenLanguageCodes(raw), tokenVocabulary(raw)));
      }
      if (root && await serveStatic(root, req, res)) return;
      json(res, 404, { error: "not found" });
    } catch (err) {
      if (err instanceof InvalidTokenRequest) return json(res, 400, { error: err.message });
      if (err instanceof TypeError && "code" in err && err.code === "ERR_INVALID_URL") {
        return json(res, 400, { error: "URL no válida." });
      }
      console.error("[http]", errorMessage(err));
      json(res, 500, { error: "No se pudo completar la solicitud." });
    }
  });

  const wss = new WebSocketServer({ server, path: "/ws" });
  wss.on("connection", (ws, req) => {
    ws.on("error", () => ws.terminate());
    const url = new URL(req.url ?? "/", "http://localhost");
    if (!isAuthorized(extractAccessCode(req, url), accessCode)) {
      ws.close(4401, INVITE_ERROR);
      return;
    }
    const send = (msg: ServerMsg) => {
      if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(msg));
    };
    const session = new Session(send, undefined, {
      today: process.env.SESSION_TODAY,
      onTimes: (times) => {
        if (config.verifyTimings) console.log(`[claim] ${JSON.stringify(times)}`);
      },
    });
    const heartbeat = setInterval(() => {
      if (ws.readyState === ws.OPEN) ws.ping();
    }, 30_000);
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
    ws.on("close", () => {
      clearInterval(heartbeat);
      session.close();
    });
  });
  return server;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  createAppServer().listen(config.port, config.host, () => {
    console.log(`[server] http://${config.host}:${config.port}  (key: ${config.apiKey ? "sí" : "NO — falta GEMINI_API_KEY"})`);
    console.log(
      `[server] transcribe=${config.transcribeModel} detector=${config.detectorModel} verifier=${config.verifier}/${verifierModelFor(config.verifier)}`
        + ` rápido=${publicConfig().fastModel ?? "no"} profundizar=${publicConfig().deep ? "sí" : "no"}`,
    );
  });
}
