import { SearchLimit } from "../limits.ts";
import { config } from "../config.ts";
import { errorMessage, logFailure, isOutOfCredit, OUT_OF_CREDIT_TEXT } from "../gemini.ts";
import type { Source, VerdictFrom, VerifierEngine } from "@fcl/shared";
import { cacheable, verdictCache } from "./cache.ts";
import { factCheckEnabled, searchFactChecks, worthLookingUp, type FactCheckMatch } from "./factcheck.ts";
import { isUseful, joinChecks, verifyFast, type Joined } from "./fast.ts";
import { verifyWithGoogle, type GoogleOptions } from "./google.ts";
import { logLanes, type LaneTiming, type StreamMarks } from "./lanes.ts";
import { verifyWithOpenRouter } from "./openrouter.ts";
import { verifyWithResponses } from "./responses.ts";
import { verifyWithWikipedia } from "./wikipedia.ts";
import { outOfScope, type VerifyInput, type VerifyPartial, type VerifyResult } from "./types.ts";

export type { VerifyInput, VerifyPartial, VerifyResult } from "./types.ts";
export type { LaneTiming } from "./lanes.ts";
export { suggestQuestion } from "./question.ts";
export { AutoDeepBudget, preferDeep, verifyDeep, type DeepResult } from "./deep.ts";

/** Only a real permission problem pauses further attempts, and permissions can change. */
let retryGoogleAt = 0;

/** Errors that mean "this key cannot use Google Search grounding", not "try again later". */
function isCapabilityError(msg: string): boolean {
  if (/\b429\b|RESOURCE_EXHAUSTED|quota|rate.limit|\b5\d\d\b/i.test(msg)) return false;
  return /PERMISSION_DENIED|\b403\b|billing required|not enabled|free tier|not supported/i.test(msg);
}

export interface VerifyOutcome extends VerifyResult, Joined {
  /** Set when the verifier temporarily switched to the fallback, so the UI can say why. */
  switchedReason?: string;
  /** Who gave the verdict, when it was not the engine in `verifier`. */
  from?: VerdictFrom;
  /**
   * Reviews by human fact-checkers about the same matter. Apart from `sources` because Google's terms do not allow
   * mixing other content into a grounded result: show them as their own block.
   */
  related?: Source[];
  lanes?: LaneTiming[];
}

export interface VerifyOptions {
  /** Early news of this check. Needs VERIFY_STREAM and the Google engine; otherwise it is never called. */
  onPartial?: (partial: VerifyPartial) => void;
  /**
   * The first verdict, when the other lane is still running: fast (`from: "fast"`) or usual. Called at most once. The
   * final result keeps this label and summary, and adds what the other lane brings.
   */
  onFirst?: (result: VerifyOutcome) => void;
}

export async function verify(input: VerifyInput, signal?: AbortSignal, options: VerifyOptions = {}): Promise<VerifyOutcome> {
  // A made-up example or a remark about this conversation is no fact: no search, no label, no quota spent.
  const notAFact = outOfScope(input);
  if (notAFact) return { label: "sin_datos", summary: notAFact, sources: [], verifier: activeVerifier() };
  signal?.throwIfAborted();

  const lanes: LaneTiming[] = [];
  const t0 = performance.now();
  try {
    if (cacheable(activeVerifier())) {
      const known = verdictCache.get(input, activeVerifier());
      lanes.push({ lane: "cache", ms: Math.round(performance.now() - t0), outcome: known ? "hit" : "miss", label: known?.label });
      if (known) return { ...known, from: "cache", lanes };
    }
    // Only next to Google: its search is the one the fast lane uses, and a key without it fails in both.
    const result = config.verifyFast && activeVerifier() === "google"
      ? await checkWithFastLane(input, signal, options, lanes)
      : await checkInParallel(input, signal, options.onPartial, lanes);
    // A verdict another check disputes is not reused: the next card would show it without the warning.
    if (!result.from && !result.second && cacheable(result.verifier)) verdictCache.set(input, result);
    return { ...result, lanes };
  } finally {
    logLanes(lanes, performance.now() - t0);
  }
}

/**
 * Runs the fast lane next to the usual check. The first one with a verdict and links wins and is reported at once; the
 * other one is left to end, within its own limit, because it may disagree. With no winner, the result (or the error)
 * is the usual check's.
 */
async function checkWithFastLane(
  input: VerifyInput,
  signal: AbortSignal | undefined,
  options: VerifyOptions,
  lanes: LaneTiming[],
): Promise<VerifyOutcome> {
  const over = new AbortController();
  const stop = signal ? AbortSignal.any([signal, over.signal]) : over.signal;
  let headlineShown = false;
  let fastWon = false;
  const onPartial = options.onPartial && ((partial: VerifyPartial) => {
    if (fastWon) return;
    if (partial.kind === "headline") headlineShown = true;
    options.onPartial!(partial);
  });
  const onFirst = (r: VerifyOutcome) => {
    try {
      options.onFirst?.(r);
    } catch {
      // A listener's mistake must not cost the verdict.
    }
  };
  const usualEnd = settled(checkInParallel(input, signal, onPartial, lanes));
  const fastEnd = settled(timed(lanes, { lane: "fast", engine: "google" }, signal, over.signal, async (lane) => {
    const r = await verifyFast(input, stop);
    lane.label = r.label;
    if (!isUseful(r)) lane.outcome = "miss";
    return r;
  }));
  try {
    const first = await Promise.race([usualEnd, fastEnd.then(() => undefined)]);
    if (first?.ok && isUseful(first.value)) {
      onFirst(first.value);
      const quick = await fastEnd;
      signal?.throwIfAborted();
      return quick.ok ? joinChecks(first.value, quick.value) : first.value;
    }
    const quick = await fastEnd;
    // A headline already on screen can only be finished by the engine that wrote it.
    if (!quick.ok || !isUseful(quick.value) || headlineShown || signal?.aborted) {
      const usual = await usualEnd;
      if (!usual.ok) throw usual.error;
      return quick.ok && isUseful(usual.value) ? joinChecks(usual.value, quick.value) : usual.value;
    }
    fastWon = true;
    const fast: VerifyOutcome = { ...quick.value, from: "fast" };
    onFirst(fast);
    const usual = await usualEnd;
    if (usual.ok) {
      const { switchedReason } = usual.value;
      return { ...joinChecks(fast, usual.value), ...(switchedReason && { switchedReason }) };
    }
    if (signal?.aborted) throw usual.error;
    return { ...fast, unconfirmed: "failed" };
  } finally {
    over.abort();
  }
}

type Settled<T> = { ok: true; value: T } | { ok: false; error: unknown };

/** Waits for a lane without letting its failure reach the other one. */
function settled<T>(lane: Promise<T>): Promise<Settled<T>> {
  return lane.then((value) => ({ ok: true as const, value }), (error: unknown) => ({ ok: false as const, error }));
}

/**
 * Runs the engine and, next to it, the published fact-checks. The first verdict wins and stops the other lane, with
 * one exception: after a headline has been shown, only the engine that wrote it can finish the check. The fact-check
 * lane adds no wait: whatever it has when the engine ends is what is used. Only if the engine fails is it waited for,
 * up to its short timeout.
 */
async function checkInParallel(
  input: VerifyInput,
  signal: AbortSignal | undefined,
  onPartial: VerifyOptions["onPartial"],
  lanes: LaneTiming[],
): Promise<VerifyOutcome> {
  const done = new AbortController();
  const stop = signal ? AbortSignal.any([signal, done.signal]) : done.signal;
  let headlineShown = false;
  let decided = false;
  const emit = (partial: VerifyPartial) => {
    if (decided || stop.aborted) return;
    if (partial.kind === "headline") headlineShown = true;
    try {
      onPartial?.(partial);
    } catch {
      // A listener's mistake must not cost the verdict.
    }
  };

  const marks: StreamMarks = {};
  const engine = timed(lanes, { lane: "engine", engine: activeVerifier() }, signal, done.signal, async (lane) => {
    try {
      const r = await checkWithEngine(input, stop, { onPartial: config.verifyStream && onPartial ? emit : undefined, marks });
      lane.engine = r.verifier;
      lane.label = r.label;
      return r;
    } finally {
      Object.assign(lane, marks);
    }
  });
  if (!factCheckEnabled() || !worthLookingUp(input)) return engine;

  let reviews: FactCheckMatch | undefined;
  const direct = timed(lanes, { lane: "factcheck" }, signal, done.signal, async (lane): Promise<VerifyOutcome> => {
    reviews = await searchFactChecks(input, stop);
    lane.outcome = reviews.related.length ? "related" : "miss";
    if (!reviews.direct || headlineShown) throw new NoVerdict();
    decided = true;
    lane.outcome = "direct";
    lane.label = reviews.direct.label;
    return { ...reviews.direct, verifier: activeVerifier(), from: "factcheck" };
  });
  try {
    const result = await Promise.any([engine, direct]);
    return result.from || !reviews?.related.length ? result : { ...result, related: reviews.related };
  } catch (err) {
    // Both failed: the engine's error is the one that explains the check.
    throw err instanceof AggregateError ? err.errors[0] : err;
  } finally {
    decided = true;
    done.abort();
  }
}

/** The fact-check lane ended without a verdict. Not a failure. */
class NoVerdict extends Error {}

/** Runs one lane and records how long it took and how it ended. */
async function timed<T>(
  lanes: LaneTiming[],
  about: Pick<LaneTiming, "lane" | "engine">,
  outer: AbortSignal | undefined,
  beaten: AbortSignal,
  run: (lane: LaneTiming) => Promise<T>,
): Promise<T> {
  const t0 = performance.now();
  const lane: LaneTiming = { ...about, ms: 0, outcome: "ok" };
  const close = () => {
    lane.ms = Math.round(performance.now() - t0);
    lanes.push(lane);
  };
  // A lane still running when the check ends is recorded then, with the time it had used.
  const onBeaten = () => {
    lane.outcome = "cancelled";
    close();
  };
  beaten.addEventListener("abort", onBeaten, { once: true });
  try {
    const result = await run(lane);
    if (!beaten.aborted) close();
    return result;
  } catch (err) {
    if (!beaten.aborted) {
      if (outer?.aborted) lane.outcome = "cancelled";
      else if (err instanceof Error && err.name === "TimeoutError") lane.outcome = "timeout";
      else if (!(err instanceof NoVerdict)) lane.outcome = "error";
      close();
    }
    throw err;
  } finally {
    beaten.removeEventListener("abort", onBeaten);
  }
}

async function checkWithEngine(input: VerifyInput, signal: AbortSignal, opts: GoogleOptions): Promise<VerifyOutcome> {
  if (config.verifier === "wikipedia") return verifyWithWikipedia(input, signal);
  // A chosen web-search model is used as is: no silent fallback that would mix engines in one comparison.
  if (config.verifier === "openai" || config.verifier === "meta" || config.verifier === "bedrock") {
    return verifyWithResponses(config.verifier, input, signal);
  }
  if (config.verifier === "openrouter") return verifyWithOpenRouter(input, signal);
  if (config.verifier === "google") return verifyWithGoogle(input, signal, opts);

  // auto
  if (Date.now() < retryGoogleAt) return verifyWithWikipedia(input, signal);
  try {
    return await verifyWithGoogle(input, signal, opts);
  } catch (err) {
    if (signal.aborted || err instanceof SearchLimit) throw err;
    const msg = errorMessage(err);
    // A level this model does not have is a setting to fix, not a key without search: falling back for good would
    // quietly turn a measurement of Google into one of Wikipedia.
    if (/thinking/i.test(msg)) throw new Error(`${config.verifierModel} no admite VERIFIER_THINKING=${config.verifierThinking} (${msg.slice(0, 120)}).`);
    // Wikipedia's reader is a Gemini model too: without balance it fails the same way.
    if (isOutOfCredit(msg)) throw new Error(OUT_OF_CREDIT_TEXT);
    logFailure("google", err);
    const denied = isCapabilityError(msg);
    if (denied) retryGoogleAt = Date.now() + 5 * 60_000;
    const fallback = await verifyWithWikipedia(input, signal);
    if (denied) {
      return {
        ...fallback,
        switchedReason: input.locale === "en" ? "Google Search is unavailable. I’ll use Wikipedia for now." : "La búsqueda de Google no está disponible. De momento consultaré Wikipedia.",
      };
    }
    return { ...fallback, note: input.locale === "en" ? "I couldn’t reach Google. This answer is based on Wikipedia." : "No he podido consultar Google. Esta respuesta se basa en Wikipedia." };
  }
}

export function activeVerifier(): VerifierEngine {
  if (config.verifier === "auto") return Date.now() < retryGoogleAt ? "wikipedia" : "google";
  return config.verifier;
}
