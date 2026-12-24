import type { UiLocale } from "@fcl/shared";
import { prepareAudio, streamPcm, type AudioInput } from "./pcm";

/**
 * Audio of a video call, taken from what the person shares (a tab, a window or the whole screen). Nothing joins the
 * call. The browser asks every time and only after a click: call startCallAudio straight from the click handler,
 * before any other await (the microphone prompt, for example), or the browser refuses.
 */
export type CallAudioErrorCode = "cancelled" | "no_audio" | "unsupported";

export class CallAudioError extends Error {
  override name = "CallAudioError";
  constructor(readonly code: CallAudioErrorCode, message: string, options?: ErrorOptions) {
    super(message, options);
  }
}

/** Options of the Screen Capture spec that TypeScript's DOM types do not all include. Browsers ignore unknown ones. */
interface DisplayAudioConstraints extends MediaTrackConstraints {
  suppressLocalAudioPlayback?: boolean;
  restrictOwnAudio?: boolean;
}

interface SupportedDisplayConstraints extends MediaTrackSupportedConstraints {
  restrictOwnAudio?: boolean;
}

interface DisplayOptions extends DisplayMediaStreamOptions {
  audio: DisplayAudioConstraints;
  systemAudio: "include";
  windowAudio: "system";
  selfBrowserSurface: "exclude";
  surfaceSwitching: "include";
  monitorTypeSurfaces: "include";
}

function displayOptions(): DisplayOptions {
  const supported = navigator.mediaDevices.getSupportedConstraints?.() as SupportedDisplayConstraints | undefined;
  return {
    // The spec rejects audio-only requests. The video is never read, so ask for as little as possible.
    video: { frameRate: 1 },
    audio: {
      // The person must keep hearing the call.
      suppressLocalAudioPlayback: false,
      // When supported, keep the page's own verdict tones out of shared system or window audio.
      ...(supported?.restrictOwnAudio && { restrictOwnAudio: true }),
      // This is already clean, digital audio: voice processing can only damage it.
      echoCancellation: false,
      noiseSuppression: false,
      autoGainControl: false,
    },
    systemAudio: "include",
    windowAudio: "system",
    selfBrowserSurface: "exclude",
    surfaceSwitching: "include",
    monitorTypeSurfaces: "include",
  };
}

/**
 * Firefox and Safari have getDisplayMedia but never return audio. CaptureController exists only in the browsers that
 * do (desktop Chromium 109 and later), which tells them apart without reading the browser's name.
 */
export function callAudioSupported(): boolean {
  return typeof navigator !== "undefined"
    && typeof navigator.mediaDevices?.getDisplayMedia === "function"
    && "CaptureController" in globalThis
    && "AudioWorkletNode" in globalThis;
}

async function askToShare(locale: UiLocale = "es"): Promise<MediaStream> {
  try {
    return await navigator.mediaDevices.getDisplayMedia(displayOptions());
  } catch (cause) {
    const name = cause instanceof Error || cause instanceof DOMException ? cause.name : "";
    if (name === "NotAllowedError") {
      throw new CallAudioError(
        "cancelled",
        locale === "en"
          ? "The call wasn't shared. Click again and choose where it's open."
          : "No se ha compartido la llamada. Pulsa otra vez y elige dónde la tienes abierta.",
        { cause },
      );
    }
    if (name === "InvalidStateError") {
      throw new CallAudioError(
        "cancelled",
        locale === "en"
          ? "The browser needs a click to share the call. Click again."
          : "El navegador necesita un clic para compartir la llamada. Pulsa otra vez.",
        { cause },
      );
    }
    throw new CallAudioError(
      "unsupported",
      locale === "en"
        ? "Your browser or system couldn't capture the call."
        : "El navegador o el sistema no ha podido capturar la llamada.",
      { cause },
    );
  }
}

export async function startCallAudio(
  onChunk: (base64: string, rms: number) => void,
  onEnded: () => void,
  report?: (running: boolean) => void,
  locale: UiLocale = "es",
): Promise<AudioInput> {
  if (!callAudioSupported()) {
    throw new CallAudioError(
      "unsupported",
      locale === "en"
        ? "This browser can't listen to calls. Use Chrome or Edge on a computer."
        : "Este navegador no puede escuchar la llamada. Usa Chrome o Edge en un ordenador.",
    );
  }
  const ctx = prepareAudio();
  const shared = await askToShare(locale).catch(err => { void ctx.close(); throw err; });
  const release = () => shared.getTracks().forEach((t) => t.stop());
  const [audio] = shared.getAudioTracks();
  if (!audio) {
    void ctx.close();
    release();
    throw new CallAudioError(
      "no_audio",
      locale === "en"
        ? "You shared without audio. Click again and enable sharing audio too."
        : "Has compartido sin sonido. Pulsa otra vez y activa la opción de compartir también el audio.",
    );
  }

  let pcm: AudioInput | undefined;
  let over = false;
  const finish = () => {
    if (over) return false;
    over = true;
    pcm?.stop();
    release();
    return true;
  };
  // Tracks fire "ended" when the person stops sharing or closes the source, not when we call stop().
  const ended = () => {
    const running = !!pcm;
    if (finish() && running) onEnded();
  };
  audio.addEventListener("ended", ended);
  for (const video of shared.getVideoTracks()) {
    // Stopping the video of a shared tab leaves its audio running (measured in Chrome 159). That is not confirmed for
    // a window or the whole screen, so there the video stays alive, blanked and unread, until the capture ends.
    if (video.getSettings().displaySurface === "browser") video.stop();
    else {
      video.enabled = false;
      video.addEventListener("ended", ended);
    }
  }

  try {
    const started = await streamPcm(new MediaStream([audio]), onChunk, {
      // Calls can be stereo and the worklet reads one channel: mix both instead of dropping the right one.
      channelCount: 1,
      channelCountMode: "explicit",
      channelInterpretation: "speakers",
    }, ctx, report);
    if (over) started.stop();
    else pcm = started;
  } catch (cause) {
    void ctx.close();
    finish();
    throw new CallAudioError(
      "unsupported",
      locale === "en" ? "Couldn't read the call's audio." : "No se ha podido leer el audio de la llamada.",
      { cause },
    );
  }
  if (!pcm) {
    throw new CallAudioError(
      "cancelled",
      locale === "en"
        ? "Call sharing stopped before starting. Click again."
        : "Se ha dejado de compartir la llamada antes de empezar. Pulsa otra vez.",
    );
  }
  return { stop: () => void finish(), recover: () => pcm?.recover() };
}
