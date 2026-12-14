/** Replay only the detection phase of paired speech captures. Record model time,
 * do not call a verifier or change the app. Usage: node --import tsx voz-deteccion.mts <capture> */
import { appendFileSync, readFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { segments } from "../../../apps/server/src/eval/compare.ts";
import { detectClaims } from "../../../apps/server/src/detector.ts";
import { config } from "../../../apps/server/src/config.ts";

const file = process.argv[2];
const read = (p: string) =>
  readFileSync(p, "utf8")
    .trim()
    .split(/\r?\n/)
    .map((s) => JSON.parse(s));
const capture = read(file);
if (
  capture.at(-1).type !== "finished" ||
  capture.some((e) => ["error", "close", "no-final"].includes(e.type)) ||
  config.detectorModel !== "gemini-3.5-flash-lite" ||
  config.detectorStyle !== "sentences"
)
  throw Error("Muestra o modelo incorrectos");
const hash = createHash("sha256").update(readFileSync(file)).digest("hex");
const arms = ["auto", "hybrid"];
const jobs = arms
  .flatMap((arm) =>
    segments(
      arm,
      capture
        .filter((e) => e.arm === arm && (e.type === "interim" || e.type === "final"))
        .map((e) => ({ ...e, kind: e.type, type: "transcript" })),
    ).map((s, i) => ({ ...s, id: arm + i })),
  )
  .sort((a, b) => a.at - b.at);
const dest = file + ".picks";
const saved = existsSync(dest) ? read(dest) : [];
if (saved.some((x) => x.hash !== hash)) throw Error("Otra captura");
const pending = jobs.filter((j) => !saved.some((x) => x.id === j.id));
if (!jobs.length || jobs.length > 200) throw Error("Número inesperado de fragmentos");
console.log("Pendientes", pending.length, "de", jobs.length);
async function work() {
  while (pending.length) {
    const j = pending.shift()!;
    const start = performance.now();
    try {
      const found = await detectClaims(j.input, AbortSignal.timeout(30000));
      const ms = Math.round(performance.now() - start);
      const quotes = found
        .filter((x) => x.score >= (x.kind === "cifra" || x.kind === "ley" ? 0.35 : 0.55))
        .map((x) => x.quote);
      appendFileSync(
        dest,
        JSON.stringify({
          id: j.id,
          total: jobs.length,
          arm: j.set,
          at: j.at,
          ms,
          quotes,
          hash,
          model: config.detectorModel,
        }) + "\n",
      );
    } catch (err) {
      console.error(j.id, (err as Error).name);
      process.exitCode = 1;
      pending.length = 0;
    }
  }
}
await Promise.all([work(), work()]);
