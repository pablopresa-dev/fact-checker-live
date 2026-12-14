/**
 * "Sign in with ChatGPT" for a locally hosted app: the verifier's OpenAI calls are charged to the user's ChatGPT
 * plan instead of an API key. Open-source flow from developers.openai.com/siwc: dynamic client registration, PKCE,
 * loopback redirect on 127.0.0.1. Tokens are kept in apps/server/.chatgpt-auth.json (git-ignored).
 */
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";

const AUTHORIZE_URL = "https://auth.openai.com/api/accounts/authorize";
const TOKEN_URL = "https://auth.openai.com/api/accounts/oauth/token";
const RESOURCE = "https://api.openai.com/v1";
const SCOPE = "openid profile email offline_access resource.invoke chatgpt.tokens.use.direct";
const PORT = 1455;
const REDIRECT_URI = `http://127.0.0.1:${PORT}/auth/callback`;
const APP_NAME = "fact-checker-live";

const FILE = process.env.CHATGPT_AUTH_FILE || fileURLToPath(new URL("../../.chatgpt-auth.json", import.meta.url));

interface Store {
  /** Stable, opaque id of this machine, chosen once (urn:uuid form). */
  hostId: string;
  /** The client id OpenAI issued at first registration (oaiapp_...). */
  clientId?: string;
  accessToken?: string;
  refreshToken?: string;
  idToken?: string;
  /** Epoch ms. */
  expiresAt?: number;
  scope?: string;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  scope?: string;
}

function load(): Store {
  if (existsSync(FILE)) return JSON.parse(readFileSync(FILE, "utf8")) as Store;
  return { hostId: `urn:uuid:${randomUUID()}` };
}

function save(store: Store): void {
  writeFileSync(FILE, JSON.stringify(store, null, 1), { mode: 0o600 });
}

export function hasChatgptLogin(): boolean {
  return existsSync(FILE) && Boolean(load().refreshToken);
}

function applyTokens(store: Store, t: TokenResponse): Store {
  return {
    ...store,
    accessToken: t.access_token ?? store.accessToken,
    refreshToken: t.refresh_token ?? store.refreshToken,
    idToken: t.id_token ?? store.idToken,
    expiresAt: Date.now() + (t.expires_in ?? 3600) * 1000,
    scope: t.scope ?? store.scope,
  };
}

async function postForm(fields: Record<string, string>): Promise<TokenResponse> {
  const res = await fetch(TOKEN_URL, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(fields),
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`token ${res.status}: ${text.slice(0, 300)}`);
  return JSON.parse(text) as TokenResponse;
}

let refreshing: Promise<string> | undefined;

/** A valid access token, refreshed when it is about to expire. Refreshes run one at a time: the token rotates. */
export async function chatgptAccessToken(): Promise<string> {
  const store = load();
  if (store.accessToken && (store.expiresAt ?? 0) - Date.now() > 60_000) return store.accessToken;
  refreshing ??= (async () => {
    try {
      const current = load();
      if (!current.refreshToken || !current.clientId) throw new Error("Sin sesión de ChatGPT: ejecuta npm run login:chatgpt.");
      const t = await postForm({
        grant_type: "refresh_token",
        client_id: current.clientId,
        refresh_token: current.refreshToken,
        resource: RESOURCE,
      }).catch((err: unknown) => {
        throw new Error(`La sesión de ChatGPT no se pudo renovar (${String(err).slice(0, 160)}). Ejecuta npm run login:chatgpt.`);
      });
      const next = applyTokens(current, t);
      save(next);
      return next.accessToken!;
    } finally {
      refreshing = undefined;
    }
  })();
  return refreshing;
}

const base64url = (b: Buffer) => b.toString("base64url");

function openBrowser(url: string): void {
  const [cmd, args] =
    process.platform === "win32"
      ? ["rundll32", ["url.dll,FileProtocolHandler", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  try {
    spawn(cmd, args, { stdio: "ignore", detached: true }).unref();
  } catch {
    // The URL is printed too.
  }
}

/** Claims of a JWT, unverified. Only used to check the nonce of an ID token received straight from the token endpoint. */
function jwtClaims(token?: string): Record<string, unknown> {
  try {
    return JSON.parse(Buffer.from(token?.split(".")[1] ?? "", "base64url").toString("utf8")) as Record<string, unknown>;
  } catch {
    return {};
  }
}

/**
 * Opens the browser so the user signs in to ChatGPT and authorizes this app, waits for the loopback callback and
 * stores the tokens. The user does every step of the sign-in; this only listens on 127.0.0.1.
 */
export async function loginWithChatgpt(log: (line: string) => void = console.log): Promise<void> {
  const store = load();
  save(store); // keep the host id stable from the first attempt on
  const firstTime = !store.clientId;
  const verifier = base64url(randomBytes(32));
  const challenge = base64url(createHash("sha256").update(verifier).digest());
  const state = base64url(randomBytes(16));
  const nonce = base64url(randomBytes(16));
  const params = new URLSearchParams({
    client_id: store.clientId ?? "dynamic_agent_client",
    response_type: "code",
    redirect_uri: REDIRECT_URI,
    scope: SCOPE,
    resource: RESOURCE,
    state,
    nonce,
    code_challenge: challenge,
    code_challenge_method: "S256",
    ext_agent_host_id: store.hostId,
  });
  if (firstTime) params.set("agent_name_hint", APP_NAME);
  else if (store.idToken) params.set("id_token_hint", store.idToken);
  const url = `${AUTHORIZE_URL}?${params}`;

  const callback = await new Promise<URLSearchParams>((resolve, reject) => {
    const server = createServer((req, res) => {
      const u = new URL(req.url ?? "/", REDIRECT_URI);
      if (u.pathname !== "/auth/callback") {
        res.writeHead(404).end();
        return;
      }
      const ok = u.searchParams.get("state") === state && u.searchParams.has("code");
      res.writeHead(ok ? 200 : 400, { "Content-Type": "text/html; charset=utf-8" });
      res.end(ok ? "<p>Listo. Ya puedes cerrar esta pestaña y volver a la terminal.</p>" : "<p>No se completó el inicio de sesión. Vuelve a la terminal.</p>");
      clearTimeout(timer);
      server.close();
      if (ok) resolve(u.searchParams);
      else reject(new Error(`OpenAI no autorizó: ${u.searchParams.get("error") ?? "estado no coincide"} ${u.searchParams.get("error_description") ?? ""}`.trim()));
    });
    const timer = setTimeout(() => {
      server.close();
      reject(new Error("Pasaron 5 minutos sin completar el inicio de sesión."));
    }, 5 * 60_000);
    server.on("error", reject);
    // Listen before opening the browser.
    server.listen(PORT, "127.0.0.1", () => {
      log("Abre esta dirección si el navegador no se abre solo, e inicia sesión con tu cuenta de ChatGPT:");
      log(url);
      openBrowser(url);
    });
  });

  const clientId = callback.get("client_id") ?? store.clientId ?? "dynamic_agent_client";
  const t = await postForm({
    grant_type: "authorization_code",
    code: callback.get("code")!,
    redirect_uri: REDIRECT_URI,
    client_id: clientId,
    code_verifier: verifier,
    resource: RESOURCE,
  });
  if (t.id_token && jwtClaims(t.id_token).nonce !== nonce) throw new Error("El ID token no corresponde a esta petición (nonce distinto).");
  const next = applyTokens({ ...store, clientId }, t);
  save(next);
  const granted = (next.scope ?? "").split(/\s+/);
  if (!granted.includes("chatgpt.tokens.use.direct")) {
    log(`Aviso: el permiso de uso del plan no se concedió (scope: ${next.scope ?? "?"}). Las llamadas no se cargarán a tu plan.`);
  }
  log(`Sesión guardada en ${FILE}.`);
}

/** The model slugs this ChatGPT account can use through the API. */
export async function listChatgptModels(): Promise<string[]> {
  const res = await fetch(`${RESOURCE}/models`, { headers: { Authorization: `Bearer ${await chatgptAccessToken()}` } });
  const text = await res.text();
  if (!res.ok) throw new Error(`models ${res.status}: ${text.slice(0, 300)}`);
  const body = JSON.parse(text) as { models?: { slug?: string; visibility?: string }[]; data?: { id?: string }[] };
  if (body.models) return body.models.filter((m) => m.visibility === "list" && m.slug).map((m) => m.slug!);
  return (body.data ?? []).map((m) => m.id ?? "").filter(Boolean);
}
