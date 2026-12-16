import type { Label } from "@fcl/shared";
import { config } from "../config.ts";

export type Lane = "cache" | "factcheck" | "engine" | "fast" | "deep";

/** When each part of a streamed answer arrived, in ms from the start of the call. */
export interface StreamMarks {
  firstTextMs?: number;
  /** The headline was written, whether or not its label was settled yet. */
  headlineTextMs?: number;
  sourcesMs?: number;
  /** The headline was sent: its label could no longer change. */
  headlineMs?: number;
  retried?: boolean;
  /** The stream ended before the answer did. */
  cut?: boolean;
}

/**
 * How one lane of a check went. It never holds the claim, the quote, links or an error message (which could repeat
 * them), so it is safe to log.
 */
export interface LaneTiming extends StreamMarks {
  lane: Lane;
  ms: number;
  /** direct: the lane gave the verdict. related: it only gave an extra source. cancelled: it was stopped before ending. */
  outcome: "hit" | "miss" | "direct" | "related" | "ok" | "timeout" | "error" | "cancelled";
  engine?: string;
  label?: Label;
}

export function logLanes(lanes: LaneTiming[], totalMs: number): void {
  if (config.verifyTimings && lanes.length) console.log(`[verify] ${JSON.stringify({ totalMs: Math.round(totalMs), lanes })}`);
}
