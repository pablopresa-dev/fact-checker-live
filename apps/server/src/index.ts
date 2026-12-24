import { createServer, type ServerResponse } from "node:http";
import { fileURLToPath, pathToFileURL } from "node:url";
import { extractAccessCode, INVITE_ERROR } from "./auth.ts";
import { Limits, networkKey, NETWORK_NOTICE } from "./limits.ts";
import { allowedOrigin } from "./protocol.ts";
import { sockets } from "./sockets.ts";
import { config, publicConfig, verifierModelFor } from "./config.ts";
import { logFailure } from "./gemini.ts";
import { cors, protect } from "./http-policy.ts";
import { serveStatic, staticRoot } from "./static.ts";
import { createLiveToken, InvalidTokenRequest, tokenLanguageCodes, tokenVocabulary } from "./token.ts";

/** Characters of a token request: the languages and the names of a full brief, even if every letter is escaped. */
const MAX_TOKEN_BODY = 32 * 1024;

interface AppServerOptions {
  accessCode?: string;
  limits?: Limits;
  staticDir?: string;
  allowedOrigins?: readonly string[];
  createToken?: typeof createLiveToken;
}

function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(body));
}

export function createAppServer(opts: AppServerOptions = {}) {
  const accessCode = (opts.accessCode ?? config.accessCode).trim();
  const production = process.env.NODE_ENV === "production";
  if (production && !accessCode && process.env.ALLOW_OPEN_ACCESS !== "true") {
    throw new Error("Define ACCESS_CODE o habilita ALLOW_OPEN_ACCESS=true de forma explícita.");
  }
  const limits = opts.limits ?? new Limits();
  const origins = opts.allowedOrigins ?? config.allowedOrigins;
  const createToken = opts.createToken ?? createLiveToken;
  const root = staticRoot(opts.staticDir || config.staticDir || fileURLToPath(new URL("../../web/dist", import.meta.url)));

  const server = createServer(async (req, res) => {
    protect(res, req.headers.host);
    try {
      const url = new URL(req.url ?? "/", "http://localhost");
      if (req.method === "GET" && url.pathname === "/api/health") {
        return json(res, 200, { ok: true, hasKey: !!config.apiKey, inviteRequired: !!accessCode, config: publicConfig() });
      }
      if (url.pathname === "/api/token" && cors(req, res, origins)) return;
      if (req.method === "POST" && url.pathname === "/api/token") {
        if (!allowedOrigin(req, production, origins)) return json(res, 403, { error: "Acceso no permitido." });
        const net = limits.network(networkKey(req));
        const status = net.authorize(extractAccessCode(req, production ? undefined : url), accessCode);
        if (status === 429) return json(res, 429, { error: NETWORK_NOTICE });
        if (status !== 200) {
          return json(res, 401, { error: INVITE_ERROR });
        }
        let raw = "";
        req.setEncoding("utf8");
        for await (const chunk of req.iterator({ destroyOnReturn: false })) {
          raw += chunk;
          if (raw.length > MAX_TOKEN_BODY) return json(res, 413, { error: "Solicitud demasiado grande." });
        }
        const languages = tokenLanguageCodes(raw), terms = tokenVocabulary(raw);
        const error = net.token();
        if (error) return json(res, 429, { error });
        return json(res, 200, await createToken(languages, terms));
      }
      if (root && await serveStatic(root, req, res)) return;
      json(res, 404, { error: "No se ha encontrado esa página." });
    } catch (err) {
      if (err instanceof InvalidTokenRequest) return json(res, 400, { error: "Revisa los idiomas y los nombres de la conversación." });
      if (err instanceof TypeError && "code" in err && err.code === "ERR_INVALID_URL") {
        return json(res, 400, { error: "URL no válida." });
      }
      logFailure("http", err);
      json(res, 500, { error: "No se pudo completar la solicitud." });
    }
  });

  const wss = sockets(server, accessCode, limits, production, origins);
  return Object.assign(server, {
    shutdown() {
      const force = setTimeout(() => {
        for (const ws of wss.clients) ws.terminate();
        server.closeAllConnections();
      }, 5000).unref();
      server.close(() => clearTimeout(force));
      wss.close();
      for (const ws of wss.clients) ws.close(1001, "Volvemos en un momento.");
    },
  });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const app = createAppServer();
  process.once("SIGTERM", () => app.shutdown());
  app.listen(config.port, config.host, () => {
    console.log(`[server] http://${config.host}:${config.port}  (key: ${config.apiKey ? "sí" : "NO — falta GEMINI_API_KEY"})`);
    console.log(
      `[server] transcribe=${config.transcribeModel} detector=${config.detectorModel} verifier=${config.verifier}/${verifierModelFor(config.verifier)}`
        + ` rápido=${publicConfig().fastModel ?? "no"} profundizar=${publicConfig().deep ? "sí" : "no"}`,
    );
  });
}
