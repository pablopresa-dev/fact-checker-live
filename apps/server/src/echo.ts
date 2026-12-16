import type { Speaker } from "@fcl/shared";
import { conflictingDetails, contentTokens, jaccard, normalize, numbersIn, oppositeQuotes, sameUtterance } from "./text.ts";

/**
 * Call mode without headphones: the microphone also hears the call, so the same sentence arrives twice. This finds
 * the sentences of "yo" that are only the call coming out of the loudspeaker. It prefers to let an echo through
 * (the duplicate check still sees it) over dropping something the person really said.
 */

/** The two transcriptions hear the sound at once but write it at different speeds. */
export const ECHO_WINDOW_MS = 8_000;
/** Long enough to look back once a detector call that started on these words has answered. */
const KEEP_MS = 3 * 60_000;
/** Shorter sentences ("sí, claro", "no es verdad") are things both people say. */
const MIN_WORDS = 5;
const MIN_CONTENT_WORDS = 3;
const MAX_CHANGED = 0.25;

interface Heard {
  word: string;
  /** When this word first appeared in the transcription. */
  at: number;
}

const wordsOf = (text: string) => normalize(text).replace(/ por ciento\b/g, "%").split(" ").filter(Boolean);
const isContent = (word: string) => contentTokens(word).size > 0;

function editDistance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next[j] = Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + Number(a[i - 1] !== b[j - 1]));
    }
    row = next;
  }
  return row[b.length]!;
}

/**
 * One word misheard as the other. Figures must be equal, and so must the first letter: Spanish opposites often differ
 * only at the start ("importaciones" and "exportaciones", "legal" and "ilegal").
 */
function soundsAlike(a: string, b: string): boolean {
  if (a === b) return true;
  if (/\d/.test(a + b) || a[0] !== b[0]) return false;
  return editDistance(a, b) <= 0.4 * Math.max(a.length, b.length);
}

interface Match {
  from: number;
  /** Exclusive. */
  to: number;
  cost: number;
  /** A word with meaning that has no counterpart: something the other text does not say. */
  ownWord: boolean;
}

/** The stretch of `heard` closest to `words`, the latest one on a tie. Words must keep their order. */
function closest(words: string[], heard: Heard[]): Match | undefined {
  if (!words.length || !heard.length) return undefined;
  const pair = (i: number, j: number) => {
    const a = words[i - 1]!, b = heard[j - 1]!.word;
    return a === b ? 0 : soundsAlike(a, b) ? 0.5 : 1;
  };
  const cost = [new Array<number>(heard.length + 1).fill(0)];
  for (let i = 1; i <= words.length; i++) {
    const above = cost[i - 1]!;
    const row = [i];
    for (let j = 1; j <= heard.length; j++) row[j] = Math.min(above[j - 1]! + pair(i, j), above[j]! + 1, row[j - 1]! + 1);
    cost.push(row);
  }
  const last = cost[words.length]!;
  let to = 0;
  for (let j = 1; j < last.length; j++) if (last[j]! <= last[to]!) to = j;
  let ownWord = false;
  let i = words.length, j = to;
  while (i > 0) {
    const here = cost[i]![j]!;
    if (j > 0 && here === cost[i - 1]![j - 1]! + pair(i, j)) {
      if (pair(i, j) === 1 && isContent(words[i - 1]!)) ownWord = true;
      i--;
      j--;
    } else if (here === cost[i - 1]![j]! + 1) {
      if (isContent(words[i - 1]!)) ownWord = true;
      i--;
    } else j--;
  }
  return { from: j, to, cost: last[to]!, ownWord };
}

/** What one speaker has said lately, word by word. */
class Log {
  private done: Heard[] = [];
  private open: Heard[] = [];

  hear(kind: "final" | "interim", text: string, at: number): void {
    const words = wordsOf(text);
    // A much shorter text is a new utterance whose previous one never got its final.
    if (kind === "interim" && words.length * 2 < this.open.length) this.commit(at);
    // The text of an utterance only grows: a position seen before keeps the time it was first heard.
    this.open = words.map((word, i) => ({ word, at: this.open[i]?.at ?? at }));
    if (kind === "final") this.commit(at);
  }

  words(): Heard[] {
    return [...this.done, ...this.open];
  }

  private commit(now: number): void {
    this.done = [...this.done, ...this.open].filter((w) => now - w.at <= KEEP_MS);
    this.open = [];
  }
}

export class EchoFilter {
  private readonly logs: Record<Speaker, Log> = { yo: new Log(), llamada: new Log() };

  hear(speaker: Speaker, kind: "final" | "interim", text: string): void {
    this.logs[speaker].hear(kind, text, Date.now());
  }

  /**
   * Whether these words of "yo" are the call heard by the microphone. `quote` is for the words of a claim already
   * detected: there a short text counts too, if it is identical, because no speech is dropped.
   */
  isEcho(text: string, quote = false): boolean {
    const words = wordsOf(text);
    const short = words.length < MIN_WORDS || words.filter(isContent).length < MIN_CONTENT_WORDS;
    if (short && !quote) return false;
    const limit = short ? 0 : MAX_CHANGED * words.length;

    const mine = this.logs.yo.words();
    const own = closest(words, mine);
    if (!own || own.cost > MAX_CHANGED * words.length || own.to === own.from) return false;
    const since = mine[own.from]!.at - ECHO_WINDOW_MS;
    const until = mine[own.to - 1]!.at + ECHO_WINDOW_MS;

    const call = this.logs.llamada.words().filter((w) => w.at >= since && w.at <= until);
    const match = closest(words, call);
    if (!match || match.cost > limit || match.ownWord) return false;
    const theirs = call.slice(match.from, match.to).map((w) => w.word).join(" ");
    const said = words.join(" ");
    return !conflictingDetails(said, theirs) && !oppositeQuotes(said, theirs);
  }

  /** The sentences of a text of "yo" that are echo, as character ranges. */
  echoes(text: string): Range[] {
    return [...text.matchAll(/\S[\s\S]*?(?:[.!?…]+(?=\s|$)|$)/g)]
      .filter((m) => this.isEcho(m[0]))
      .map((m) => ({ start: m.index, end: m.index + m[0].length }));
  }
}

/**
 * Whether two detections of one sound are the same claim. The words were the same, so a rewrite that adds a year or
 * another verb is not a new fact; different figures are two facts of one sentence.
 */
export function sameEchoedClaim(a: { claim: string; quote: string }, b: { claim: string; quote: string }): boolean {
  const x = numbersIn(a.claim), y = numbersIn(b.claim);
  return sameUtterance(a.quote, b.quote)
    && jaccard(contentTokens(a.claim), contentTokens(b.claim)) >= 0.3
    && (x.every((n) => y.includes(n)) || y.every((n) => x.includes(n)))
    && !oppositeQuotes(a.claim, b.claim);
}

export interface Range {
  start: number;
  end: number;
}

/** `text` from `from` to `to` without the given ranges. */
export function without(text: string, ranges: Range[], from = 0, to = text.length): string {
  if (!ranges.length) return text.slice(from, to);
  const parts: string[] = [];
  let at = from;
  for (const r of ranges) {
    if (r.end <= at || r.start >= to) continue;
    parts.push(text.slice(at, Math.max(at, r.start)).trim());
    at = r.end;
  }
  if (at < to) parts.push(text.slice(at, to).trim());
  return parts.filter(Boolean).join(" ");
}
