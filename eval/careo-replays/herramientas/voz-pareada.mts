/** Run two Gemini streams on the exact same PCM frames, at normal speed. No searches. */
import { execFileSync } from "node:child_process";
import { appendFileSync, mkdirSync, existsSync } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { GoogleGenAI } from "@google/genai";
import { createLiveToken } from "../../../apps/server/src/token.ts";
import { config } from "../../../apps/server/src/config.ts";
import { SpeechPauses } from "../../../apps/web/src/lib/pauses.ts";
import type { Session } from "@google/genai";

const [ffmpeg, media, dir, name, start, length] = process.argv.slice(2);
if (
  !ffmpeg ||
  !media ||
  !dir ||
  !["feijoo", "sanchez"].includes(name) ||
  !Number.isFinite(+start) ||
  !(+length > 0 && +length <= 530)
)
  throw Error("Uso: voz-pareada.mts ffmpeg carpetaMp3 salida nombre inicio segundos");
const pcm = execFileSync(
  ffmpeg,
  [
    "-nostdin",
    "-loglevel",
    "error",
    "-ss",
    start,
    "-i",
    resolve(media, name + ".mp3"),
    "-t",
    length,
    "-ar",
    "16000",
    "-ac",
    "1",
    "-f",
    "s16le",
    "pipe:1",
  ],
  { windowsHide: true, maxBuffer: 20_000_000 },
);
if (pcm.length !== Number(length) * 32000) throw Error("Muestra incompleta");
mkdirSync(dir, { recursive: true });
const file = resolve(dir, name + "-" + start + "-" + length + ".jsonl");
if (existsSync(file)) throw Error("La salida ya existe.");
let began = performance.now(),
  bytes = 0,
  finished = false,
  broken = false;
const record = (arm: string, type: string, text = "") =>
  appendFileSync(
    file,
    JSON.stringify({ arm, type, text, elapsed: (performance.now() - began) / 1000, media: bytes / 32000 }) + "\n",
  );
const pauses = new SpeechPauses();
const clients: Session[] = [];
const drained = new Set<string>();
try {
  for (const arm of ["auto", "hybrid"]) {
    const auth = await createLiveToken();
    const ai = new GoogleGenAI({ apiKey: auth.token, httpOptions: { apiVersion: "v1beta" } });
    const client = await ai.live.connect({
      model: auth.model,
      config: auth.config,
      callbacks: {
        onmessage(m) {
          if (finished) return;
          const c = m.serverContent;
          if (bytes === pcm.length && c?.inputTranscription?.text) drained.add(arm);
          if (c?.interimInputTranscription?.text) record(arm, "interim", c.interimInputTranscription.text);
          if (c?.inputTranscription?.text) {
            record(arm, "final", c.inputTranscription.text);
            if (arm === "hybrid") pauses.reset();
          }
        },
        onerror(e) {
          broken = true;
          record(
            arm,
            "error",
            String(e.message).match(/response: \d+|timed out|ECONNRESET|EAI_AGAIN|ENOTFOUND|certificate/i)?.[0] ??
              "stream",
          );
        },
        onclose(e) {
          if (!finished) {
            broken = true;
            record(arm, "close", String(e.code));
          }
        },
      },
    });
    clients.push(client);
  }
  began = performance.now();
  record("both", "start", config.transcribeModel);
  for (let k = 0; k < pcm.length; k += 3200) {
    await sleep(Math.max(0, began + k / 32 - performance.now()));
    if (broken) throw Error("Transmisión interrumpida");
    const block = pcm.subarray(k, k + 3200);
    const data = block.toString("base64");
    let sum = 0;
    for (let n = 0; n < block.length; n += 2) sum += (block.readInt16LE(n) / 32768) ** 2;
    bytes += block.length;
    for (const c of clients) c.sendRealtimeInput({ audio: { data, mimeType: "audio/pcm;rate=16000" } });
    if (pauses.push(Math.sqrt(sum / 1600))) {
      clients[1]!.sendRealtimeInput({ audioStreamEnd: true });
      record("hybrid", "pause");
    }
  }
  for (const c of clients) c.sendRealtimeInput({ audioStreamEnd: true });
  // A long server-side turn can keep streaming text after the microphone stops.
  // Keep the same five-second baseline and record late finals separately.
  for (let i = 0; i < 600; i++) {
    await sleep(100);
    if (broken || (i >= 49 && drained.size === clients.length)) break;
  }
  if (broken) throw Error("El servidor cerró una sesión antes de tiempo");
  finished = true;
  for (const arm of ["auto", "hybrid"]) if (!drained.has(arm)) record(arm, "no-final");
  record("both", "finished");
  console.log(name, bytes / 32000, "segundos por variante");
} catch (e) {
  const code = (e as { cause?: { code?: string } }).cause?.code ?? "";
  console.error(
    "No se completó la muestra",
    name,
    (e as Error).name,
    /^[A-Z_]+$/.test(code)
      ? code
      : (String(e).match(/response: \d+|timed out|ECONNRESET|EAI_AGAIN|ENOTFOUND|certificate|\b[45]\d\d\b/i)?.[0] ??
          "stream"),
  );
  process.exitCode = 1;
} finally {
  finished = true;
  for (const c of clients) c.close();
}
