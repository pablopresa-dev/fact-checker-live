/** Summary of where the time of each card went. It works on times alone: no claim, quote or source. */
import type { ClaimTimes } from "../session.ts";

const STAGES = {
  transcribeMs: "fin de la frase → su texto",
  settleMs: "su texto → empieza el detector",
  detectMs: "detector",
  waitMs: "detectada → empieza la comprobación",
  verifyMs: "comprobación → primer veredicto",
  completeMs: "comprobación → acaban los dos carriles",
  totalMs: "su texto → primer veredicto",
} as const;
type Stage = keyof typeof STAGES;

export interface StageSummary {
  n: number;
  median: number;
  p90: number;
  max: number;
}

export interface TimesSummary {
  checks: number;
  errors: number;
  /** How many first verdicts each lane gave. */
  lanes: Record<string, number>;
  /** Cards with both verdicts, and how many of them disagreed. */
  compared: number;
  disagreed: number;
  stages: Partial<Record<Stage, StageSummary>>;
}

function stats(values: number[]): StageSummary | undefined {
  if (!values.length) return undefined;
  const v = [...values].sort((a, b) => a - b);
  const at = (q: number) => v[Math.min(v.length - 1, Math.ceil(q * v.length) - 1)]!;
  return { n: v.length, median: at(0.5), p90: at(0.9), max: v.at(-1)! };
}

export function summarizeTimes(times: ClaimTimes[]): TimesSummary {
  const lanes: Record<string, number> = {};
  const done = times.filter((t) => t.status === "done");
  for (const t of done) lanes[t.lane ?? "usual"] = (lanes[t.lane ?? "usual"] ?? 0) + 1;
  const compared = times.filter((t) => t.agreed !== undefined);
  const stages: TimesSummary["stages"] = {};
  for (const stage of Object.keys(STAGES) as Stage[]) {
    const s = stats(times.map((t) => t[stage]).filter((x): x is number => x !== undefined));
    if (s) stages[stage] = s;
  }
  return {
    checks: times.length, errors: times.length - done.length, lanes,
    compared: compared.length, disagreed: compared.filter((t) => !t.agreed).length, stages,
  };
}

export function timesReport(s: TimesSummary): string {
  const rows = (Object.keys(STAGES) as Stage[]).flatMap((stage) => {
    const x = s.stages[stage];
    return x ? [`${STAGES[stage].padEnd(42)} ${[x.n, x.median, x.p90, x.max].map((v) => String(v).padStart(8)).join("")}`] : [];
  });
  return [
    `${s.checks} comprobaciones, ${s.errors} con error. Primer veredicto por carril: ${JSON.stringify(s.lanes)}. ` +
      `Con dos veredictos: ${s.compared}, no coinciden ${s.disagreed}.`,
    `${"Tramo (ms)".padEnd(42)} ${["n", "mediana", "p90", "máx"].map((v) => v.padStart(8)).join("")}`,
    ...rows,
  ].join("\n");
}
