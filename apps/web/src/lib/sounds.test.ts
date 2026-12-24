import assert from "node:assert/strict";
import test from "node:test";
import type { Claim } from "@fcl/shared";
import { createFeedbackTracker } from "../components/useSoundFeedback.ts";
import { isSoundEnabled, playAction, playVerdict, setSoundEnabled, unlockAudio } from "./sounds.ts";

test("audio lifecycle, cues and one notification per completed claim", async (t) => {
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

  assert.equal(isSoundEnabled(), true);
  playVerdict("sin_datos");
  assert.equal(contexts, 0);
  await playAction("start");
  assert.deepEqual(frequencies, []);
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
  track([done, { ...next, status: "checking" }], true);
  assert.deepEqual(frequencies, []);
  track([done, next], true);
  track([], true);
  track([next], true);
  track([{ ...done, id: "c" }], false);
  track([{ ...done, id: "c" }], true);
  assert.equal(frequencies.length, 2);
  assert.ok(frequencies[0]! > frequencies[1]!);
  playVerdict("en_parte");
  playVerdict("respaldado");
  playVerdict("sin_datos");
  for (const action of ["start", "pause", "ask"] as const) await playAction(action);
  assert.equal(frequencies.length, 11);
  assert.equal(disconnected, 22);
});
