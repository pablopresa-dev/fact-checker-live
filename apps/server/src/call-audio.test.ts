import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { CallAudioError, callAudioSupported, startCallAudio } from "../../web/src/lib/call-audio.ts";

class Track extends EventTarget {
  enabled = true;
  stopped = false;
  constructor(readonly kind: "audio" | "video", private readonly displaySurface?: string) { super(); }
  getSettings() { return { displaySurface: this.displaySurface }; }
  stop() { this.stopped = true; }
}

class Stream {
  constructor(readonly tracks: Track[]) {}
  getTracks() { return this.tracks; }
  getAudioTracks() { return this.tracks.filter((t) => t.kind === "audio"); }
  getVideoTracks() { return this.tracks.filter((t) => t.kind === "video"); }
}

const originals = new Map<string, PropertyDescriptor | undefined>();

/** The browser pieces the capture uses. Real audio is not tested here. */
function browser(
  t: TestContext,
  share: () => Stream,
  addModule: () => Promise<void> = async () => {},
  supportedConstraints?: Record<string, boolean>,
) {
  const seen = { options: undefined as any, read: [] as Stream[], node: undefined as any, closed: 0 };
  class Node {
    port: { onmessage: ((e: unknown) => void) | null } = { onmessage: null };
    gain = { value: 1 };
    constructor(_: unknown, __: string, readonly options?: unknown) { seen.node = this; }
    connect(next: unknown) { return next; }
  }
  const globals: Record<string, unknown> = {
    navigator: {
      mediaDevices: {
        getDisplayMedia: async (o: unknown) => { seen.options = o; return share(); },
        ...(supportedConstraints && { getSupportedConstraints: () => supportedConstraints }),
      },
    },
    CaptureController: class {},
    MediaStream: Stream,
    AudioWorkletNode: Node,
    AudioContext: class {
      state = "running";
      destination = {};
      audioWorklet = { addModule };
      createMediaStreamSource(s: Stream) { seen.read.push(s); return { connect() {} }; }
      createGain() { return { gain: { value: 1 }, connect() {} }; }
      async close() { seen.closed++; }
    },
  };
  for (const [name, value] of Object.entries(globals)) {
    if (!originals.has(name)) originals.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    const old = originals.get(name);
    Object.defineProperty(globalThis, name, { value, configurable: true, writable: true });
    t.after(() => {
      if (old) Object.defineProperty(globalThis, name, old);
      else delete (globalThis as any)[name];
    });
  }
  return seen;
}

const rejects = (p: Promise<unknown>, code: string) =>
  assert.rejects(p, (e) => e instanceof CallAudioError && e.code === code && e.message.length > 20);

test("the call is captured without muting it, and only its audio is read", async (t) => {
  const audio = new Track("audio"), video = new Track("video", "browser");
  const seen = browser(t, () => new Stream([video, audio]));
  const chunks: [string, number][] = [];
  let ended = 0;
  const capture = await startCallAudio((b, rms) => chunks.push([b, rms]), () => ended++);
  assert.equal(seen.options.audio.suppressLocalAudioPlayback, false);
  assert.equal("restrictOwnAudio" in seen.options.audio, false);
  assert.equal(seen.options.systemAudio, "include");
  assert.ok(seen.options.video);
  assert.deepEqual(seen.read.map((s) => s.tracks), [[audio]]);
  assert.equal(video.stopped, true);
  assert.equal(audio.stopped, false);
  seen.node.port.onmessage({ data: { pcm: new Uint8Array([1, 2]).buffer, rms: 0.5 } });
  assert.deepEqual(chunks, [["AQI=", 0.5]]);
  capture.stop();
  capture.stop();
  assert.equal(audio.stopped, true);
  assert.equal(seen.closed, 1);
  assert.equal(ended, 0, "stopping it ourselves is not the person ending it");

  const withOwnAudioRestricted = browser(
    t,
    () => new Stream([new Track("video", "browser"), new Track("audio")]),
    async () => {},
    { restrictOwnAudio: true },
  );
  const second = await startCallAudio(() => {}, () => {});
  assert.equal(withOwnAudioRestricted.options.audio.restrictOwnAudio, true);
  second.stop();
});

test("a window or screen keeps its video alive but blank, and either track ending ends the capture once", async (t) => {
  for (const which of ["audio", "video"] as const) {
    const audio = new Track("audio"), video = new Track("video", "monitor");
    browser(t, () => new Stream([video, audio]));
    let ended = 0;
    await startCallAudio(() => {}, () => ended++);
    assert.equal(video.stopped, false);
    assert.equal(video.enabled, false);
    (which === "audio" ? audio : video).dispatchEvent(new Event("ended"));
    audio.dispatchEvent(new Event("ended"));
    assert.equal(ended, 1);
    assert.ok(audio.stopped && video.stopped);
  }
});

test("sharing without sound releases the capture and says so", async (t) => {
  const video = new Track("video", "monitor");
  browser(t, () => new Stream([video]));
  await rejects(startCallAudio(() => {}, () => {}), "no_audio");
  assert.equal(video.stopped, true);
});

test("cancelling, a missing click and a capture failure are told apart", async (t) => {
  for (const [name, code] of [["NotAllowedError", "cancelled"], ["InvalidStateError", "cancelled"], ["NotReadableError", "unsupported"]] as const) {
    browser(t, () => { throw new DOMException("x", name); });
    await rejects(startCallAudio(() => {}, () => {}), code);
  }
});

test("an audio setup that fails, or a share that ends during it, leaves nothing captured", async (t) => {
  const audio = new Track("audio");
  let ended = 0;
  browser(t, () => new Stream([audio]), async () => { throw new Error("404"); });
  await rejects(startCallAudio(() => {}, () => ended++), "unsupported");
  assert.equal(audio.stopped, true);

  const brief = new Track("audio");
  const seen = browser(t, () => new Stream([brief]), async () => { brief.dispatchEvent(new Event("ended")); });
  await rejects(startCallAudio(() => {}, () => ended++), "cancelled");
  assert.equal(seen.closed, 1);
  assert.equal(ended, 0);
});

test("browsers that never return call audio are reported before asking", async (t) => {
  assert.equal(callAudioSupported(), false);
  const seen = browser(t, () => new Stream([]));
  assert.equal(callAudioSupported(), true);
  delete (globalThis as any).CaptureController;
  assert.equal(callAudioSupported(), false);
  await rejects(startCallAudio(() => {}, () => {}), "unsupported");
  assert.equal(seen.options, undefined);
});
