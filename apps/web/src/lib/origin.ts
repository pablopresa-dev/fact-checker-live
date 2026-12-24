/**
 * Origen del servidor (token y WebSocket) cuando la web se publica en otro sitio, p. ej. https://servidor.example.
 * Se fija al compilar con VITE_API_ORIGIN. Vacío: el mismo origen que la página. Fuera de Vite, en las pruebas, no hay `env`.
 */
const API_ORIGIN = ((import.meta as { env?: { VITE_API_ORIGIN?: string } }).env?.VITE_API_ORIGIN ?? "").trim();

export function tokenUrl(api = API_ORIGIN): string {
  return api ? new URL("/api/token", api).href : "/api/token";
}

/** https pasa a wss, y http (en local) a ws. */
export function socketUrl(page: Pick<Location, "protocol" | "host">, api = API_ORIGIN): URL {
  const url = new URL("/ws", api || `${page.protocol}//${page.host}`);
  url.protocol = url.protocol === "https:" ? "wss:" : "ws:";
  return url;
}
