/**
 * Re-checks the verified claims of a recorded pass with the current verifier, keeping detection fixed, and writes a
 * copy of the capture with the new labels. It isolates verifier changes; every claim costs one grounded call.
 *
 *   npm run eval:reverify -- <captura.jsonl> <salida.jsonl> [--date YYYY-MM-DD]
 *
 * --date is the day the recording was broadcast, so the verifier judges «hoy» or «este año» as on that day.
 */
import { readFileSync, writeFileSync } from "node:fs";
import type { Claim } from "@fcl/shared";
import { textAroundQuote } from "../text.ts";
import { verify } from "../verify/index.ts";
import { parseDateOption } from "./options.ts";

interface Row {
  elapsed: number;
  type: string;
  kind?: "final" | "interim";
  text?: string;
  claim?: Claim;
}

const argv = process.argv.slice(2);
const [input, output] = argv.filter((a, i) => !a.startsWith("--") && argv[i - 1] !== "--date");
if (!input || !output) {
  console.error("uso: reverify.ts <captura.jsonl> <salida.jsonl> [--date YYYY-MM-DD]");
  process.exit(2);
}
const today = parseDateOption(argv);
const rows = readFileSync(input, "utf8")
  .split("\n")
  .filter((l) => l.trim())
  .map((l) => JSON.parse(l) as Row);

/** What had been heard when the claim was first detected: the finals so far and the current interim. */
function heardBefore(elapsed: number): string {
  const finals: string[] = [];
  let interim = "";
  for (const r of rows) {
    if (r.elapsed > elapsed) break;
    if (r.type !== "transcript" || !r.text) continue;
    if (r.kind === "final") {
      finals.push(r.text);
      interim = "";
    } else interim = r.text;
  }
  return [...finals.slice(-3), interim].join(" ");
}

const firstSeen = new Map<string, number>();
const done = new Map<string, Claim>();
for (const r of rows) {
  if (r.type !== "claim" || !r.claim) continue;
  if (!firstSeen.has(r.claim.id)) firstSeen.set(r.claim.id, r.elapsed);
  if (r.claim.status === "done") done.set(r.claim.id, r.claim);
}

const results = new Map<string, Partial<Claim>>();
const queue = [...done.values()];
async function worker(): Promise<void> {
  for (let c = queue.shift(); c; c = queue.shift()) {
    const context = textAroundQuote(heardBefore(firstSeen.get(c.id) ?? 0), c.quote);
    const t0 = Date.now();
    let firstMs: number | undefined;
    try {
      const r = await verify({ claim: c.claim, quote: c.quote, context, today, about: c.about }, undefined, { onFirst: () => (firstMs = Date.now() - t0) });
      firstMs ??= Date.now() - t0;
      results.set(c.id, {
        label: r.label, summary: r.summary, explanation: r.explanation, sources: r.sources, note: r.note, from: r.from, second: r.second, unconfirmed: r.unconfirmed,
      });
      console.log(`${c.label} -> ${r.label}${r.second ? ` (la otra: ${r.second.label})` : ""}  ${(firstMs / 1000).toFixed(1)} s  ${c.claim.slice(0, 90)}`);
    } catch (err) {
      console.error("error:", String(err).slice(0, 200));
    }
  }
}
await Promise.all([worker(), worker(), worker()]);

const out = rows.map((r) => {
  if (r.type !== "claim" || !r.claim || r.claim.status !== "done") return r;
  const fresh = results.get(r.claim.id);
  return fresh ? { ...r, claim: { ...r.claim, ...fresh } } : r;
});
writeFileSync(output, out.map((r) => JSON.stringify(r)).join("\n") + "\n");
console.log(`re-verificadas ${results.size} de ${done.size}`);
