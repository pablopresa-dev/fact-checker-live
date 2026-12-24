import type { UiLocale } from "@fcl/shared";
import { AsyncLocalStorage } from "node:async_hooks";
import { createHmac, randomBytes } from "node:crypto";
import type { IncomingMessage } from "node:http";
import { isIP } from "node:net";
import { isAuthorized } from "./auth.ts";

const MINUTE = 60_000;
const DAY = 1440 * MINUTE;
export const DAILY_NOTICE = "Se ha alcanzado el límite de hoy. Puedes seguir consultando las tarjetas y volver mañana.";
export const NETWORK_NOTICE = "Esta red ha alcanzado su límite. Prueba de nuevo más tarde.";
export const dailyNotice = (locale: UiLocale) => locale === "en" ? "Daily limit reached. You can still view your cards and try again tomorrow." : DAILY_NOTICE;
export const networkNotice = (locale: UiLocale) => locale === "en" ? "This network has reached its limit. Try again later." : NETWORK_NOTICE;
const SESSION_NOTICE = "Se ha alcanzado el límite de comprobaciones manuales de esta conversación.";

export function settings(env = process.env) {
  function limit(key: string, fallback: number) {
    const value = env[key]?.trim();
    if (!value) return env.NODE_ENV === "production" ? fallback : Infinity;
    const n = Number(value);
    if (!Number.isSafeInteger(n) || n < 0) throw new Error(`Invalid limit: ${key}`);
    return n;
  }
  return {
    search: limit("DAILY_SEARCH", 1500), deep: limit("DAILY_DEEP", 100),
    detect: limit("DAILY_DETECT", 30000), token: limit("DAILY_TOKENS", 1500),
    sockets: limit("IP_CONNECTIONS", 12), tokens: limit("IP_TOKENS_PER_MIN", 30),
    tokensDaily: limit("IP_TOKENS_PER_DAY", 800), checks: limit("IP_CHECKS_PER_HOUR", 1500),
    searchDaily: limit("IP_SEARCH_PER_DAY", 500), deepDaily: limit("IP_DEEP_PER_DAY", 15),
    detectDaily: limit("IP_DETECT_PER_DAY", 5000),
    failures: limit("IP_FAILED_CODES_PER_MIN", 12), messages: limit("WS_MESSAGES_PER_SEC", 60),
    manual: limit("MAX_MANUAL_PER_SESSION", 300), deepSession: limit("MAX_DEEP_PER_SESSION", 30),
  };
}

type Daily = "search" | "deep" | "detect" | "token";
const NETWORK_MAX = { search: "searchDaily", deep: "deepDaily", detect: "detectDaily", token: "tokensDaily" } as const;
const noneUsed = (): Record<Daily, number> => ({ search: 0, deep: 0, detect: 0, token: 0 });

export class WindowCount {
  private times: number[] = [];
  constructor(private readonly span: number, private readonly max: number) {}
  full() {
    const since = Date.now() - this.span;
    while (this.times.length && this.times[0]! <= since) this.times.shift();
    return this.times.length >= this.max;
  }
  add() {
    if (Number.isFinite(this.max)) this.times.push(Date.now());
  }
}

const salt = randomBytes(32);
export function networkKey(req: IncomingMessage, cloudRun = !!process.env.K_SERVICE) {
  // Direct run.app appends the peer on the right. A caller can supply any prefix.
  const last = cloudRun && req.headers["x-forwarded-for"]?.toString().split(",").at(-1)?.trim();
  const ip = last && isIP(last) ? last : req.socket.remoteAddress ?? "unknown";
  return createHmac("sha256", salt).update(ip).digest("hex");
}

export class Limits {
  private day = -1;
  private totals = noneUsed();
  private networks = new Map<string, Network>();
  private sweep = 0;
  constructor(readonly max = settings()) {}

  today() {
    const day = Math.floor(Date.now() / DAY);
    if (this.day !== day) {
      this.day = day;
      this.totals = noneUsed();
    }
    return day;
  }

  take(kind: Daily) {
    this.today();
    if (this.totals[kind] >= this.max[kind]) return false;
    this.totals[kind]++;
    return true;
  }

  network(key: string) {
    const now = Date.now();
    if (now >= this.sweep) {
      for (const [id, net] of this.networks) {
        if (!net.open && net.last < now - DAY) this.networks.delete(id);
      }
      this.sweep = now + MINUTE;
    }
    // Fail closed under a flood of distinct peers without evicting active budgets.
    if (!this.networks.has(key) && this.networks.size >= 20000) key = "overflow";
    let net = this.networks.get(key);
    if (!net) this.networks.set(key, net = new Network(this));
    net.last = now;
    return net;
  }
}

export class Network {
  open = 0;
  last = Date.now();
  private day = -1;
  private used = noneUsed();
  private failures: WindowCount;
  private tokens: WindowCount;
  readonly checks: WindowCount;
  constructor(readonly service: Limits) {
    this.failures = new WindowCount(MINUTE, service.max.failures);
    this.tokens = new WindowCount(MINUTE, service.max.tokens);
    this.checks = new WindowCount(60 * MINUTE, service.max.checks);
  }
  authorize(code: string, expected: string) {
    if (expected && this.failures.full()) return 429;
    if (isAuthorized(code, expected)) return 200;
    this.failures.add();
    return 401;
  }
  /** Spends one from the network's share and the service's, or returns the notice of the one that ran out. */
  take(kind: Daily, locale: UiLocale = "es"): string | undefined {
    const day = this.service.today();
    if (day !== this.day) { this.day = day; this.used = noneUsed(); }
    if (this.used[kind] >= this.service.max[NETWORK_MAX[kind]]) return networkNotice(locale);
    if (!this.service.take(kind)) return dailyNotice(locale);
    this.used[kind]++;
  }
  token() {
    if (this.tokens.full()) return NETWORK_NOTICE;
    const denied = this.take("token");
    if (denied) return denied;
    this.tokens.add();
  }
}

export class Budget {
  private manual = 0;
  private deep = 0;
  constructor(public net: Network) {}

  reserve(kind: "detect" | "verify" | "deep", manual: boolean, locale: UiLocale = "es"): string | undefined {
    const { service, checks } = this.net;
    if (manual && this.manual >= service.max.manual) return locale === "en" ? "You’ve reached the manual check limit for this conversation." : SESSION_NOTICE;
    if (kind === "deep" && this.deep >= service.max.deepSession) return locale === "en" ? "You’ve used all the deep checks for this conversation." : "Ya has agotado las comprobaciones a fondo de esta conversación.";
    const check = manual || kind !== "detect";
    if (check && checks.full()) return networkNotice(locale);
    const denied = kind === "verify" ? undefined : this.net.take(kind, locale);
    if (denied) return denied;
    if (check) checks.add();
    if (manual) this.manual++;
    if (kind === "deep") this.deep++;
  }
}

// A card can trigger several independent requests, including retries, fast and fallback.
// Charge at the provider boundary, even when a lane absorbs the error.
// The charge may throw its own SearchLimit to say which limit ran out.
export const searchBudget = new AsyncLocalStorage<() => boolean>();
export class SearchLimit extends Error {}
export function chargeSearch() {
  if (searchBudget.getStore()?.() === false) throw new SearchLimit(DAILY_NOTICE);
}
