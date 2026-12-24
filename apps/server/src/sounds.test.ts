import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import type { Claim } from "@fcl/shared";
import { createFeedbackTracker } from "../../web/src/components/useSoundFeedback.ts";
import { isSoundEnabled, limitCurve, playSoundSample, playVerdict, setSoundEnabled, unlockAudio } from "../../web/src/lib/sounds.ts";

interface ScheduledNote {
  hz: number;
  start: number;
  stop: number;
  peak: number;
  attack: number;
  target: unknown;
}

function setupAudio(t: TestContext, initialStorage: Record<string, string> = {}) {
  const storage = new Map<string, string>(Object.entries(initialStorage));
  const notes: ScheduledNote[] = [];
  let contexts = 0;
  let limiters = 0;
  let disconnected = 0;
  let resumeBehavior: "blocked" | "immediate" | number = "blocked";
  let lastContext: Context | undefined;

  class Context {
    state = "suspended";
    currentTime = 10;
    destination = { kind: "destination" };
    limiter: unknown;
    constructor() {
      contexts++;
      lastContext = this;
    }
    async resume() {
      const mode = resumeBehavior;
      if (mode === "blocked") throw new Error("autoplay blocked");
      if (typeof mode === "number") {
        await new Promise((resolve) => setTimeout(resolve, mode));
      }
      this.state = "running";
    }
    createWaveShaper() {
      limiters++;
      const node = {
        curve: null,
        connect: () => this.destination,
      };
      this.limiter = node;
      return node;
    }
    createGain() {
      const gainNode = {
        peak: 0,
        attackAt: 0,
        target: undefined as unknown,
        gain: {
          setValueAtTime() {},
          linearRampToValueAtTime(v: number, at: number) {
            gainNode.peak = v;
            gainNode.attackAt = at;
          },
          exponentialRampToValueAtTime() {},
        },
        connect(target: unknown) {
          gainNode.target = target;
          return target;
        },
        disconnect() { disconnected++; },
      };
      return gainNode;
    }
    createOscillator() {
      let envelope: ReturnType<Context["createGain"]> | undefined;
      let startedAt = 0;
      return {
        frequency: { value: 0 },
        connect(node: ReturnType<Context["createGain"]>) {
          envelope = node;
          return node;
        },
        disconnect() { disconnected++; },
        start(at: number) { startedAt = at; },
        stop(at: number) {
          notes.push({
            hz: this.frequency.value,
            start: startedAt,
            stop: at,
            peak: envelope?.peak ?? 0,
            attack: +(envelope ? envelope.attackAt - startedAt : 0).toFixed(4),
            target: envelope?.target,
          });
          this.onended();
        },
        onended() {},
      };
    }
  }

  for (const [key, value] of Object.entries({
    AudioContext: Context,
    localStorage: {
      getItem: (k: string) => storage.get(k) ?? null,
      setItem: (k: string, v: string) => storage.set(k, v),
    },
  })) {
    const original = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { configurable: true, value });
    t.after(() => {
      if (original) Object.defineProperty(globalThis, key, original);
      else Reflect.deleteProperty(globalThis, key);
    });
  }

  return {
    storage,
    notes,
    get contexts() { return contexts; },
    get limiters() { return limiters; },
    get disconnected() { return disconnected; },
    get context() { return lastContext; },
    setResume(next: "blocked" | "immediate" | number) { resumeBehavior = next; },
  };
}

/** Groups fundamental + octave harmonic pairs scheduled for each pulse. */
function pulsesOf(notes: ScheduledNote[]) {
  const result: { hz: number; harmonicHz: number; start: number; duration: number; totalGain: number; attack: number }[] = [];
  for (let i = 0; i < notes.length; i += 2) {
    const fund = notes[i]!;
    const harm = notes[i + 1]!;
    assert.equal(harm.hz, fund.hz * 2, "each fundamental has a soft second harmonic");
    assert.ok(harm.peak > 0 && harm.peak < fund.peak * 0.4);
    result.push({
      hz: fund.hz,
      harmonicHz: harm.hz,
      start: fund.start,
      duration: +(fund.stop - fund.start).toFixed(4),
      totalGain: +(fund.peak + harm.peak).toFixed(4),
      attack: fund.attack,
    });
  }
  return result;
}

test("sound is off by default, plays during an active session when enabled, and has distinct audible contours with anti-clipping", async (t) => {
  const env = setupAudio(t);

  assert.equal(isSoundEnabled(), false, "off by default");
  await unlockAudio();
  playVerdict("sin_datos");
  assert.equal(env.contexts, 0);

  setSoundEnabled(true);
  await unlockAudio();
  playVerdict("sin_datos");
  await Promise.resolve();
  assert.deepEqual(env.notes, [], "the browser has not let it sound yet");

  env.setResume("immediate");
  await unlockAudio();
  assert.equal(env.contexts, 1);
  assert.equal(env.limiters, 1);
  const curve = limitCurve();
  const limited = (x: number) => curve[Math.round((x + 1) * (curve.length - 1) / 2)]!;
  assert.ok(Math.abs(limited(.35) - .35) < .001, "one cue is not touched");
  assert.ok(limited(.7) < .7 && limited(1) < .85 && limited(-1) > -.85, "several at once never saturate");

  setSoundEnabled(false);
  assert.equal(env.storage.get("soundEnabled"), "false");
  playVerdict("respaldado");
  assert.deepEqual(env.notes, []);
  setSoundEnabled(true);

  const track = createFeedbackTracker();
  const done = { id: "a", status: "done", label: "contradicho" } as Claim;
  const next = { ...done, id: "b" };
  track([done, { ...next, status: "checking" }]);
  assert.deepEqual(env.notes, [], "claims already done on mount do not sound");

  // During the live session (microphone open), completed claims sound once each.
  track([done, next]);
  track([]);
  track([next]);
  const falseCue = pulsesOf(env.notes.splice(0));
  assert.equal(falseCue.length, 2);
  assert.ok(falseCue[0]!.hz > falseCue[1]!.hz, "contradicho falls");

  track([{ ...done, id: "d", label: "respaldado", surface: false }]);
  assert.equal(env.notes.length, 0, "what is true and goes straight to Antes in Radar makes no sound");

  track([{ ...done, id: "e", label: "respaldado", surface: true }]);
  const trueCue = pulsesOf(env.notes.splice(0));
  assert.equal(trueCue.length, 2);
  assert.ok(trueCue[0]!.hz < trueCue[1]!.hz, "respaldado rises");

  playVerdict("en_parte");
  const mixedCue = pulsesOf(env.notes.splice(0));
  assert.equal(mixedCue.length, 2);
  assert.equal(mixedCue[0]!.hz, mixedCue[1]!.hz, "en_parte stays level");

  playVerdict("sin_datos");
  const noDataCue = pulsesOf(env.notes.splice(0));
  assert.equal(noDataCue.length, 1, "sin_datos is a single shorter, softer note");

  for (const cue of [falseCue, trueCue, mixedCue]) {
    const end = Math.max(...cue.map((p) => p.start - 10 + p.duration));
    assert.ok(end >= 0.18 && end <= 0.4, `cue duration ${end}s within 180–400 ms`);
    for (const p of cue) {
      assert.ok(p.hz >= 520 && p.hz <= 1050, `fundamental ${p.hz} Hz within 520–1050 Hz`);
      assert.ok(p.totalGain >= 0.25 && p.totalGain <= 0.35, `peak gain ${p.totalGain} within .25–.35`);
      assert.equal(p.attack, 0.01);
    }
  }
  const single = noDataCue[0]!;
  assert.ok(single.hz >= 520 && single.hz <= 1050);
  assert.ok(single.duration >= 0.18 && single.duration <= 0.25);
  assert.ok(single.totalGain < 0.22, "sin_datos is softer than verdicts with data");
  assert.equal(env.disconnected, (2 + 2 + 2 + 1) * 4);
});

test("resumes an interrupted context within one second, drops late resumes, works from a saved preference, and plays the three-tone sample", async (t) => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"] });
  // Saved preference from a previous day: no call to setSoundEnabled needed.
  const env = setupAudio(t, { soundEnabled: "true" });
  assert.equal(isSoundEnabled(), true);

  env.setResume("immediate");
  await unlockAudio();
  assert.equal(env.context?.state, "running");
  assert.ok(env.notes.every((n) => n.target === env.context?.limiter));

  // iOS interrupts the context when opening the microphone; a quick resume (< 1 s) plays the verdict.
  env.context!.state = "interrupted";
  env.setResume(250);
  playVerdict("contradicho");
  assert.equal(env.notes.length, 0);
  t.mock.timers.tick(250);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(pulsesOf(env.notes.splice(0)).length, 2, "plays when context resumes under 1 s");

  // If resuming takes 1 s or longer, the stale notification is dropped.
  env.context!.state = "suspended";
  env.setResume(1200);
  playVerdict("respaldado");
  t.mock.timers.tick(1200);
  await Promise.resolve();
  await Promise.resolve();
  assert.equal(env.notes.length, 0, "does not play a late verdict");

  // «Oír cómo suena» plays verdadero, debatible, falso in sequence.
  env.setResume("immediate");
  await playSoundSample();
  const first = pulsesOf(env.notes.splice(0));
  assert.ok(first[0]!.hz < first[1]!.hz, "first: verdadero");

  t.mock.timers.tick(520);
  const second = pulsesOf(env.notes.splice(0));
  assert.equal(second[0]!.hz, second[1]!.hz, "second: debatible");

  t.mock.timers.tick(520);
  const third = pulsesOf(env.notes.splice(0));
  assert.ok(third[0]!.hz > third[1]!.hz, "third: falso");
});
