import assert from "node:assert/strict";
import test from "node:test";
import type { Claim } from "@fcl/shared";
import { createFeedbackTracker } from "../../web/src/components/useSoundFeedback.ts";
import { isSoundEnabled, playVerdict, setMicOpen, setSoundEnabled, unlockAudio } from "../../web/src/lib/sounds.ts";

test("sound is off until asked for, never plays over an open microphone, and gives one notification per completed claim", async (t) => {
  const storage = new Map<string, string>();
  const frequencies: number[] = [];
  let contexts = 0;
  let disconnected = 0;
  let blocked = true;
  class Context {
    state = "suspended";
    currentTime = 10;
    constructor() { contexts++; }
    async resume() {
      if (blocked) throw new Error("autoplay blocked");
      this.state = "running";
    }
    createGain() {
      return {
        gain: { setValueAtTime() {}, linearRampToValueAtTime() {}, exponentialRampToValueAtTime() {} },
        connect() {}, disconnect() { disconnected++; },
      };
    }
    createOscillator() {
      return {
        frequency: { value: 0 },
        connect: (node: unknown) => node,
        disconnect() { disconnected++; },
        start() { frequencies.push(this.frequency.value); },
        stop() { this.onended(); },
        onended() {},
      };
    }
  }
  for (const [key, value] of Object.entries({
    AudioContext: Context,
    localStorage: { getItem: storage.get.bind(storage), setItem: storage.set.bind(storage) },
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }

  assert.equal(isSoundEnabled(), false, "off by default");
  await unlockAudio();
  playVerdict("sin_datos");
  assert.equal(contexts, 0);
  setSoundEnabled(true);
  await unlockAudio();
  playVerdict("sin_datos");
  assert.deepEqual(frequencies, [], "the browser has not let it sound yet");
  blocked = false;
  await unlockAudio();
  assert.equal(contexts, 1);
  setSoundEnabled(false);
  assert.equal(storage.get("soundEnabled"), "false");
  playVerdict("respaldado");
  assert.deepEqual(frequencies, []);
  setSoundEnabled(true);

  const track = createFeedbackTracker();
  const done = { id: "a", status: "done", label: "contradicho" } as Claim;
  const next = { ...done, id: "b" };
  track([done, { ...next, status: "checking" }]);
  assert.deepEqual(frequencies, []);
  track([done, next]);
  track([]);
  track([next]);
  setMicOpen(true);
  track([{ ...done, id: "c" }]);
  setMicOpen(false);
  track([{ ...done, id: "c" }]);
  assert.equal(frequencies.length, 2);
  assert.ok(frequencies[0]! > frequencies[1]!);
  track([{ ...done, id: "d", label: "respaldado", surface: false }]);
  assert.equal(frequencies.length, 2, "what is true and nobody asked for makes no sound");
  track([{ ...done, id: "e", label: "respaldado", surface: true }]);
  assert.equal(frequencies.splice(2).length, 3, "it does when it is on the big card");
  playVerdict("en_parte");
  playVerdict("respaldado");
  playVerdict("sin_datos");
  assert.equal(frequencies.length, 8);
  assert.equal(disconnected, 22);
});
