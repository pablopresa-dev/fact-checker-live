import type { LiveConnectConfig, LiveServerMessage, Session } from "@google/genai";
import type { UiLocale } from "@fcl/shared";
import { tokenUrl } from "./origin";
import { SpeechEnd, SpeechPauses } from "./pauses";
import { storedCode } from "./server";

/**
 * Streams microphone audio straight from the browser to Gemini Transcribe Live, with a single-use
 * ephemeral token from our server. A Live session lasts at most 10 minutes, so it is replaced
 * every ROTATE_MS: the new session opens first, then the old one is told the audio ended and is
 * closed after the final, an idle timeout or a bounded drain.
 */

const ROTATE_MS = 9 * 60_000;
const DRAIN_MS = 5_000;
const MAX_DRAIN_MS = 30_000;
/**
 * In a debate nobody stops talking, so the Live model never closes the utterance on its own. Its text
 * then falls further behind the longer the utterance runs: in a replayed TV debate it kept pace for
 * about two minutes and then lost about 20 s per minute, until the 9-minute rotation (up to 2.5 min
 * late). Close the utterance by switching to a fresh session at the first short pause after
 * LONG_UTTERANCE_MS, or anyway at MAX_UTTERANCE_MS.
 */
const LONG_UTTERANCE_MS = 60_000;
const MAX_UTTERANCE_MS = 100_000;
type Timer = ReturnType<typeof setTimeout>;

/** Loudness (RMS, 0 to 1) of a base64 chunk of 16-bit little-endian PCM. */
export function pcmLevel(base64: string): number {
  const bin = atob(base64);
  const n = bin.length >> 1;
  if (!n) return 0;
  let sum = 0;
  for (let i = 0; i < n; i++) {
    let v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
    if (v >= 0x8000) v -= 0x10000;
    sum += v * v;
  }
  return Math.sqrt(sum / n) / 32768;
}

interface Handoff {
  old: Session;
  finals: { text: string; languageCode?: string; speechEnd?: number }[];
  partial?: string;
  partialEnd?: number;
}

export interface TranscriberEvents {
  /** `speechEnd`: when the speech of this text ended (Date.now() clock), if it is known. */
  onInterim(text: string, speechEnd?: number): void;
  onFinal(text: string, languageCode?: string, speechEnd?: number): void;
  onStatus(status: "connecting" | "live" | "reconnecting" | "stopped"): void;
  onError(message: string): void;
  onAuthError?(): void;
}

interface TokenResponse {
  token: string;
  model: string;
  config: LiveConnectConfig;
  error?: string;
}

export class TranscriptionLimit extends Error {}

export async function readTokenResponse(res: Response, onAuthError?: () => void, locale: UiLocale = "es"): Promise<TokenResponse> {
  const text = await res.text();
  let body: TokenResponse | undefined;
  try {
    body = JSON.parse(text);
  } catch {
    // Proxies can return HTML or an empty body when the service is unavailable.
  }
  if (res.status === 401) {
    onAuthError?.();
    throw new Error(body?.error ?? (locale === "en" ? "Invitation code required or invalid." : "Código de invitación necesario o no válido."));
  }
  if (res.status === 429) {
    const daily = !!(body?.error?.includes("hoy") || /today/i.test(body?.error ?? ""));
    throw new TranscriptionLimit(
      locale === "en"
        ? daily
          ? "Today's transcription limit has been reached. You can review your cards and come back tomorrow."
          : "This network has reached its transcription limit. Try again later."
        : daily
          ? "Se ha alcanzado el límite de transcripción de hoy. Puedes consultar las tarjetas y volver mañana."
          : "Esta red ha alcanzado el límite de transcripción. Inténtalo más tarde.",
    );
  }
  if (!res.ok) {
    throw new Error(body?.error ?? (locale === "en" ? `The server isn't responding (HTTP ${res.status})` : `El servidor no responde (HTTP ${res.status})`));
  }
  if (!body?.token || !body.model || !body.config) {
    throw new Error(locale === "en" ? "The server didn't return a valid token." : "El servidor no devolvió un token válido.");
  }
  return body;
}

/** Seconds of a duration as the API writes it ("12.340s"). */
function seconds(offset: string | undefined): number | undefined {
  const n = offset ? Number.parseFloat(offset) : NaN;
  return Number.isFinite(n) && n > 0 ? n : undefined;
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
  /** When each session started the utterance it has not finalized yet. */
  private utteranceSince = new WeakMap<Session, number>();
  private pauses = new SpeechPauses();
  private speech = new SpeechEnd();
  /** When each session got its first audio: the origin of the offsets it reports. */
  private audioSince = new WeakMap<Session, number>();
  private rotating = false;
  private rotateAfterHandoff = false;

  constructor(
    private readonly ev: TranscriberEvents,
    private languageCodes: readonly string[] = ["es-ES"],
    private vocabulary: readonly string[] = [],
    private locale: UiLocale = "es",
  ) {}

  setLocale(locale: UiLocale): void {
    this.locale = locale;
  }

  setLanguageCodes(codes: readonly string[]): void {
    if (codes.join() === this.languageCodes.join()) return;
    this.languageCodes = codes;
    this.renew();
  }

  /** Names the transcription should get right: briefVocabulary(brief). They are fixed when a session opens, so a change opens another. */
  setVocabulary(terms: readonly string[]): void {
    if (terms.join("\n") === this.vocabulary.join("\n")) return;
    this.vocabulary = terms;
    this.renew();
  }

  private renew(): void {
    if (this.stopped || !this.active || this.rotating) return;
    // Only one previous stream can owe a final at a time.
    if (this.handoff) this.rotateAfterHandoff = true;
    else void this.rotate();
  }

  async start(): Promise<void> {
    this.stopped = false;
    this.ev.onStatus("connecting");
    const session = await this.openSelected();
    if (this.stopped) return session.close();
    this.active = session;
    this.ev.onStatus("live");
    this.scheduleRotate();
  }

  sendAudio(base64: string): void {
    const s = this.active;
    s?.sendRealtimeInput({ audio: { data: base64, mimeType: "audio/pcm;rate=16000" } });
    const level = pcmLevel(base64);
    if (s && !this.audioSince.has(s)) this.audioSince.set(s, Date.now());
    this.speech.push(level, Date.now());
    const pause = this.pauses.push(level);
    const since = s ? this.utteranceSince.get(s) : undefined;
    if (since === undefined || this.rotating || this.handoff || this.draining.size) return;
    const ms = Date.now() - since;
    if (ms >= MAX_UTTERANCE_MS || (pause && ms >= LONG_UTTERANCE_MS)) void this.rotate();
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
    if (this.stopped || this.rotating || !this.active) return;
    clearTimeout(this.rotateTimer);
    this.rotating = true;
    try {
      const next = await this.openSelected();
      if (this.stopped) return next.close();
      const old = this.active;
      this.active = next;
      if (old) this.retire(old);
      else this.ev.onStatus("live");
      this.scheduleRotate();
    } catch (err) {
      if (this.stopped) return;
      if (err instanceof TranscriptionLimit) {
        this.ev.onError(err.message);
        this.stop();
        return;
      }
      this.ev.onError(
        this.locale === "en"
          ? "Transcription was interrupted. Retrying."
          : "Se ha interrumpido la transcripción. Volveré a intentarlo.",
      );
      if (this.active) this.rotateTimer = setTimeout(() => void this.rotate(), 5_000);
      else void this.reconnect();
    } finally {
      this.rotating = false;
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
    if (this.unfinished.has(s)) {
      this.ev.onError(
        this.locale === "en"
          ? "A piece of audio went unconfirmed when the connection closed."
          : "Quedó un fragmento de audio sin confirmar al cerrar la conexión.",
      );
    }
    const waiting = this.handoff;
    if (waiting?.old !== s) return;
    this.handoff = undefined;
    for (const line of waiting.finals) this.ev.onFinal(line.text, line.languageCode, line.speechEnd);
    if (waiting.partial && !this.stopped) this.ev.onInterim(waiting.partial, waiting.partialEnd);
    if (this.rotateAfterHandoff) {
      this.rotateAfterHandoff = false;
      void this.rotate();
    }
  }

  private async reconnect(): Promise<void> {
    if (this.stopped) return;
    this.ev.onStatus("reconnecting");
    const delay = Math.min(10_000, 500 * 2 ** this.retries++);
    await new Promise((r) => setTimeout(r, delay));
    if (this.stopped) return;
    try {
      const session = await this.openSelected();
      if (this.stopped) return session.close();
      this.active = session;
      this.retries = 0;
      this.ev.onStatus("live");
      this.scheduleRotate();
    } catch (err) {
      if (this.stopped) return;
      if (err instanceof TranscriptionLimit) {
        this.ev.onError(err.message);
        this.stop();
        return;
      }
      this.ev.onError(
        this.locale === "en" ? "Still trying to restore transcription." : "Sigo intentando recuperar la transcripción.",
      );
      void this.reconnect();
    }
  }

  /** Discard a connection opened for an obsolete choice, even during startup or reconnection. */
  private async openSelected(): Promise<Session> {
    for (;;) {
      const codes = this.languageCodes, terms = this.vocabulary;
      const session = await this.open(codes, terms);
      if (this.stopped || (codes === this.languageCodes && terms === this.vocabulary)) return session;
      session.close();
    }
  }

  private async open(languageCodes: readonly string[], vocabulary: readonly string[]): Promise<Session> {
    const code = storedCode();
    const res = await fetch(tokenUrl(), {
      method: "POST",
      headers: { "Content-Type": "application/json", ...(code && { "X-Access-Code": code }) },
      body: JSON.stringify({ languageCodes, ...(vocabulary.length && { vocabulary }) }),
    });
    const body = await readTokenResponse(res, () => {
      if (!this.stopped) this.ev.onAuthError?.();
    }, this.locale);

    const { GoogleGenAI } = await import("@google/genai");
    const ai = new GoogleGenAI({ apiKey: body.token, httpOptions: { apiVersion: "v1beta" } });
    let session: Session | undefined;
    session = await ai.live.connect({
      model: body.model,
      config: body.config,
      callbacks: {
        onmessage: (m: LiveServerMessage) => this.onMessage(m, session),
        onerror: () => this.ev.onError(this.locale === "en" ? "Transcription was interrupted." : "Se ha interrumpido la transcripción."),
        onclose: (e: CloseEvent) => {
          if (!session) return;
          if (this.closing.has(session)) return this.finishDrain(session, true);
          if (this.stopped) return;
          if (session === this.active) {
            if (e.reason) {
              this.ev.onError(
                this.locale === "en"
                  ? "Transcription dropped. Trying to restore it."
                  : "Se ha cortado la transcripción. Intento recuperarla.",
              );
            }
            this.active = undefined;
            if (!this.rotating) void this.reconnect();
          }
        },
      },
    });
    return session;
  }

  /** The end the API gives, if it does; otherwise the last sound heard, when there is silence now. */
  private speechEnd(from: Session, offset: string | undefined): number | undefined {
    const since = this.audioSince.get(from);
    const end = seconds(offset);
    if (since !== undefined && end !== undefined) return since + end * 1000;
    // The levels are those of the audio going to the active session.
    return from === this.active ? this.speech.at() : undefined;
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
      if (!this.utteranceSince.has(from)) this.utteranceSince.set(from, Date.now());
      if (timers) {
        clearTimeout(timers.idle);
        timers.idle = setTimeout(() => this.finishDrain(from), DRAIN_MS);
      }
      const end = this.speechEnd(from, c.interimInputTranscription?.endOffset);
      if (!timers && waiting) Object.assign(waiting, { partial, partialEnd: end });
      else if (!timers) this.ev.onInterim(partial, end);
    }
    if (c.inputTranscription?.text) {
      this.unfinished.delete(from);
      this.utteranceSince.delete(from);
      const { text, languageCode, endOffset } = c.inputTranscription;
      const speechEnd = this.speechEnd(from, endOffset);
      if (waiting) {
        waiting.finals.push({ text, languageCode, speechEnd });
        waiting.partial = undefined;
      } else this.ev.onFinal(text, languageCode, speechEnd);
      if (timers) this.finishDrain(from);
    }
  }
}
