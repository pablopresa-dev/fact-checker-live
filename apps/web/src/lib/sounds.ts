import type { Label } from "@fcl/shared";

type Pulse = [hz: number, delay: number, duration: number, gain: number];

const ATTACK = 0.01;
const HARMONIC = 0.22;
const RESUME_LIMIT_MS = 1000;
const SAMPLE_GAP_MS = 520;

// Short, sober notification tones with fundamentals in 520–1050 Hz and a soft octave harmonic. Times are in seconds.
const cues: Record<Label, Pulse[]> = {
  contradicho: [[831, 0, .16, .27], [554, .115, .225, .28]],
  en_parte: [[698, 0, .15, .27], [698, .125, .19, .27]],
  respaldado: [[587, 0, .17, .27], [880, .11, .23, .28]],
  sin_datos: [[622, 0, .19, .16]],
};

/**
 * Leaves one cue as it is and rounds off what two or three at once add up to, always under .85. A compressor would
 * not do: Chrome's squashes the first note after it is created, which is the one of whoever has just turned it on.
 */
export function limitCurve(points = 2049) {
  const curve = new Float32Array(points);
  for (let i = 0; i < points; i++) {
    const x = (2 * i) / (points - 1) - 1;
    const over = Math.abs(x) - .5;
    curve[i] = over <= 0 ? x : Math.sign(x) * (.5 + .35 * Math.tanh(over / .35));
  }
  return curve;
}

let context: AudioContext | undefined;
let output: AudioNode | undefined;
let memoryEnabled = false;
let sampleRun = 0;
let sampleTimers: ReturnType<typeof setTimeout>[] = [];

function stopSample() {
  sampleRun++;
  for (const timer of sampleTimers) clearTimeout(timer);
  sampleTimers = [];
}

/** Off until somebody turns it on. */
export function isSoundEnabled() {
  try {
    const stored = localStorage.getItem("soundEnabled");
    if (stored === "true" || stored === "false") return stored === "true";
  } catch {
    // Fall back to the in-memory preference when storage is unavailable.
  }
  return memoryEnabled;
}

export function setSoundEnabled(value: boolean) {
  memoryEnabled = value;
  if (!value) stopSample();
  try {
    localStorage.setItem("soundEnabled", String(value));
  } catch {
    // Keep the in-memory preference when storage is unavailable.
  }
}

function getOutput(): { ctx: AudioContext; out: AudioNode } | undefined {
  try {
    if (!context || context.state === "closed" || !(context instanceof AudioContext)) {
      context = new AudioContext();
      const limiter = context.createWaveShaper();
      limiter.curve = limitCurve();
      limiter.connect(context.destination);
      output = limiter;
    }
    return { ctx: context, out: output ?? context.destination };
  } catch {
    return undefined;
  }
}

export async function unlockAudio() {
  if (!isSoundEnabled()) return;
  try {
    const audio = getOutput();
    if (audio && audio.ctx.state !== "running") await audio.ctx.resume();
  } catch {
    // A later gesture can retry.
  }
}

function partial(ctx: AudioContext, out: AudioNode, hz: number, start: number, duration: number, volume: number) {
  const oscillator = ctx.createOscillator();
  const envelope = ctx.createGain();
  oscillator.frequency.value = hz;
  envelope.gain.setValueAtTime(0, start);
  envelope.gain.linearRampToValueAtTime(volume, start + ATTACK);
  envelope.gain.exponentialRampToValueAtTime(.001, start + duration);
  oscillator.onended = () => {
    oscillator.disconnect();
    envelope.disconnect();
  };
  oscillator.connect(envelope).connect(out);
  oscillator.start(start);
  oscillator.stop(start + duration);
}

function pulse(ctx: AudioContext, out: AudioNode, now: number, [hz, delay, duration, volume]: Pulse) {
  const start = now + delay;
  partial(ctx, out, hz, start, duration, volume);
  partial(ctx, out, hz * 2, start, duration * .75, +(volume * HARMONIC).toFixed(4));
}

function scheduleCue(ctx: AudioContext, out: AudioNode, label: Label) {
  const now = ctx.currentTime;
  for (const spec of cues[label]) pulse(ctx, out, now, spec);
}

export function playVerdict(label: Label) {
  if (!isSoundEnabled()) return;
  const audio = getOutput();
  if (!audio) return;
  const { ctx, out } = audio;
  if (ctx.state === "running") {
    scheduleCue(ctx, out, label);
    return;
  }
  // iOS can interrupt the audio context when opening the microphone. Play only if it resumes right away.
  const deadline = Date.now() + RESUME_LIMIT_MS;
  let late = false;
  const timer = setTimeout(() => { late = true; }, RESUME_LIMIT_MS);
  (timer as { unref?: () => void }).unref?.();
  void ctx.resume().then(
    () => {
      clearTimeout(timer);
      if (!late && Date.now() < deadline && isSoundEnabled() && ctx === context && ctx.state === "running") {
        scheduleCue(ctx, out, label);
      }
    },
    () => clearTimeout(timer),
  );
}

/** Plays the three main verdict tones in sequence so the person can learn them. */
export async function playSoundSample() {
  stopSample();
  if (!isSoundEnabled()) return;
  const run = sampleRun;
  await unlockAudio();
  if (!isSoundEnabled() || run !== sampleRun) return;
  const order: readonly Label[] = ["respaldado", "en_parte", "contradicho"];
  playVerdict(order[0]!);
  sampleTimers = order.slice(1).map((label, i) =>
    setTimeout(() => {
      if (run === sampleRun) playVerdict(label);
    }, (i + 1) * SAMPLE_GAP_MS),
  );
}
