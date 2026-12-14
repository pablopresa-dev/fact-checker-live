import { GoogleGenAI, type LiveConnectConfig, type LiveServerMessage, type Session } from "@google/genai";

/**
 * Streams microphone audio straight from the browser to Gemini Transcribe Live, with a single-use
 * ephemeral token from our server. A Live session lasts at most 10 minutes, so it is replaced
 * every ROTATE_MS: the new session opens first, then the old one is told the audio ended and is
 * closed after the final, an idle timeout or a bounded drain.
 */

const ROTATE_MS = 9 * 60_000;
const DRAIN_MS = 5_000;
const MAX_DRAIN_MS = 30_000;
type Timer = ReturnType<typeof setTimeout>;

interface Handoff {
  old: Session;
  finals: { text: string; languageCode?: string }[];
  partial?: string;
}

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
  private unfinished = new WeakSet<Session>();
  private draining = new Map<Session, { idle: Timer; limit: Timer }>();
  private handoff?: Handoff;

  constructor(private readonly ev: TranscriberEvents) {}

  async start(): Promise<void> {
    this.stopped = false;
    this.ev.onStatus("connecting");
    const session = await this.open();
    if (this.stopped) return session.close();
    this.active = session;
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
      if (this.stopped) return next.close();
      const old = this.active;
      this.active = next;
      if (old) this.retire(old);
      this.scheduleRotate();
    } catch (err) {
      if (this.stopped) return;
      this.ev.onError(`No se pudo renovar la sesión de transcripción: ${String(err)}`);
      this.rotateTimer = setTimeout(() => void this.rotate(), 5_000);
    }
  }

  private retire(s: Session): void {
    this.closing.add(s);
    // Keep sending audio to the new socket. Only defer its text if the previous
    // socket still owes a final, which would otherwise erase the new partial.
    if (this.active && this.unfinished.has(s)) this.handoff = { old: s, finals: [] };
    this.draining.set(s, {
      idle: setTimeout(() => this.finishDrain(s), DRAIN_MS),
      limit: setTimeout(() => this.finishDrain(s), MAX_DRAIN_MS),
    });
    try {
      s.sendRealtimeInput({ audioStreamEnd: true });
    } catch {
      this.finishDrain(s);
    }
  }

  private finishDrain(s: Session, closed = false): void {
    const timers = this.draining.get(s);
    if (!timers) return;
    this.draining.delete(s);
    clearTimeout(timers.idle);
    clearTimeout(timers.limit);
    if (!closed) s.close();
    if (this.unfinished.has(s)) this.ev.onError("Quedó un fragmento de audio sin confirmar al cerrar la conexión.");
    const waiting = this.handoff;
    if (waiting?.old !== s) return;
    this.handoff = undefined;
    for (const line of waiting.finals) this.ev.onFinal(line.text, line.languageCode);
    if (waiting.partial && !this.stopped) this.ev.onInterim(waiting.partial);
  }

  private async reconnect(): Promise<void> {
    if (this.stopped) return;
    this.ev.onStatus("reconnecting");
    const delay = Math.min(10_000, 500 * 2 ** this.retries++);
    await new Promise((r) => setTimeout(r, delay));
    if (this.stopped) return;
    try {
      const session = await this.open();
      if (this.stopped) return session.close();
      this.active = session;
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
          if (!session) return;
          if (this.closing.has(session)) return this.finishDrain(session, true);
          if (this.stopped) return;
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
    if (!c || !from) return;
    const timers = this.draining.get(from);
    if (from !== this.active && !timers) return;
    const waiting = this.handoff?.old === from ? undefined : this.handoff;
    const partial = c.interimInputTranscription?.text;
    if (partial) {
      this.unfinished.add(from);
      if (timers) {
        clearTimeout(timers.idle);
        timers.idle = setTimeout(() => this.finishDrain(from), DRAIN_MS);
      } else if (waiting) waiting.partial = partial;
      else this.ev.onInterim(partial);
    }
    if (c.inputTranscription?.text) {
      this.unfinished.delete(from);
      const { text, languageCode } = c.inputTranscription;
      if (waiting) {
        waiting.finals.push({ text, languageCode });
        waiting.partial = undefined;
      } else this.ev.onFinal(text, languageCode);
      if (timers) this.finishDrain(from);
    }
  }
}
