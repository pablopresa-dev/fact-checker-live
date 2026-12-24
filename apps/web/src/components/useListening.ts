import { useCallback, useEffect, useRef, useState } from "react";
import type { Speaker, UiLocale } from "@fcl/shared";
import { CallAudioError, startCallAudio } from "../lib/call-audio";
import { micBlocked, startMic, type Mic, type MicBrowser } from "../lib/mic";
import { prepareAudio, type AudioInput } from "../lib/pcm";
import { Transcriber, TranscriptionLimit } from "../lib/transcriber";
import { speakerName, type Channel, type ListenStatus, type Place } from "./model";

/** Sound level per channel, outside React: ten updates a second must not redraw the page. */
export class Levels {
  private readonly subs = new Set<(channel: Channel, rms: number) => void>();

  push(channel: Channel, rms: number) {
    for (const fn of this.subs) fn(channel, rms);
  }

  subscribe(fn: (channel: Channel, rms: number) => void): () => void {
    this.subs.add(fn);
    return () => void this.subs.delete(fn);
  }
}

interface Options {
  languageCodes: readonly string[];
  /** Names the transcription should get right. */
  vocabulary: readonly string[];
  locale?: UiLocale;
  onText(kind: "final" | "interim", text: string, speaker?: Speaker, speechEnd?: number): void;
  onError(message: string): void;
  onAuthError(): void;
}

type ChannelStatus = Exclude<ListenStatus, "paused">;

const speakerOf = (channel: Channel): Speaker | undefined => (channel === "mesa" ? undefined : channel);

/** What went wrong and what to do about it, in the person's words. */
export function explain(
  err: unknown,
  step: "call" | "mic" | Channel,
  locale: UiLocale = "es",
  browser: MicBrowser = navigator,
): string {
  const en = locale === "en";
  if (err instanceof CallAudioError) {
    // These messages already say what to do.
    if (err.code === "unsupported") {
      return `${err.message} ${en ? "You can also use “In person”." : "También puedes usar «En persona»."}`;
    }
    return err.message;
  }
  if (err instanceof TranscriptionLimit) return err.message;
  if (step === "mic") {
    const name = err instanceof DOMException ? err.name : "";
    if (micBlocked(name, browser)) {
      return en
        ? "This browser doesn't allow the microphone. Open dehecho.vercel.app in Safari or Chrome."
        : "Este navegador no deja usar el micrófono. Abre dehecho.vercel.app en Safari o Chrome.";
    }
    if (name === "NotAllowedError") {
      return en
        ? "The browser doesn't have permission to use the microphone. Allow it from the icon next to the address bar and try again."
        : "El navegador no tiene permiso para usar el micrófono. Actívalo en el icono junto a la dirección y vuelve a intentarlo.";
    }
    if (name === "NotFoundError") {
      return en
        ? "No microphone found. Connect one and try again."
        : "No encuentro ningún micrófono. Conecta uno y vuelve a intentarlo.";
    }
    if (name === "NotReadableError") {
      return en
        ? "Another app is using the microphone. Close it or choose another microphone and try again."
        : "Otra aplicación está usando el micrófono. Ciérrala o elige otro micrófono y vuelve a intentarlo.";
    }
    return en ? "Couldn't open the microphone. Try again." : "No se pudo abrir el micrófono. Vuelve a intentarlo.";
  }
  if (step === "call") return en ? "Couldn't listen to the call. Share it again." : "No se pudo escuchar la llamada. Vuelve a compartirla.";
  if (en) {
    const what = step === "mesa" ? "transcription" : step === "yo" ? "transcription of your voice" : "transcription of the call";
    return `Couldn't start ${what}. Check your connection and try again.`;
  }
  const what = step === "mesa" ? "la transcripción" : step === "yo" ? "la transcripción de tu voz" : "la transcripción de la llamada";
  return `No se pudo empezar ${what}. Comprueba la conexión y vuelve a intentarlo.`;
}

class StepError extends Error {}

/**
 * The microphone and, in a call, the shared audio. Each voice has its own Transcriber.
 * Pausing a call closes the microphone and both transcribers but keeps the share open, because
 * the browser would ask again what to share. Nothing is sent anywhere while paused.
 */
export function useListening(options: Options) {
  const [active, setActive] = useState(false);
  const [opening, setOpening] = useState(false);
  const [channels, setChannels] = useState<Partial<Record<Channel, ChannelStatus>>>({});
  const [shareLost, setShareLost] = useState(false);
  const [failure, setFailure] = useState<string>();
  const [interim, setInterim] = useState<Partial<Record<Channel, string>>>({});
  const [heardLanguage, setHeardLanguage] = useState<string>();
  const [levels] = useState(() => new Levels());

  const opt = useRef(options);
  opt.current = options;
  const transcribers = useRef(new Map<Channel, Transcriber>());
  const mic = useRef<Mic>(undefined);
  const share = useRef<AudioInput>(undefined);
  const [micLive, setMicLive] = useState(false);
  const [shareLive, setShareLive] = useState(false);
  const wakeLock = useRef<WakeLockSentinel>(undefined);
  /** Changes on every start, pause or end, so that whatever was still opening gives up. */
  const attempt = useRef(0);
  /** Changes when a session is forgotten: its last sentences must not reach the next one. */
  const session = useRef(0);
  const { languageCodes, vocabulary, locale = "es" } = options;

  useEffect(() => {
    for (const t of transcribers.current.values()) t.setLanguageCodes(languageCodes);
    setHeardLanguage(undefined);
  }, [languageCodes]);

  useEffect(() => {
    for (const t of transcribers.current.values()) t.setVocabulary(vocabulary);
  }, [vocabulary]);

  useEffect(() => {
    for (const t of transcribers.current.values()) t.setLocale(locale);
  }, [locale]);

  const closeChannel = useCallback(
    (channel: Channel) => {
      const t = transcribers.current.get(channel);
      transcribers.current.delete(channel);
      t?.stop();
      levels.push(channel, 0);
      setChannels(({ [channel]: _, ...rest }) => rest);
      setInterim(({ [channel]: _, ...rest }) => rest);
    },
    [levels],
  );

  /** Stop capturing as soon as a quota prevents further transcription. */
  const quotaStop = useRef<() => void>(() => {});
  const openChannel = useCallback(async (channel: Channel) => {
    const from = session.current;
    const speaker = speakerOf(channel);
    const current = () => transcribers.current.get(channel) === t;
    const currentLocale = () => opt.current.locale ?? "es";
    const t: Transcriber = new Transcriber(
      {
        onAuthError: () => current() && opt.current.onAuthError(),
        onInterim: (text, speechEnd) => {
          if (!current()) return;
          setInterim((i) => ({ ...i, [channel]: text }));
          opt.current.onText("interim", text, speaker, speechEnd);
        },
        // A transcriber still delivers its last sentence after being stopped.
        onFinal: (text, languageCode, speechEnd) => {
          if (from !== session.current) return;
          opt.current.onText("final", text, speaker, speechEnd);
          if (!current()) return;
          setInterim((i) => ({ ...i, [channel]: "" }));
          if (languageCode) setHeardLanguage(languageCode);
        },
        onStatus: (s) => {
          if (!current()) return;
          if (s === "stopped") return quotaStop.current();
          setChannels((c) => ({ ...c, [channel]: s }));
        },
        onError: (m) => {
          if (from !== session.current) return;
          const prefix = speaker ? `${speakerName(speaker, currentLocale())}: ` : "";
          opt.current.onError(prefix + m);
        },
      },
      opt.current.languageCodes,
      opt.current.vocabulary,
      currentLocale(),
    );
    transcribers.current.set(channel, t);
    try {
      await t.start();
    } catch (err) {
      throw new StepError(explain(err, channel, currentLocale()));
    }
  }, []);

  const openShare = useCallback(async () => {
    let ended = false;
    let handle: AudioInput | undefined;
    const currentLocale = opt.current.locale ?? "es";
    try {
      handle = await startCallAudio(
        (b64, rms) => {
          const t = transcribers.current.get("llamada");
          if (!t) return;
          t.sendAudio(b64);
          levels.push("llamada", rms);
        },
        () => {
          ended = true;
          if (!handle || share.current !== handle) return;
          share.current = undefined;
          closeChannel("llamada");
          setShareLost(true);
        },
        setShareLive,
        currentLocale,
      );
    } catch (err) {
      throw new StepError(explain(err, "call", currentLocale));
    }
    if (ended) {
      throw new StepError(
        currentLocale === "en"
          ? "Call sharing stopped before starting. Share it again."
          : "Se dejó de compartir la llamada antes de empezar. Vuelve a compartirla.",
      );
    }
    return handle;
  }, [closeChannel, levels]);

  /** Close the microphone and every transcriber. The shared audio is left alone. */
  const halt = useCallback(() => {
    attempt.current++;
    for (const channel of [...transcribers.current.keys()]) closeChannel(channel);
    mic.current?.stop();
    mic.current = undefined;
    setMicLive(false);
    void wakeLock.current?.release();
    wakeLock.current = undefined;
    setActive(false);
    setOpening(false);
  }, [closeChannel]);

  const unshare = useCallback(() => {
    const s = share.current;
    share.current = undefined;
    s?.stop();
    setShareLost(false);
  }, []);

  quotaStop.current = () => { halt(); unshare(); };

  const keepAwake = useCallback(async () => {
    const mine = attempt.current;
    if (!mic.current || document.hidden || (wakeLock.current && !wakeLock.current.released)) return;
    const lock = await navigator.wakeLock?.request("screen").catch(() => undefined);
    if (mine !== attempt.current || document.hidden || (wakeLock.current && !wakeLock.current.released)) void lock?.release();
    else wakeLock.current = lock;
  }, []);

  useEffect(() => {
    const recover = () => {
      if (document.hidden || !mic.current) return;
      mic.current.recover();
      share.current?.recover();
      void keepAwake();
    };
    document.addEventListener("visibilitychange", recover);
    window.addEventListener("pageshow", recover);
    return () => {
      document.removeEventListener("visibilitychange", recover);
      window.removeEventListener("pageshow", recover);
    };
  }, [keepAwake]);

  /**
   * Start or resume. In a call it must run straight from a click in the page, before anything else
   * is awaited: the browser only lets a page ask what to share right after one.
   */
  const listen = useCallback(
    async (place: Place): Promise<boolean> => {
      const mine = ++attempt.current;
      const stale = () => attempt.current !== mine;
      const hadShare = !!share.current;
      setFailure(undefined);
      setActive(true);
      setOpening(true);
      let ctx: AudioContext | undefined;
      try {
        ctx = prepareAudio();
        share.current?.recover();
        if (place === "llamada" && !share.current) {
          const handle = await openShare();
          if (stale()) return handle.stop(), void ctx.close(), false;
          share.current = handle;
          setShareLost(false);
        }
        const micChannel: Channel = place === "llamada" ? "yo" : "mesa";
        let input: Mic;
        try {
          input = await startMic((b64, rms) => {
            const t = transcribers.current.get(micChannel);
            if (!t) return;
            t.sendAudio(b64);
            levels.push(micChannel, rms);
          }, ctx, running => { if (!stale()) setMicLive(running); });
        } catch (err) {
          throw new StepError(explain(err, "mic", opt.current.locale ?? "es"));
        }
        if (stale()) return input.stop(), false;
        mic.current = input;
        await Promise.all([openChannel(micChannel), ...(share.current && place === "llamada" ? [openChannel("llamada")] : [])]);
        if (stale()) return false;
        setOpening(false);
        void keepAwake();
        return true;
      } catch (err) {
        if (ctx && !mic.current && ctx.state !== "closed") void ctx.close();
        if (stale()) return false;
        halt();
        if (!hadShare) unshare();
        const fallback = (opt.current.locale ?? "es") === "en" ? "Couldn't start listening. Try again." : "No se pudo iniciar la escucha. Vuelve a intentarlo.";
        setFailure(err instanceof StepError ? err.message : fallback);
        return false;
      }
    },
    [halt, keepAwake, levels, openChannel, openShare, unshare],
  );

  /** The share ended halfway: ask again. The user's own voice is never interrupted. */
  const reshare = useCallback(async () => {
    setFailure(undefined);
    const mine = attempt.current;
    try {
      const handle = await openShare();
      if (attempt.current !== mine) return handle.stop();
      share.current = handle;
      setShareLost(false);
      if (mic.current) await openChannel("llamada");
    } catch (err) {
      if (attempt.current !== mine) return;
      closeChannel("llamada");
      if (share.current) {
        unshare();
        setShareLost(true);
      }
      const fallback = (opt.current.locale ?? "es") === "en" ? "Couldn't start listening. Try again." : "No se pudo iniciar la escucha. Vuelve a intentarlo.";
      setFailure(err instanceof StepError ? err.message : fallback);
    }
  }, [closeChannel, openChannel, openShare, unshare]);

  const end = useCallback(() => {
    halt();
    unshare();
    setFailure(undefined);
  }, [halt, unshare]);

  const forget = useCallback(() => {
    session.current++;
    setFailure(undefined);
  }, []);

  useEffect(() => end, [end]);

  const statuses = Object.values(channels);
  const status: ListenStatus = !active
    ? "paused"
    : opening || statuses.includes("connecting")
      ? "connecting"
      : !micLive || (share.current && !shareLive) || statuses.includes("reconnecting")
        ? "reconnecting"
        : "live";

  return { status, channels, shareLost, sharing: () => !!share.current, failure, interim, heardLanguage, levels, listen, pause: halt, reshare, end, forget };
}

export type Listening = ReturnType<typeof useListening>;
