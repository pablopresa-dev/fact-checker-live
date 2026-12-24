import type { Label } from "@fcl/shared";

type Action = "start" | "pause" | "ask";
type Pulse = [hz: number, delay: number, duration: number, gain: number];

// Short, rounded notification transients. Times are in seconds.
const cues: Record<Label | Action, Pulse[]> = {
  contradicho: [[390, 0, .16, .085], [285, .115, .19, .075]],
  en_parte: [[330, 0, .19, .057], [440, .09, .2, .05]],
  respaldado: [[392, 0, .19, .053], [494, .045, .18, .045], [587, .09, .2, .04]],
  sin_datos: [[310, 0, .13, .032]],
  start: [[410, 0, .074, .032]],
  pause: [[265, 0, .08, .03]],
  ask: [[510, 0, .064, .028]],
};

let context: AudioContext | undefined;
let enabled: boolean | undefined;

export function isSoundEnabled() {
  if (enabled === undefined) {
    try {
      enabled = localStorage.getItem("soundEnabled") !== "false";
    } catch {
      enabled = true;
    }
  }
  return enabled;
}

export function setSoundEnabled(value: boolean) {
  enabled = value;
  try {
    localStorage.setItem("soundEnabled", String(value));
  } catch {
    // Keep the in-memory preference when storage is unavailable.
  }
}

export async function unlockAudio() {
  if (!isSoundEnabled()) return;
  try {
    if (!context || context.state === "closed") context = new AudioContext();
    if (context.state !== "running") await context.resume();
  } catch {
    // A later gesture can retry.
  }
}

function pulse(ctx: AudioContext, now: number, [hz, delay, duration, volume]: Pulse) {
  const oscillator = ctx.createOscillator();
  const envelope = ctx.createGain();
  const start = now + delay;
  oscillator.frequency.value = hz;
  envelope.gain.setValueAtTime(0, start);
  envelope.gain.linearRampToValueAtTime(volume, start + .008);
  envelope.gain.exponentialRampToValueAtTime(.0001, start + duration);
  oscillator.onended = () => {
    oscillator.disconnect();
    envelope.disconnect();
  };
  oscillator.connect(envelope).connect(ctx.destination);
  oscillator.start(start);
  oscillator.stop(start + duration);
}

function play(key: Label | Action) {
  if (!isSoundEnabled() || context?.state !== "running") return;
  const now = context.currentTime;
  for (const spec of cues[key]) pulse(context, now, spec);
}

export function playVerdict(label: Label) {
  play(label);
}

export async function playAction(action: Action) {
  if (context?.state !== "running") await unlockAudio();
  play(action);
}
