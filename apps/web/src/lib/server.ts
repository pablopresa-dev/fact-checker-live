import type { ClientMsg, ServerMsg, SessionBrief } from "@fcl/shared";

const ACCESS_KEY = "fcl_access_code";

export function storedCode(): string {
  return typeof window === "undefined" ? "" : window.localStorage.getItem(ACCESS_KEY) ?? "";
}

export function consumeInvite(): void {
  const url = new URL(window.location.href);
  const fragment = new URLSearchParams(url.hash.slice(1));
  const code = fragment.get("code") ?? url.searchParams.get("code");
  if (fragment.has("code")) {
    fragment.delete("code");
    url.hash = fragment.toString();
  }
  if (code === null) return;
  url.searchParams.delete("code");
  window.history.replaceState(window.history.state, "", url);
  window.localStorage.setItem(ACCESS_KEY, code.trim());
}

/** True if the page was opened with ?inicio=llamada. Removes it, so that a reload does not repeat it. */
export function consumeCallStart(): boolean {
  const url = new URL(window.location.href);
  const start = url.searchParams.get("inicio");
  if (start === null) return false;
  url.searchParams.delete("inicio");
  window.history.replaceState(window.history.state, "", url);
  return start === "llamada";
}

/** WebSocket to our server, with automatic reconnection. Messages sent while disconnected are dropped. */
export class ServerLink {
  private ws: WebSocket | undefined;
  private retries = 0;
  private retryTimer?: ReturnType<typeof setTimeout>;
  /** The server keeps the brief only while the connection lasts, so it is sent again after a reconnection. */
  private brief: SessionBrief | null = null;

  constructor(
    private readonly onMessage: (msg: ServerMsg) => void,
    private readonly onOpen: () => void,
    private readonly onStatus: (connected: boolean) => void,
    private readonly onAuthError: () => void,
  ) {
    this.connect();
  }

  send(msg: ClientMsg): void {
    if (msg.type === "set_brief") this.brief = msg.brief;
    else if (msg.type === "reset") this.brief = null;
    if (this.ws?.readyState === window.WebSocket.OPEN) this.ws.send(JSON.stringify(msg.type === "hello" ? { ...msg, code: storedCode() } : msg));
  }

  close(): void {
    clearTimeout(this.retryTimer);
    this.ws?.close();
    this.ws = undefined;
  }

  enter(code: string): void {
    this.close();
    window.localStorage.setItem(ACCESS_KEY, code.trim());
    this.connect();
  }

  private connect(): void {
    const { location } = window;
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const url = new URL(`${proto}://${location.host}/ws`);
    const ws = new window.WebSocket(url);
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.onOpen();
      if (this.brief) this.send({ type: "set_brief", brief: this.brief });
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      try {
        const msg = JSON.parse(String(e.data)) as ServerMsg;
        // The upgrade also succeeds for rejected clients. Wait for the session.
        if (msg.type === "ready") {
          this.retries = 0;
          this.onStatus(true);
        }
        this.onMessage(msg);
      } catch {
        /* ignore malformed */
      }
    };
    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      this.ws = undefined;
      this.onStatus(false);
      if (event.code === 4401) {
        this.onAuthError();
        return;
      }
      if (event.code === 4429) {
        this.onMessage({ type: "notice", level: "warn", text: "Se ha alcanzado el límite de esta red. Volveremos a intentarlo en un minuto." });
        this.retryTimer = setTimeout(() => this.connect(), 60_000);
        return;
      }
      this.retryTimer = setTimeout(() => this.connect(), Math.min(5_000, 300 * 2 ** this.retries++));
    };
  }
}
