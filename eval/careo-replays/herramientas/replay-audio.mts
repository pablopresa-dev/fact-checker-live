/**
 * Plays a stretch of a podcast MP3 at 1x through the same path as the web in "Todo" mode: Gemini Transcribe Live
 * (the browser's transcriber, with a token from our server) and the server's WebSocket. Writes every transcript,
 * claim and notice with `elapsed` (seconds since the audio started) and `media` (second of the MP3).
 *
 * Needs `npm run dev` running (server on 8787, web proxy on 5173) and ffmpeg. Run from the repository root:
 *   npx tsx eval/careo-replays/herramientas/replay-audio.mts sanchez 2581 570 <ffmpeg> <carpeta salida> <carpeta mp3>
 *   npx tsx eval/careo-replays/herramientas/replay-audio.mts feijoo 1919 636 <ffmpeg> <carpeta salida> <carpeta mp3>
 * The MP3s are the official ones linked in eval/CAREO.md, saved as sanchez.mp3 and feijoo.mp3.
 */
import { spawn, type ChildProcess } from "node:child_process";
import { createWriteStream } from "node:fs";
import { resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const [name, start, length, ffmpeg, outDir, mediaDir] = process.argv.slice(2);
if (!name || !start || !length || !ffmpeg || !outDir || !mediaDir) {
  console.error("uso: replay-audio.mts <nombre> <inicio s> <duración s> <ffmpeg> <carpeta salida> <carpeta mp3>");
  process.exit(2);
}
const log = createWriteStream(resolve(outDir, `${name}-${start}-${length}.jsonl`));
let begun = Date.now();
let bytes = 0; // 16 kHz, 16-bit mono: 32,000 bytes per second
const write = (data: object) =>
  log.write(JSON.stringify({ elapsed: (Date.now() - begun) / 1000, media: Number(start) + bytes / 32000, ...data }) + "\n");

const local = "http://127.0.0.1:5173";
const normalFetch = globalThis.fetch;
globalThis.fetch = ((url: string | URL | Request, opts?: RequestInit) =>
  normalFetch(url === "/api/token" ? local + url : url, opts)) as typeof fetch;

const socket = new WebSocket(local.replace("http:", "ws:") + "/ws");
let transcriber: { start(): Promise<void>; stop(): void; sendAudio(b64: string): void } | undefined;
let ff: ChildProcess | undefined;
let error: unknown;
try {
  const ready = new Promise((ok, fail) => {
    socket.addEventListener("error", () => fail(Error("Local socket connection failed")), { once: true });
    socket.addEventListener("open", () => socket.send(JSON.stringify({ type: "hello", mode: "auto" })), { once: true });
    socket.addEventListener("message", (event) => {
      const message = JSON.parse(String(event.data));
      if (message.type === "ready") ok(message);
      if (message.type === "claim" || message.type === "notice") write(message);
    });
  });
  await Promise.race([ready, sleep(10_000, undefined, { ref: false }).then(() => { throw Error("Local socket timed out"); })]);
  const mod = await import(pathToFileURL(resolve("apps/web/src/lib/transcriber.ts")).href);
  let seq = 0;
  const transcript = (kind: "final" | "interim", text: string) => {
    const msg = { type: "transcript", kind, text, seq: ++seq };
    write(msg);
    if (socket.readyState === WebSocket.OPEN) socket.send(JSON.stringify(msg));
  };
  transcriber = new mod.Transcriber({
    onFinal: (text: string) => transcript("final", text),
    onInterim: (text: string) => transcript("interim", text),
    onStatus: (status: string) => write({ type: "transcription-status", status }),
    onError: (message: string) => write({ type: "transcription-error", message }),
  });
  await transcriber!.start();
  begun = Date.now();
  const args = ["-nostdin", "-hide_banner", "-loglevel", "error", "-ss", start, "-i", resolve(mediaDir, `${name}.mp3`),
    "-t", length, "-ar", "16000", "-ac", "1", "-f", "s16le", "pipe:1"];
  ff = spawn(ffmpeg, args, { stdio: ["ignore", "pipe", "inherit"], windowsHide: true });
  const exit = new Promise<void>((ok, fail) => {
    ff!.once("error", fail);
    ff!.once("exit", (code) => (code === 0 ? ok() : fail(Error(`Decoder exited ${code}`))));
  });
  let pending = Buffer.alloc(0);
  for await (const chunk of ff.stdout!) {
    pending = Buffer.concat([pending, chunk as Buffer]);
    while (pending.length >= 3200) {
      // 100 ms of audio at a time, at the pace it was spoken.
      await sleep(Math.max(0, begun + bytes / 32 - Date.now()));
      transcriber!.sendAudio(pending.subarray(0, 3200).toString("base64"));
      bytes += 3200;
      pending = pending.subarray(3200);
    }
  }
  if (pending.length) transcriber!.sendAudio(pending.toString("base64"));
  bytes += pending.length;
  await exit;
  transcriber!.stop();
  // The last final and the cards it triggers arrive after the audio ends.
  await sleep(16_000);
  write({ type: "finished", audioSeconds: bytes / 32000 });
} catch (e) {
  error = e;
  write({ type: "failed", message: String(e) });
} finally {
  ff?.kill();
  socket.close();
  await new Promise((ok) => log.end(ok));
}
if (error) process.exitCode = 1;
