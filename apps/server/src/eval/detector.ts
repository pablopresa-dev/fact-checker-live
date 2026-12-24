/**
 * Detector eval: runs every utterance in eval/detector.es.jsonl through the detector alone,
 * then reports precision/recall at the configured threshold and latency percentiles.
 *   npm run eval:detector            (all lines)
 *   npm run eval:detector -- 10      (first 10 lines, to save quota)
 */
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { config } from "../config.ts";
import { detectClaims } from "../detector.ts";
import { errorMessage } from "../gemini.ts";
import { matchExpected } from "./multiple.ts";

if (process.argv[2] === "--comparar-jev") {
  const { compare } = await import("./compare.ts");
  await compare(process.argv.slice(3));
  process.exit(process.exitCode ?? 0);
}

interface Row {
  text: string;
  checkable: boolean;
  /** What was said before, only to resolve references. */
  context?: string;
  /** Rows with several facts: the words each expected claim must have. */
  esperadas?: string[][];
}

const file = fileURLToPath(new URL("../../../../eval/detector.es.jsonl", import.meta.url));
const limit = Number(process.argv[2]) || Infinity;
const rows: Row[] = readFileSync(file, "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as Row)
  .slice(0, limit);

const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor((p / 100) * s.length))] ?? NaN;
};

let tp = 0, fp = 0, fn = 0, tn = 0, errors = 0;
let expected = 0, matched = 0, extra = 0;
const latencies: number[] = [];
const mistakes: string[] = [];

for (const row of rows) {
  const t0 = Date.now();
  try {
    const claims = await detectClaims({ context: row.context ?? "", fresh: row.text });
    latencies.push(Date.now() - t0);
    // A held claim waits for the button: it is not checked on its own.
    const best = Math.max(0, ...claims.filter((c) => !c.hold).map((c) => c.score));
    const predicted = best >= config.detectThreshold;
    if (row.esperadas) {
      const passing = claims.filter((c) => !c.hold && c.score >= config.detectThreshold).map((c) => c.claim);
      const result = matchExpected(row.esperadas, passing);
      expected += row.esperadas.length;
      matched += row.esperadas.length - result.missing.length;
      extra += result.extra.length;
      if (result.missing.length) mistakes.push(`FALTA ${result.missing.map((w) => w.join("+")).join(" | ")}  ${row.text}`);
      if (result.extra.length) mistakes.push(`SOBRA ${result.extra.join(" | ")}  ${row.text}`);
    }
    if (predicted && row.checkable) tp++;
    else if (predicted && !row.checkable) {
      fp++;
      mistakes.push(`FP ${best.toFixed(2)}  ${row.text}  →  ${claims[0]?.claim}`);
    } else if (!predicted && row.checkable) {
      fn++;
      mistakes.push(`FN ${best.toFixed(2)}  ${row.text}`);
    } else tn++;
  } catch (err) {
    errors++;
    console.error("error:", errorMessage(err).slice(0, 200));
    if (/429|RESOURCE_EXHAUSTED/i.test(errorMessage(err))) await new Promise((r) => setTimeout(r, 15_000));
  }
}

const precision = tp / (tp + fp || 1);
const recall = tp / (tp + fn || 1);
console.log(`\nmodel=${config.detectorModel} threshold=${config.detectThreshold} n=${rows.length} errors=${errors}`);
console.log(`precision=${(precision * 100).toFixed(0)}%  recall=${(recall * 100).toFixed(0)}%  (tp=${tp} fp=${fp} fn=${fn} tn=${tn})`);
if (expected) console.log(`varias afirmaciones: cobertura=${((matched / expected) * 100).toFixed(0)}% (${matched}/${expected})  de más=${extra}`);
console.log(`latency p50=${pct(latencies, 50)} ms  p90=${pct(latencies, 90)} ms  max=${Math.max(...latencies)} ms`);
if (mistakes.length) console.log("\n" + mistakes.join("\n"));
