import type { IncomingMessage, ServerResponse } from "node:http";

export function protect(res: ServerResponse, host?: string) {
  // Some browsers do not include WebSockets in 'self'. Only reflect a syntactically valid authority.
  const local = host && /^(?:[a-z0-9.-]+|\[::1\])(?::[0-9]{1,5})?$/i.test(host) ? host : "";
  const socket = local ? "wss://" + local + (/^(localhost|127\.0\.0\.1|\[::1\])(:|$)/.test(local) ? " ws://" + local : "") : "";
  res.setHeader("Content-Security-Policy", [
    "default-src 'self'",
    "base-uri 'none'",
    "object-src 'none'",
    "frame-ancestors 'none'",
    "form-action 'self'",
    "script-src 'self'",
    // React, the floating window and the sandboxed Google srcdoc all use inline styles.
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' data: https://fonts.gstatic.com",
    "img-src 'self' data: blob: https://*.gstatic.com https://*.google.com https://*.googleusercontent.com",
    "frame-src 'self' about:",
    "worker-src 'self' blob:",
    "media-src 'self' blob:",
    "connect-src 'self' https://generativelanguage.googleapis.com wss://generativelanguage.googleapis.com " + socket,
  ].join("; "));
  res.setHeader("X-Content-Type-Options", "nosniff");
  res.setHeader("Referrer-Policy", "no-referrer");
  res.setHeader("Permissions-Policy",
    "camera=(), geolocation=(), microphone=(self), display-capture=(self), picture-in-picture=(self), screen-wake-lock=(self)");
}

/**
 * CORS of /api/token for the origins of ALLOWED_ORIGINS. True if it has answered (a preflight). Any other origin gets
 * no CORS headers, and without a list nothing changes.
 */
export function cors(req: IncomingMessage, res: ServerResponse, origins: readonly string[]): boolean {
  if (!origins.length) return false;
  const { origin } = req.headers;
  const known = origin !== undefined && origins.includes(origin);
  res.setHeader("Vary", "Origin");
  // Also on errors: the page has to read why it was refused.
  if (known) res.setHeader("Access-Control-Allow-Origin", origin);
  if (req.method !== "OPTIONS") return false;
  if (known) {
    res.setHeader("Access-Control-Allow-Methods", "POST");
    res.setHeader("Access-Control-Allow-Headers", "Content-Type, X-Access-Code");
    res.setHeader("Access-Control-Max-Age", "7200");
  }
  res.writeHead(known ? 204 : 403).end();
  return true;
}
