import { GoogleGenAI, type LiveConnectConfig, type LiveServerMessage, type Session } from "@google/genai";

/**
 * Streams microphone audio straight from the browser to Gemini Transcribe Live, with a single-use
 * ephemeral token from our server. A Live session lasts at most 10 minutes, so it is replaced
 * every ROTATE_MS: the new session opens first, then the old one is told the audio ended and is
 * closed a few seconds later, so its last final transcript still arrives.
 */

const ROTATE_MS = 9 * 60_000;
const DRAIN_MS = 5_000;

export interface TranscriberEvents {
  onInterim(text: string): void;
  onFinal(text: string, languageCode?: string): void;
  onStatus(status: "connecting" | "live" | "reconnecting" | "stopped"): void;
  onError(message: string): void;
}

interface TokenResponse {
  token: string;
  model: string;
  config: LiveConnectConfig;
  error?: string;
}

export class Transcriber {
  private active: Session | undefined;
  private rotateTimer: ReturnType<typeof setTimeout> | undefined;
  private stopped = true;
  private retries = 0;
  /** Sessions we close on purpose; their onclose must not trigger a reconnect. */
  private closing = new WeakSet<Session>();

  constructor(private readonly ev: TranscriberEvents) {}

  async start(): Promise<void> {
    this.stopped = false;
    this.ev.onStatus("connecting");
    this.active = await this.open();
    this.ev.onStatus("live");
    this.scheduleRotate();
  }

  sendAudio(base64: string): void {
    this.active?.sendRealtimeInput({ audio: { data: base64, mimeType: "audio/pcm;rate=16000" } });
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.rotateTimer);
    const s = this.active;
    this.active = undefined;
    if (s) this.retire(s);
    this.ev.onStatus("stopped");
  }

  private scheduleRotate(): void {
    clearTimeout(this.rotateTimer);
    this.rotateTimer = setTimeout(() => void this.rotate(), ROTATE_MS);
  }

  private async rotate(): Promise<void> {
    if (this.stopped) return;
    try {
      const next = await this.open();
      const old = this.active;
      this.active = next;
      if (old) this.retire(old);
      this.scheduleRotate();
    } catch (err) {
      this.ev.onError(`No se pudo renovar la sesión de transcripción: ${String(err)}`);
      this.rotateTimer = setTimeout(() => void this.rotate(), 5_000);
    }
  }

  private retire(s: Session): void {
    this.closing.add(s);
    try {
      s.sendRealtimeInput({ audioStreamEnd: true });
    } catch {
      /* already closed */
    }
    setTimeout(() => s.close(), DRAIN_MS);
  }

  private async reconnect(): Promise<void> {
    if (this.stopped) return;
    this.ev.onStatus("reconnecting");
    const delay = Math.min(10_000, 500 * 2 ** this.retries++);
    await new Promise((r) => setTimeout(r, delay));
    if (this.stopped) return;
    try {
      this.active = await this.open();
      this.retries = 0;
      this.ev.onStatus("live");
      this.scheduleRotate();
    } catch (err) {
      this.ev.onError(String(err));
      void this.reconnect();
    }
  }

  private async open(): Promise<Session> {
    const res = await fetch("/api/token", { method: "POST" });
    const body = (await res.json()) as TokenResponse;
    if (!res.ok) throw new Error(body.error ?? `token: HTTP ${res.status}`);

    const ai = new GoogleGenAI({ apiKey: body.token, httpOptions: { apiVersion: "v1beta" } });
    let session: Session | undefined;
    session = await ai.live.connect({
      model: body.model,
      config: body.config,
      callbacks: {
        onmessage: (m: LiveServerMessage) => this.onMessage(m, session),
        onerror: (e: ErrorEvent) => this.ev.onError(e.message || "Error en la conexión de transcripción"),
        onclose: (e: CloseEvent) => {
          if (!session || this.closing.has(session) || this.stopped) return;
          if (session === this.active) {
            if (e.reason) this.ev.onError(`Transcripción cerrada: ${e.reason}`);
            this.active = undefined;
            void this.reconnect();
          }
        },
      },
    });
    return session;
  }

  private onMessage(m: LiveServerMessage, from: Session | undefined): void {
    const c = m.serverContent;
    if (!c) return;
    // Interim text only from the current session; a draining one may still send finals.
    if (c.interimInputTranscription?.text && from === this.active) {
      this.ev.onInterim(c.interimInputTranscription.text);
    }
    if (c.inputTranscription?.text) {
      this.ev.onFinal(c.inputTranscription.text, c.inputTranscription.languageCode);
    }
  }
}
