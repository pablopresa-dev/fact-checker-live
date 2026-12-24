import type { VerifierEngine } from "@fcl/shared";
import { config, verifierModelFor } from "../config.ts";
import { normalize } from "../text.ts";
import { assertedAsFact, claimKey, isStableClaim } from "./same-claim.ts";
import type { VerifyInput, VerifyResult } from "./types.ts";

/** What is kept: the verdict. Not the quote, the context, the notes or what the call spent. */
type Verdict = Pick<VerifyResult, "label" | "summary" | "explanation" | "consensus" | "sources" | "verifier" | "passageGap" | "searchSuggestions">;

/**
 * Verdicts of claims already checked, shared by every session and kept only in memory. A hit needs the same claim
 * word for word (see claimTokens), about a closed past date, checked the same day by the same model.
 */
export class VerdictCache {
  private readonly entries = new Map<string, { verdict: Verdict; expires: number }>();

  constructor(
    private readonly limits: () => { max: number; ttlMs: number } = () => ({ max: config.verifyCacheMax, ttlMs: config.verifyCacheTtlMs }),
    private readonly now: () => number = Date.now,
  ) {}

  get size(): number {
    return this.entries.size;
  }

  clear(): void {
    this.entries.clear();
  }

  get(input: VerifyInput, engine: VerifierEngine): Verdict | undefined {
    const key = cacheKey(input, engine);
    const entry = key ? this.entries.get(key) : undefined;
    if (!key || !entry) return undefined;
    this.entries.delete(key);
    if (entry.expires <= this.now()) return undefined;
    this.entries.set(key, entry); // the most recently used goes last
    return structuredClone(entry.verdict);
  }

  set(input: VerifyInput, result: VerifyResult): void {
    const { max, ttlMs } = this.limits();
    const key = cacheKey(input, result.verifier);
    // A note means a degraded answer: a fallback engine or a discarded label.
    if (!key || max < 1 || result.label === "sin_datos" || result.doubtful || result.note || !result.sources.length) return;
    if (repeatsSpeech(input, result)) return;
    const { label, summary, explanation, consensus, sources, verifier, passageGap } = result;
    // Google's suggestions are part of its grounded result: kept only where somebody chose to keep those.
    const searchSuggestions = config.verifyCacheGoogle ? result.searchSuggestions : undefined;
    const now = this.now();
    this.entries.delete(key);
    for (const [k, e] of this.entries) if (e.expires <= now) this.entries.delete(k);
    while (this.entries.size >= max) this.entries.delete(this.entries.keys().next().value!);
    this.entries.set(key, { verdict: structuredClone({
      label, summary, explanation, consensus, sources, verifier, ...(passageGap && { passageGap }), ...(searchSuggestions && { searchSuggestions }),
    }), expires: now + ttlMs });
  }
}

/** The key, or undefined when the claim must always be checked again. */
function cacheKey(input: VerifyInput, engine: VerifierEngine): string | undefined {
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  if (!isStableClaim(input.claim, today, input.locale) || !assertedAsFact(input.claim, input.quote, input.locale)) return undefined;
  return [input.locale ?? "es", engine, verifierModelFor(engine), engine === "google" ? config.verifierThinking : "", today, claimKey(input.claim, input.locale)].join("|");
}

/** The model's prose quotes what was heard, beyond what the claim itself says. */
function repeatsSpeech(input: VerifyInput, result: VerifyResult): boolean {
  const quote = normalize(input.quote);
  if (quote.length < 12 || normalize(input.claim).includes(quote)) return false;
  return normalize([result.summary, result.explanation, result.consensus].join(" ")).includes(quote);
}

/** Google's terms forbid caching grounded results, so those need their own switch. */
export function cacheable(engine: VerifierEngine): boolean {
  return config.verifyCache && (engine !== "google" || config.verifyCacheGoogle);
}

export const verdictCache = new VerdictCache();
