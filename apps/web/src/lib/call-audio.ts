/**
 * Audio of the call → 16 kHz PCM16 chunks of 100 ms, base64-encoded for the Live API.
 * Provisional version with the agreed contract: the call engine branch owns the final one.
 */
export type CallAudioErrorCode = "cancelled" | "no_audio" | "unsupported";

export class CallAudioError extends Error {
  readonly code: CallAudioErrorCode;

  constructor(code: CallAudioErrorCode, message: string) {
    super(message);
    this.name = "CallAudioError";
    this.code = code;
  }
}

/**
 * Only desktop Chromium shares audio. Firefox and Safari do have getDisplayMedia, but never return an audio track;
 * CaptureController tells them apart (https://developer.mozilla.org/docs/Web/API/CaptureController).
 */
export function callAudioSupported(): boolean {
  return typeof navigator.mediaDevices?.getDisplayMedia === "function" && "CaptureController" in window;
}

/** Must be called straight from a click: the browser asks what to share. */
export async function startCallAudio(
  onChunk: (base64: string, rms: number) => void,
  onEnded: () => void,
): Promise<{ stop(): void }> {
  if (!callAudioSupported()) {
    throw new CallAudioError("unsupported", "Este navegador no puede escuchar una llamada.");
  }
  let stream: MediaStream;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: true,
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      // Chromium hints that TypeScript does not know yet.
      ...{ systemAudio: "include", selfBrowserSurface: "exclude", surfaceSwitching: "include" },
    });
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotAllowedError") {
      throw new CallAudioError("cancelled", "No has compartido nada.");
    }
    throw err;
  }
  const stopTracks = () => stream.getTracks().forEach((t) => t.stop());
  const [track] = stream.getAudioTracks();
  if (!track) {
    stopTracks();
    throw new CallAudioError("no_audio", "Has compartido sin audio.");
  }

  const ctx = new AudioContext();
  let stopped = false;
  const stop = () => {
    stopped = true;
    stopTracks();
    if (ctx.state !== "closed") void ctx.close();
  };
  track.addEventListener("ended", () => {
    if (stopped) return;
    stop();
    onEnded();
  });
  try {
    await ctx.audioWorklet.addModule("/pcm-worklet.js");
    const node = new AudioWorkletNode(ctx, "pcm-worklet");
    node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
      if (!stopped) onChunk(btoa(String.fromCharCode(...new Uint8Array(e.data.pcm))), e.data.rms);
    };
    const mute = ctx.createGain();
    mute.gain.value = 0;
    ctx.createMediaStreamSource(new MediaStream([track])).connect(node).connect(mute).connect(ctx.destination);
    if (ctx.state === "suspended") await ctx.resume();
  } catch (err) {
    stop();
    throw err;
  }
  return { stop };
}
