import { BRIEF_LIMITS as max, type ClientMsg } from "@fcl/shared";
import type { IncomingMessage } from "node:http";

type Fields = Record<string, unknown>;
function object(v: unknown): v is Fields {
  return !!v && typeof v === "object" && !Array.isArray(v);
}
const text = (v: unknown, n: number) => typeof v === "string" && v.length <= n;
const locale = (v: unknown) => v === "es" || v === "en";
const speaker = (v: unknown) => v === undefined || v === "yo" || v === "llamada";
const number = (v: unknown, end: number) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0 && v <= end;

function brief(v: unknown) {
  if (v === null) return true;
  if (!object(v)) return false;
  const { topic, participants, vocabulary } = v;
  return (topic === undefined || text(topic, max.topic))
    && (participants === undefined || (Array.isArray(participants) && participants.length <= max.participants
      && participants.every(p => object(p) && text(p.name, max.name) && speaker(p.speaker)
        && (p.role === undefined || text(p.role, max.role)))))
    && (vocabulary === undefined || (Array.isArray(vocabulary) && vocabulary.length <= max.vocabulary
      && vocabulary.every(t => text(t, max.term))));
}

type WireMessage = ClientMsg & { code?: string; resume?: string; since?: number };
export function validMessage(v: unknown): v is WireMessage {
  if (!object(v)) return false;
  switch (v.type) {
    case "set_locale": return locale(v.locale);
    case "hello":
    case "set_mode":
      return (v.mode === "manual" || v.mode === "auto" || v.mode === "radar")
        && (v.type !== "hello" || v.locale === undefined || locale(v.locale))
        && (v.since === undefined || (v.type === "hello" && number(v.since, Number.MAX_SAFE_INTEGER)))
        && (v.resume === undefined || (v.type === "hello" && typeof v.resume === "string" && /^(?:[a-f0-9]{64})?$/.test(v.resume)))
        && (v.code === undefined || (v.type === "hello" && text(v.code, 512)));
    case "transcript":
    case "text_input":
      return text(v.text, 12000) && number(v.seq, Number.MAX_SAFE_INTEGER)
        && (v.type === "text_input" || ((v.kind === "final" || v.kind === "interim")
          && speaker(v.speaker) && (v.speechAgoMs === undefined || number(v.speechAgoMs, 86_400_000))));
    case "check_recent": return number(v.windowMs, 120000) && v.windowMs !== 0;
    case "check_claim":
    case "check_deep":
    case "dismiss_claim": return text(v.claimId, 128) && !!v.claimId;
    case "set_brief": return brief(v.brief);
    case "reset": return true;
    case "wrap_up":
      return Array.isArray(v.want) && v.want.length > 0 && v.want.length <= 2
        && v.want.every(x => x === "topics" || x === "ground") && new Set(v.want).size === v.want.length;
    default: return false;
  }
}

/** `others`: exact origins of a web published elsewhere (ALLOWED_ORIGINS), besides the service's own. */
export function allowedOrigin(req: IncomingMessage, production: boolean, others: readonly string[] = []): boolean {
  const { origin, host } = req.headers;
  if (origin === undefined || others.includes(origin)) return true;
  if (!host || !URL.canParse(origin)) return false;
  const url = new URL(origin);
  if (url.origin !== origin || !["http:", "https:"].includes(url.protocol)) return false;
  if (production) return url.host === host.toLowerCase() && (url.protocol === "https:" || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname));
  return url.host === host.toLowerCase() || ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname);
}
