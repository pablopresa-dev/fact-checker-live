import { createHash, timingSafeEqual } from "node:crypto";
import type { IncomingMessage } from "node:http";

export const INVITE_ERROR = "Código de invitación necesario o no válido.";

export function extractAccessCode(req: IncomingMessage, url?: URL): string {
  const header = req.headers["x-access-code"];
  if (typeof header === "string") return header.trim();
  const bearer = req.headers.authorization?.match(/^Bearer\s+(.+)$/i);
  return (bearer?.[1] ?? url?.searchParams.get("code") ?? "").trim();
}

export function isAuthorized(provided: string, expected: string): boolean {
  if (!expected) return true;
  const digest = (value: string) => createHash("sha256").update(value).digest();
  return timingSafeEqual(digest(provided), digest(expected));
}
