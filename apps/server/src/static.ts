import { realpathSync } from "node:fs";
import { readFile, realpath, stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { extname, isAbsolute, relative, resolve, sep } from "node:path";

const mime: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json",
  ".webmanifest": "application/manifest+json",
  ".png": "image/png",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ico": "image/x-icon",
};

function inside(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel !== ".." && !rel.startsWith(".." + sep) && !isAbsolute(rel);
}

export function staticRoot(dir: string): string | undefined {
  try {
    return realpathSync(dir);
  } catch {
    return undefined;
  }
}

export async function serveStatic(root: string, req: IncomingMessage, res: ServerResponse): Promise<boolean> {
  if (req.method !== "GET" && req.method !== "HEAD") return false;
  // Inspect the raw path before URL normalization can erase traversal segments.
  let path: string;
  try {
    path = decodeURIComponent((req.url ?? "/").split("?")[0]!);
  } catch {
    return false;
  }
  if (!path.startsWith("/") || path.startsWith("/ws") || path === "/api" || path.startsWith("/api/") ||
      /[\\:\0]/.test(path) || path.split("/").includes("..")) return false;

  const asset = path.startsWith("/assets/");
  let file = resolve(root, "." + path);
  if (!inside(root, file)) return false;
  try {
    if (!(await stat(file).catch(() => undefined))?.isFile()) {
      if (asset || (extname(path) && req.headers["sec-fetch-mode"] !== "navigate")) return false;
      file = resolve(root, "index.html");
    }
    // A symlink inside dist must not make files outside it public.
    const target = await realpath(file);
    if (!inside(root, target)) return false;
    const data = await readFile(target);
    res.writeHead(200, {
      "Content-Type": mime[extname(file).toLowerCase()] ?? "application/octet-stream",
      "Content-Length": data.length,
      "Cache-Control": asset ? "public, max-age=31536000, immutable" : "no-cache",
      "Referrer-Policy": "no-referrer",
    });
    res.end(req.method === "HEAD" ? undefined : data);
    return true;
  } catch {
    return false;
  }
}
