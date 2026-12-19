/** Paired detector experiment. No searches or new transcription, no changes to a live session. */
import { appendFileSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { config } from "../config.ts";
import { detectClaims, type DetectInput } from "../detector.ts";
import { gemini } from "../gemini.ts";
import { completedInterimText, scannedPrefixEnd, splitSentences, normalize } from "../text.ts";
import { jev } from "./jev.ts";

const root = fileURLToPath(new URL("../../../../eval/", import.meta.url));
const simple = "detector";
const read = (path: string) =>
  readFileSync(path, "utf8")
    .trim()
    .split(/\r?\n/)
    .filter(Boolean)
    .map((s) => JSON.parse(s));
type Sample = { set: string; at: number; input: DetectInput; expected?: boolean; repeated?: boolean };
export function segments(set: string, rows: { type: string; kind: string; text: string; elapsed: number }[]): Sample[] {
  const samples: Sample[] = [];
  let final = "",
    seen = "";
  const history: string[] = [];
  for (const r of rows) {
    if (r.type !== "transcript" || !r.text) continue;
    const done = r.kind === "final";
    const text = done ? r.text.trim() : completedInterimText(r.text);
    if (!text) continue;
    const pos = text.startsWith(seen) ? seen.length : scannedPrefixEnd(text, seen);
    const fresh = text.slice(pos).trim();
    if (fresh && normalize(fresh)) {
      const context = (final + " " + text.slice(0, pos)).trim().slice(-1200);
      const following = done ? "" : r.text.slice(text.length, text.length + 300);
      samples.push({ set, at: r.elapsed, input: { context, fresh, following, checkedClaims: history.slice(-8) } });
      history.push(...splitSentences(fresh));
    }
    if (done) {
      final += " " + text;
      seen = "";
    } else seen = text;
  }
  return samples;
}

// Positive and negative pairs. Neither the labels nor earlier answers enter the prompts.
const pairs = [
  ["El ayuntamiento abrió cuatro bibliotecas en 2024.", "En 2024 se inauguraron cuatro bibliotecas municipales.", true],
  ["El ayuntamiento abrió cuatro bibliotecas en 2024.", "En 2024 el ayuntamiento abrió nueve bibliotecas.", false],
  ["La tasa de paro en Francia alcanzó el 9% en 2025.", "En 2025 el desempleo francés llegó al 9 por ciento.", true],
  ["La tasa de paro en Francia alcanzó el 9% en 2025.", "La tasa de paro en Italia alcanzó el 9% en 2025.", false],
  ["El Parlamento aprobó el presupuesto en marzo.", "En marzo quedó aprobado el presupuesto por el Parlamento.", true],
  ["El Parlamento aprobó el presupuesto en marzo.", "El Parlamento no aprobó el presupuesto en marzo.", false],
  [
    "El puerto registró dos millones de viajeros en 2023.",
    "En 2023 pasaron por el puerto dos millones de pasajeros.",
    true,
  ],
  [
    "El puerto registró dos millones de viajeros en 2023.",
    "El puerto registró dos millones de viajeros en 2024.",
    false,
  ],
  ["El precio de la luz subió un 5% en enero.", "La electricidad se encareció un cinco por ciento en enero.", true],
  ["El precio de la luz subió un 5% en enero.", "En enero el precio de la luz bajó un 5%.", false],
  ["La línea de metro se inauguró en mayo.", "La apertura de la línea de metro fue en mayo.", true],
  ["La línea de metro se inauguró en mayo.", "La línea de metro se inauguró en febrero.", false],
] as const;
const FLASH = "gemini-3.5-flash-lite";
async function flash(input: DetectInput) {
  if (config.detectorModel !== FLASH || config.detectorStyle !== "sentences")
    throw new Error("Configuración de detector distinta");
  const models = gemini().models;
  const original = models.generateContent;
  let model = "",
    tokens = 0,
    out = 0,
    cached = 0;
  models.generateContent = async (req) => {
    const res = await original.call(models, req);
    model = res.modelVersion ?? "";
    if (!model.startsWith(FLASH)) throw new Error("Modelo de Google inesperado");
    const u = res.usageMetadata;
    if (!u?.promptTokenCount || !res.text || !Array.isArray(JSON.parse(res.text).frases))
      throw new Error("Detector sin respuesta válida");
    tokens = u.promptTokenCount;
    out = (u.candidatesTokenCount ?? 0) + (u.thoughtsTokenCount ?? 0);
    cached = u.cachedContentTokenCount ?? 0;
    return res;
  };
  try {
    const claims = await detectClaims(input, AbortSignal.timeout(30000));
    const picks = claims.map((c) => ({ quote: c.quote, score: c.score, repeat: c.repeatOf ? 1 : 0, kind: c.kind }));
    return { model, tokens, out, cached, usd: ((tokens - cached) * 0.3 + cached * 0.03 + out * 2.5) / 1e6, picks };
  } finally {
    models.generateContent = original;
  }
}

export async function compare(args: string[]) {
  const base = resolve(args[0] ?? join(root, "results", "bench"));
  const out = resolve(args[1] ?? join(root, "results", "detectors"));
  if (!args[0] || !args[1]) throw new Error("Indica la carpeta de las capturas y la de salida.");
  const data: Sample[] = ["sanchez", "feijoo"].flatMap((set) =>
    segments(set, read(join(base, set + "-capture.jsonl"))),
  );
  data.push(
    ...read(join(root, "detector.es.jsonl")).map((x, i) => ({
      set: simple,
      at: i,
      input: { context: x.context ?? "", fresh: x.text },
      expected: x.checkable,
    })),
  );
  data.push(
    ...pairs.map(([a, b, repeated], i) => ({
      set: "pairs",
      at: i,
      input: { context: a, fresh: b, checkedClaims: [a] },
      repeated,
    })),
  );
  const hash = createHash("sha256").update(JSON.stringify(data));
  for (const name of ["compare.ts", "jev.ts", "../detector.ts"])
    hash.update(readFileSync(new URL(name, import.meta.url)));
  const fingerprint = hash.digest("hex").slice(0, 16);
  console.log(
    fingerprint,
    data.length,
    "casos",
    ["sanchez", "feijoo", simple, "pairs"].map((set) => [set, data.filter((x) => x.set === set).length]),
  );
  if (args.includes("--dry")) return;
  mkdirSync(out, { recursive: true });
  const limit = args.includes("--probe") ? 2 : data.length;
  async function run(name: "jev" | "flash") {
    const file = join(out, name + ".jsonl");
    const saved = existsSync(file) ? read(file) : [];
    if (saved.some((r, i) => r.hash !== fingerprint || r.index !== i))
      throw new Error("Hay resultados de otra prueba. Usa una carpeta nueva.");
    let spent = saved.reduce((sum, r) => sum + r.usd, 0);
    for (let i = saved.length; i < limit; i++) {
      const sample = data[i]!;
      if (spent >= (name === "jev" ? 0.12 : 0.8)) throw new Error("Límite de la prueba");
      for (let attempt = 0; ; attempt++) {
        const start = performance.now();
        try {
          const r = await (name === "jev" ? jev : flash)(sample.input);
          const ms = Math.round(performance.now() - start);
          spent += r.usd;
          appendFileSync(file, JSON.stringify({ hash: fingerprint, index: i, ...sample, ...r, ms, attempt }) + "\n");
          if ((i + 1) % 25 === 0 || i + 1 === limit) console.log(r.model, i + 1, "USD", spent.toFixed(6), ms, "ms");
          break;
        } catch (err) {
          const msg = String(err);
          const code = msg.match(/\b(400|401|402|403|404|429|5\d\d)\b/)?.[1];
          if (attempt >= 2 || !/429|50[0-4]|timeout|fetch failed|sin respuesta válida/i.test(msg)) {
            const cause = /OpenRouter|Modelo de Google|Coste ausente|otro modelo|incompleta|distinta/.test(msg)
              ? msg.slice(0, 65)
              : (code ?? (err as Error).name);
            throw new Error(name + " en caso " + i + " (" + cause + ")");
          }
          await sleep(3000 * (attempt + 1));
        }
      }
    }
  }
  const choice = args.find((a) => a.startsWith("--only="))?.split("=")[1];
  const results = await Promise.allSettled((["jev", "flash"] as const).filter((n) => !choice || choice === n).map(run));
  if (!results.length) throw new Error("Opción --only no reconocida");
  for (const r of results)
    if (r.status === "rejected") {
      console.error(r.reason.message);
      process.exitCode = 1;
    }
}
