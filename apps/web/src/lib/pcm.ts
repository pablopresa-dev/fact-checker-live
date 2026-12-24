/** Call synchronously from the gesture, before permissions or a network round trip on iOS. */
export function prepareAudio() {
  const ctx = new AudioContext();
  if (ctx.state !== "running") void ctx.resume().catch(() => {});
  return ctx;
}

export interface AudioInput {
  stop(): void;
  recover(): void;
}

export function watchAudio(ctx: AudioContext, track: MediaStreamTrack, report: (running: boolean) => void) {
  let lastFrame = 0;
  let reported: boolean | undefined;
  const check = () => {
    const running = ctx.state === "running" && track.readyState !== "ended" && !track.muted
      && lastFrame > 0 && Date.now() - lastFrame < 3000;
    if (reported !== running) report(reported = running);
  };
  const events = ["ended", "mute", "unmute"];
  for (const name of events) track.addEventListener(name, check);
  ctx.addEventListener?.("statechange", check);
  const timer = setInterval(check, 1000);
  check();
  return {
    frame() { lastFrame = Date.now(); check(); },
    recover() {
      check();
      if (ctx.state !== "running" && ctx.state !== "closed") void ctx.resume().catch(check);
    },
    stop() {
      clearInterval(timer);
      for (const name of events) track.removeEventListener(name, check);
      ctx.removeEventListener?.("statechange", check);
    },
  };
}

/** Reads a live audio stream as 16 kHz PCM16 chunks of 100 ms, base64-encoded for the Live API. */
export async function streamPcm(
  stream: MediaStream,
  onChunk: (base64: string, rms: number) => void,
  nodeOptions?: AudioWorkletNodeOptions,
  ctx = prepareAudio(),
  report?: (running: boolean) => void,
): Promise<AudioInput> {
  await ctx.audioWorklet.addModule("/pcm-worklet.js");
  const source = ctx.createMediaStreamSource(stream);
  const node = new AudioWorkletNode(ctx, "pcm-worklet", nodeOptions);
  source.connect(node);
  // Some browsers only pull audio through nodes connected to the destination; a muted gain keeps it silent.
  const mute = ctx.createGain();
  mute.gain.value = 0;
  node.connect(mute).connect(ctx.destination);
  const watch = report && watchAudio(ctx, stream.getAudioTracks()[0]!, report);
  node.port.onmessage = (e: MessageEvent<{ pcm: ArrayBuffer; rms: number }>) => {
    watch?.frame();
    onChunk(toBase64(e.data.pcm), e.data.rms);
  };
  watch?.recover();

  return {
    recover: () => watch?.recover(),
    stop() {
      watch?.stop();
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
