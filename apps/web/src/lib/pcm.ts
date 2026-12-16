/** Reads a live audio stream as 16 kHz PCM16 chunks of 100 ms, base64-encoded for the Live API. */
export async function streamPcm(
  stream: MediaStream,
  onChunk: (base64: string, rms: number) => void,
  nodeOptions?: AudioWorkletNodeOptions,
): Promise<{ stop(): void }> {
  const ctx = new AudioContext();
  await ctx.audioWorklet.addModule("/pcm-worklet.js");
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "pcm-worklet", nodeOptions);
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
