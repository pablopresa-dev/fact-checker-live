/** Optional live probe of 8 claims, using the configured verifier. Stores counts only. */
import fs from "node:fs";
import { gemini } from "../../../apps/server/src/gemini.ts";
import { verifyWithGoogle } from "../../../apps/server/src/verify/google.ts";
import { config } from "../../../apps/server/src/config.ts";
const dest = process.argv[2] ?? "eval/results/detectors/fuentes.jsonl";
if (fs.existsSync(dest)) throw Error("El sondeo ya existe");
const sdk = gemini().models;
const gen = sdk.generateContent.bind(sdk);
let meta = {};
sdk.generateContent = async (req) => {
  const r = await gen(req);
  if (!r.modelVersion?.startsWith("gemini-3.8-flash")) throw Error("modelo");
  const m = r.candidates?.[0]?.groundingMetadata ?? {};
  const chunks = m.groundingChunks ?? [];
  const supports = m.groundingSupports ?? [];
  const cited = new Set(supports.flatMap((s) => s.groundingChunkIndices ?? []));
  meta = {
    queries: m.webSearchQueries?.length ?? 0,
    found: chunks.length,
    links: chunks.filter((c, i) => cited.has(i) && c.web?.uri).length,
    segments: supports.length,
  };
  return r;
};
for (const name of ["sanchez", "feijoo"]) {
  const rows = fs
    .readFileSync("eval/results/bench/" + name + "-capture.jsonl", "utf8")
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
  const cases = [
    ...new Map(
      rows.filter((r) => r.type === "claim" && r.claim.status === "done").map((r) => [r.claim.id, r.claim]),
    ).values(),
  ];
  for (const j of [0, 1, 2, 3]) {
    const i = Math.floor((cases.length * (j + 0.5)) / 4);
    const c = cases[i];
    try {
      const result = await verifyWithGoogle(
        { quote: c.quote, claim: c.claim, today: "2026-12-13" },
        AbortSignal.timeout(27000),
      );
      const v = JSON.stringify({
        name,
        i,
        model: config.verifierModel,
        label: result.label,
        shown: result.sources.length,
        ...meta,
      });
      fs.appendFileSync(dest, v + "\n");
      console.log(v);
    } catch (e) {
      console.error(e.name);
      process.exitCode = 1;
      break;
    }
  }
}
