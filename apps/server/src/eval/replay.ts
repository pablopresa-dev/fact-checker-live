/**
 * Offline replay: feeds the transcript events of a recorded live pass through a Session at the recorded pace, without
 * audio or transcription, and records what the session sends in the same format as the audio harness
 * (eval/careo-replays/herramientas/replay-audio.mts). It reuses the configured detector and verifier.
 *
 *   npm run eval:replay -- <captura.jsonl> <salida.jsonl> [--mode auto|manual] [--stub-verify] [--fast on|off] [--tail 16]
 *     [--date YYYY-MM-DD]
 *
 * --fast turns the fast lane on or off for this pass, whatever VERIFY_FAST says. Each check then makes two searches.
 *
 * The output has one "times" row per check and a summary in the "finished" row, which is also printed: milliseconds
 * for each stage and the lane that gave the first verdict. A capture has no audio clock, so the time from the end of
 * the sentence to its text is only known in a live session.
 *
 * --date is the day the recording was broadcast: the detector and the verifier then read «hoy» or «este año» as on
 * that day, not as on the day of the replay. Without it they use the current date, as a live session does.
 *
 * --stub-verify swaps the verifier for a 6.5 s wait that returns "sin_datos": it measures detection and the queue
 * without spending search quota. Detector calls still consume quota.
 */
import { createWriteStream, readFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import type { Mode, ServerMsg } from "@fcl/shared";
import { detectClaims } from "../detector.ts";
import { config } from "../config.ts";
import { Session, type ClaimTimes } from "../session.ts";
import { parseDateOption } from "./options.ts";
import { summarizeTimes, timesReport } from "./timings.ts";
import { verify, type VerifyOutcome } from "../verify/index.ts";

interface Row {
  elapsed: number;
  media: number;
  type: string;
  kind?: "final" | "interim";
  text?: string;
  seq?: number;
}

const argv = process.argv.slice(2);
const option = (name: string): string | undefined => {
  const i = argv.indexOf(name);
  return i >= 0 ? argv[i + 1] : undefined;
};
const positional = argv.filter((a, i) => !a.startsWith("--") && !["--mode", "--tail", "--date", "--fast"].includes(argv[i - 1] ?? ""));
const [input, output] = positional;
if (!input || !output) {
  console.error("uso: replay.ts <captura.jsonl> <salida.jsonl> [--mode auto|manual] [--stub-verify] [--fast on|off] [--tail 16] [--date YYYY-MM-DD]");
  process.exit(2);
}
const mode = (option("--mode") ?? "auto") as Mode;
const tailMs = Number(option("--tail") ?? 16) * 1000;
const stub = argv.includes("--stub-verify");
const today = parseDateOption(argv);
const fast = option("--fast");
if (argv.includes("--fast") && fast !== "on" && fast !== "off") {
  console.error("--fast necesita on u off");
  process.exit(2);
}
if (fast) config.verifyFast = fast === "on";
const times: ClaimTimes[] = [];

const rows = readFileSync(input, "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as Row)
  .filter((r) => r.type === "transcript" && typeof r.text === "string");
if (!rows.length) throw new Error(`${input} no tiene eventos de transcripción`);

const out = createWriteStream(output);
const mediaStart = rows[0]!.media - rows[0]!.elapsed;
let begun = Date.now();
const write = (data: object) => {
  const elapsed = (Date.now() - begun) / 1000;
  out.write(JSON.stringify({ elapsed, media: mediaStart + elapsed, ...data }) + "\n");
};

let detectorCalls = 0;
let detectorMs = 0;
let verifierCalls = 0;
const session = new Session(
  (msg: ServerMsg) => {
    // Google's search suggestions are for showing next to the card, not for keeping in a file.
    if (msg.type === "claim") write({ ...msg, claim: { ...msg.claim, searchSuggestions: undefined } });
    else if (msg.type === "notice") write(msg);
  },
  {
    detect: async (...args) => {
      detectorCalls++;
      const t0 = Date.now();
      try {
        return await detectClaims(...args);
      } finally {
        detectorMs += Date.now() - t0;
      }
    },
    verify: async (...args): Promise<VerifyOutcome> => {
      verifierCalls++;
      if (!stub) return verify(...args);
      await sleep(6500);
      return { label: "sin_datos", summary: "(replay sin verificador)", sources: [], verifier: "google" };
    },
  },
  {
    today,
    onTimes: (t) => {
      times.push(t);
      write({ type: "times", ...t });
    },
  },
);

session.handle({ type: "hello", mode });
begun = Date.now();
for (const row of rows) {
  await sleep(Math.max(0, begun + row.elapsed * 1000 - Date.now()));
  const msg = { type: "transcript" as const, kind: row.kind ?? "final", text: row.text!, seq: row.seq ?? 0 };
  write(msg);
  session.handle(msg);
}
await sleep(tailMs);
const summary = summarizeTimes(times);
write({
  type: "finished", audioSeconds: rows.at(-1)!.elapsed, detectorCalls, detectorMs, verifierCalls, stubVerify: stub,
  fast: config.verifyFast && !stub, today, times: summary,
});
console.log(timesReport(summary));
session.close();
await new Promise<void>((ok) => out.end(ok));
