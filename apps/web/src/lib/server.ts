import type { ClientMsg, ServerMsg } from "@fcl/shared";

/** WebSocket to our server, with automatic reconnection. Messages sent while disconnected are dropped. */
export class ServerLink {
  private ws: WebSocket | undefined;
  private closed = false;
  private retries = 0;

  constructor(
    private readonly onMessage: (msg: ServerMsg) => void,
    private readonly onOpen: () => void,
    private readonly onStatus: (connected: boolean) => void,
  ) {
    this.connect();
  }

  send(msg: ClientMsg): void {
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg));
  }

  close(): void {
    this.closed = true;
    this.ws?.close();
  }

  private connect(): void {
    const proto = location.protocol === "https:" ? "wss" : "ws";
    const ws = new WebSocket(`${proto}://${location.host}/ws`);
    this.ws = ws;
    ws.onopen = () => {
      this.retries = 0;
      this.onStatus(true);
      this.onOpen();
    };
    ws.onmessage = (e) => {
      try {
        this.onMessage(JSON.parse(String(e.data)) as ServerMsg);
      } catch {
        /* ignore malformed */
      }
    };
    ws.onclose = () => {
      this.onStatus(false);
      if (this.closed) return;
      setTimeout(() => this.connect(), Math.min(5_000, 300 * 2 ** this.retries++));
    };
  }
}
