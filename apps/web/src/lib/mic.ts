/** Microphone → 16 kHz PCM16 chunks of 100 ms, base64-encoded for the Live API. */
export interface Mic {
  stop(): void;
}

export async function startMic(onChunk: (base64: string, rms: number) => void): Promise<Mic> {
  const stream = await navigator.mediaDevices.getUserMedia({
    audio: {
      channelCount: 1,
      // A table is a far-field, multi-speaker setting: browser noise suppression tends to eat distant voices,
      // so the transcriber gets the raw-ish signal and handles the noise itself.
      echoCancellation: true,
      noiseSuppression: false,
      autoGainControl: true,
    },
  });
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule("/pcm-worklet.js");
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "pcm-worklet");
  node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
    onChunk(toBase64(e.data.pcm), e.data.rms);
  };
  source.connect(node);
  // Some browsers only pull audio through nodes connected to the destination; a muted gain keeps it silent.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);
  if (ctx.state === "suspended") await ctx.resume();

  return {
    stop() {
      node.port.onmessage = null;
      stream.getTracks().forEach((t) => t.stop());
      void ctx.close();
    },
  };
}

function toBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  }
  return btoa(bin);
}
