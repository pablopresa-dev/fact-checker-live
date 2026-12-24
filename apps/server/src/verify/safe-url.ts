import { isIP } from "node:net";

const INTERNAL = /(?:^|\.)(?:localhost|local|internal|intranet|lan|home|corp|test|invalid|example|onion|arpa)$/;

/**
 * A web address that can be shown as a source. The server never downloads pages itself (Gemini's URL tool does, and
 * it refuses private networks), but an address can still come from a hostile page or a third-party answer. IP
 * addresses are refused whole, in any notation: no real source uses one, and it leaves no private range to forget.
 */
export function isPublicUrl(raw: string | undefined): boolean {
  if (typeof raw !== "string" || !/^https?:\/\//i.test(raw) || !URL.canParse(raw)) return false;
  const url = new URL(raw);
  const host = url.hostname.replace(/\.$/, "");
  if (url.protocol !== "https:" && url.protocol !== "http:") return false;
  if (url.username || url.password || url.port) return false;
  return host.split(".").every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label))
    && host.includes(".") && !host.startsWith("[") && isIP(host) === 0 && !INTERNAL.test(host);
}
