import { prepareAudio, streamPcm, type AudioInput } from "./pcm";

/** Microphone → 16 kHz PCM16 chunks of 100 ms, base64-encoded for the Live API. */
export type Mic = AudioInput;

export async function startMic(
  onChunk: (base64: string, rms: number) => void,
  ctx = prepareAudio(),
  report?: (running: boolean) => void,
): Promise<Mic> {
  let stream: MediaStream | undefined;
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        // A table is a far-field, multi-speaker setting: browser noise suppression tends to eat distant voices,
        // so the transcriber gets the raw-ish signal and handles the noise itself.
        echoCancellation: true,
        noiseSuppression: false,
        autoGainControl: true,
      },
    });
    return await streamPcm(stream, onChunk, undefined, ctx, report);
  } catch (err) {
    stream?.getTracks().forEach(track => track.stop());
    void ctx.close();
    throw err;
  }
}

export interface MicBrowser {
  readonly userAgent: string;
  readonly mediaDevices?: { readonly getUserMedia?: unknown };
  /** Only on iOS: true in the app added to the home screen. */
  readonly standalone?: boolean;
}

/** A browser opened inside another app. If in doubt, it isn't one. */
function insideApp({ userAgent, standalone }: MicBrowser): boolean {
  // The installed app has no "Safari/" either, but the person can allow the microphone there.
  if (standalone === true) return false;
  return (
    userAgent.includes("; wv)") ||
    (userAgent.includes("AppleWebKit") && !userAgent.includes("Safari/")) ||
    /Twitter|FBAN|FBAV|Instagram/.test(userAgent)
  );
}

/** The microphone can't be allowed here: only another browser will do. */
export function micBlocked(errorName: string, browser: MicBrowser): boolean {
  if (!browser.mediaDevices?.getUserMedia) return true;
  return errorName === "NotAllowedError" && insideApp(browser);
}
