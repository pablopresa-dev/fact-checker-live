import type { ClientMsg, ServerMsg, SessionBrief, UiLocale } from "@fcl/shared";
import { socketUrl } from "./origin";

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

type Line = Extract<ClientMsg, { type: "transcript" | "text_input" }>;

/** Finals wait for acknowledgement. Never replay interim guesses or a button press. */
export class ServerLink {
  private ws: WebSocket | undefined;
  private retries = 0;
  private resume = "";
  private since = 0;
  private resetsPending = 0;
  private ready = false;
  private pending = new Map<number, Line>();
  private renewal?: ReturnType<typeof setTimeout>;
  private retryTimer?: ReturnType<typeof setTimeout>;
  /** Reapply the latest brief even when it changed offline. */
  private brief: SessionBrief | null = null;

  constructor(
    private readonly onMessage: (msg: ServerMsg) => void,
    private readonly onOpen: () => void,
    private readonly onStatus: (connected: boolean, resumed?: boolean) => void,
    private readonly onAuthError: () => void,
    private readonly getLocale: () => UiLocale = () => "es",
  ) {
    this.connect();
  }

  send(msg: ClientMsg): void {
    if (msg.type === "set_brief") this.brief = msg.brief;
    if (msg.type === "reset") {
      this.pending.clear();
      this.brief = null;
      if (!this.ready || this.ws?.readyState !== window.WebSocket.OPEN) {
        this.resume = "";
        if (this.ws?.readyState === window.WebSocket.OPEN) {
          this.close();
          this.connect();
        }
        return;
      }
      this.resetsPending++;
    }
    if (msg.type === "text_input" || (msg.type === "transcript" && msg.kind === "final")) {
      if (this.pending.has(msg.seq)) return;
      this.pending.set(msg.seq, msg);
      if (this.pending.size > 32) {
        this.pending.delete(this.pending.keys().next().value!);
        this.onMessage({
          type: "notice",
          level: "warn",
          text: this.getLocale() === "en"
            ? "The outage lasted too long. Some sentences weren't checked."
            : "El corte se ha alargado. Alguna frase se ha quedado sin comprobar.",
        });
      }
    }
    if (this.ws?.readyState !== window.WebSocket.OPEN) return;
    if (msg.type === "hello") this.ws.send(JSON.stringify({ ...msg, code: storedCode(), resume: this.resume, since: this.since }));
    else if (this.ready) this.ws.send(JSON.stringify(msg));
  }

  private acknowledge(seq: number) {
    for (const n of this.pending.keys()) if (n <= seq) this.pending.delete(n);
  }

  close(): void {
    clearTimeout(this.renewal);
    clearTimeout(this.retryTimer);
    this.ready = false;
    this.resume = "";
    this.resetsPending = 0;
    this.ws?.close(1000);
    this.ws = undefined;
  }

  enter(code: string): void {
    this.close();
    window.localStorage.setItem(ACCESS_KEY, code.trim());
    this.connect();
  }

  private connect(): void {
    const ws = new window.WebSocket(socketUrl(window.location));
    this.ws = ws;
    ws.onopen = () => {
      if (this.ws !== ws) return;
      this.onOpen();
    };
    ws.onmessage = (e) => {
      if (this.ws !== ws) return;
      try {
        const msg = JSON.parse(String(e.data)) as (ServerMsg & { resume?: string; resumed?: boolean; through?: number; revision?: number })
          | { type: "ack"; seq: number } | { type: "reset_ack" };
        if (msg.type === "reset_ack") {
          this.resetsPending = Math.max(0, this.resetsPending - 1);
          return;
        }
        if (msg.type === "ack") return this.acknowledge(msg.seq);
        // The upgrade also succeeds for rejected clients. Wait for the session.
        if (msg.type === "ready") {
          this.retries = 0;
          if (!msg.resumed) this.since = 0;
          this.resume = msg.resume ?? "";
          this.ready = true;
          // Replace the transport before Cloud Run ends an hour-long request.
          clearTimeout(this.renewal);
          this.renewal = setTimeout(() => {
            if (this.ws === ws) ws.close(4000);
          }, 55 * 60_000);
          this.acknowledge(msg.through ?? -1);
          if (this.brief || msg.resumed) this.send({ type: "set_brief", brief: this.brief });
          for (const line of this.pending.values()) ws.send(JSON.stringify(line));
          this.onStatus(true, msg.resumed);
        }
        this.onMessage(msg);
        if (msg.type === "claim" && msg.revision) this.since = msg.revision;
      } catch {
        /* ignore malformed */
      }
    };
    ws.onclose = (event) => {
      if (this.ws !== ws) return;
      clearTimeout(this.renewal);
      this.ws = undefined;
      this.ready = false;
      // If reset never reached the server, resuming could mix an old conversation into a new one.
      if (this.resetsPending) {
        this.resetsPending = 0;
        this.resume = "";
      }
      this.onStatus(false);
      if (event.code === 4401) {
        this.onAuthError();
        return;
      }
      if (event.code === 4429) {
        this.onMessage({
          type: "notice",
          level: "warn",
          text: this.getLocale() === "en"
            ? "This network has reached its limit. Retrying in a minute."
            : "Se ha alcanzado el límite de esta red. Volveremos a intentarlo en un minuto.",
        });
        this.retryTimer = setTimeout(() => this.connect(), 60_000);
        return;
      }
      this.retryTimer = setTimeout(() => this.connect(), Math.min(5_000, 300 * 2 ** this.retries++));
    };
  }
}
