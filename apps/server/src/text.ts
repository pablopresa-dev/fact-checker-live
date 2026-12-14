/** Text helpers: normalization, near-duplicate detection, literal-quote checks. Pure functions, unit-tested. */

const STOPWORDS = new Set(
  (
    "a al algo algunos ante antes como con contra cual cuando de del desde donde durante e el ella ellos en entre era es esa ese eso esta este esto estos fue ha han hay la las le les lo los mas me mi muy no nos o os para pero por que se sea ser si sin sobre son su sus tambien te tiene todo tu un una uno unos y ya yo the of and to in is que eh pues bueno vale osea"
  ).split(" "),
);

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

/** Lowercase, no accents, numbers kept ("3,5" and "3.5" both become "3.5"), punctuation removed. */
export function normalize(s: string): string {
  return stripAccents(s.toLowerCase())
    .replace(/(\d)[.,](\d)/g, "$1.$2")
    .replace(/[^\p{L}\p{N}.%\s]/gu, " ")
    .replace(/(?<!\d)\.|\.(?!\d)/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export function contentTokens(s: string): Set<string> {
  return new Set(
    normalize(s)
      .split(" ")
      .filter((t) => t.length > 1 && !STOPWORDS.has(t)),
  );
}

export function numbersIn(s: string): string[] {
  return normalize(s).match(/\d+(?:\.\d+)?/g) ?? [];
}

export function jaccard(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 && b.size === 0) return 1;
  let inter = 0;
  for (const t of a) if (b.has(t)) inter++;
  return inter / (a.size + b.size - inter);
}

const MONTH = /\b(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)\b/g;
const RANGE = /\bde (\d+(?:\.\d+)?%?) a (\d+(?:\.\d+)?%?)\b/;
const UP = /\b(?:subio|aumento|crecio|incremento|ascendio|encarecio)\b/;
const DOWN = /\b(?:bajo|disminuyo|cayo|redujo|descendio|abarato)\b/;

function names(text: string): Set<string> {
  const words = text.match(/\b\p{Lu}[\p{L}-]+/gu) ?? [];
  return new Set(words.map(normalize).filter((w) => !STOPWORDS.has(w)));
}

function negative(s: string): boolean {
  return /\b(?:no|nunca|jamas|ni|ningun|ninguna|nadie)\b/.test(normalize(s.replace(/¿no\?\s*$/i, "")));
}

/** A repeat hint cannot make a changed fact inherit an earlier verdict. Check both
 * the normalized claims and the words actually heard, since a rewrite may lose a negation. */
export function conflictingDetails(a: string, b: string): boolean {
  const x = normalize(a), y = normalize(b);
  if (x === y) return false;
  if (negative(a) !== negative(b)) {
    // "Nadie ha hecho más que X" can restate "X es el que más ha hecho".
    const superlative = /\b(?:nadie|ningun|ninguna|no ha habido)\b.*\b(?:mas|menos)\b.*\bque\b/;
    const [denial, other] = negative(a) ? [x, y] : [y, x];
    if (!superlative.test(denial) || !/\b(?:mas|menos)\b/.test(other)) return true;
  }
  if ((UP.test(x) && DOWN.test(y)) || (DOWN.test(x) && UP.test(y))) return true;
  const rangeA = x.match(RANGE), rangeB = y.match(RANGE);
  if (rangeA && rangeB && rangeA[0] !== rangeB[0]) return true;
  const na = numbersIn(a), nb = numbersIn(b);
  if (na.length && nb.length && na.sort().join("|") !== nb.sort().join("|")) return true;
  const ma = x.match(MONTH), mb = y.match(MONTH);
  if (ma && mb && ma.sort().join("|") !== mb.sort().join("|")) return true;
  const left = names(a), right = names(b);
  return [...left].some((n) => !right.has(n)) && [...right].some((n) => !left.has(n));
}

/** Similar wording alone is not sufficient if a fact has changed. */
export function isSameClaim(a: string, b: string, sameQuote = false): boolean {
  const j = jaccard(contentTokens(a), contentTokens(b));
  if (j < (sameQuote ? 0.3 : 0.4) || conflictingDetails(a, b)) return false;
  if (j >= 0.6 || sameQuote) return true;
  const na = numbersIn(a);
  return na.length > 0 && na.join("|") === numbersIn(b).join("|");
}

/** A provisional sentence needs punctuation and four following words before it is safe to read. */
export function completedInterimText(text: string): string {
  const last = [...text.matchAll(/[.!?]+(?=\s+(?:\S+\s+){3}\S+)/g)].at(-1);
  return last ? text.slice(0, last.index + last[0].length).trim() : "";
}

/**
 * Splits transcript text into sentences for per-sentence classification. Very short pieces
 * ("¿no?", "Vale.") are glued to the previous sentence; very long run-ons are cut at a comma.
 */
export function splitSentences(text: string, min = 35, max = 320): string[] {
  const raw = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?…])\s+(?=[¿¡"«]?\p{Lu}|\d|[¿¡])/u);
  const out: string[] = [];
  for (const piece of raw) {
    const s = piece.trim();
    if (!s) continue;
    const prev = out.length - 1;
    if (prev >= 0 && (s.length < min || out[prev]!.length < min)) out[prev] += " " + s;
    else out.push(s);
  }
  return out.flatMap((s) => {
    if (s.length <= max) return [s];
    const parts: string[] = [];
    let rest = s;
    while (rest.length > max) {
      const cut = rest.lastIndexOf(", ", max);
      const at = cut > max / 3 ? cut + 1 : rest.indexOf(" ", max);
      if (at < 0) break;
      parts.push(rest.slice(0, at).trim());
      rest = rest.slice(at).trim();
    }
    if (rest) parts.push(rest);
    return parts;
  });
}

/** A bounded piece of the transcript for checking the meaning of a literal quote. */
export function textAroundQuote(text: string, quote: string, startAt = 0): string {
  const literal = quote.trim().replace(/[.!?]+$/, "");
  const at = literal ? text.toLowerCase().indexOf(literal.toLowerCase(), startAt) : -1;
  if (at < 0) return text.length <= 700 ? text.trim() : "";
  return text.slice(Math.max(0, at - 300), at + literal.length + 220).trim();
}

/** Whether `quote` appears in `page`, ignoring case, accents, punctuation and whitespace. */
export function quoteInPage(quote: string, page: string): boolean {
  const q = normalize(quote);
  if (q.length < 12) return false;
  return normalize(page).includes(q);
}

/** Whether two quotes are the same stretch of speech (a re-scan of the same words), not a later repetition. */
export function sameUtterance(a: string, b: string): boolean {
  const ta = contentTokens(a);
  const tb = contentTokens(b);
  const [short, long] = ta.size <= tb.size ? [ta, tb] : [tb, ta];
  if (short.size === 0) return normalize(a) === normalize(b);
  let inter = 0;
  for (const t of short) if (long.has(t)) inter++;
  return inter / short.size >= 0.8;
}

/** A changed word alone is not grounds to retract a card. Require a near match
 * with conflicting details and no surviving literal occurrence in this turn. */
export function correctedQuote(quote: string, final: string): boolean {
  // A repeated word or possible thousands separator still warrants a new scan,
  // but is too ambiguous to withdraw existing evidence on its own.
  const compact = (s: string) => normalize(s)
    .replace(/\b(\d{1,3})\.(\d{3})\b/g, "$1$2")
    .replace(/\b(\w+)(?: \1)+\b/g, "$1");
  if ((" " + compact(final) + " ").includes(" " + compact(quote) + " ")) return false;
  const tokens = contentTokens(quote);
  return splitSentences(final, 0).some((sentence) =>
    jaccard(tokens, contentTokens(sentence)) >= 0.55 && conflictingDetails(quote, sentence));
}

/**
 * Whether the detector's "this repeats claim N" is plausible: different figures, or no shared content at all,
 * mean the claim is new and must be checked on its own.
 */
export function couldBeSameClaim(a: string, b: string): boolean {
  return jaccard(contentTokens(a), contentTokens(b)) >= 0.2 && !conflictingDetails(a, b);
}

/**
 * How much of a final transcript was already scanned as interim text: the character index right after the last
 * words of `scanned` in `text`, or 0 if they cannot be found. The final may correct a word, so the anchor (the last
 * words scanned, ignoring words of one or two letters) may differ by one word; the match closest to where it should
 * be wins.
 */
export function scannedPrefixEnd(text: string, scanned: string, anchorWords = 6): number {
  const words = [...text.matchAll(/[\p{L}\p{N}]+/gu)]
    .map((m) => ({ w: stripAccents(m[0].toLowerCase()), end: (m.index ?? 0) + m[0].length }))
    .filter((x) => x.w.length > 2);
  const done = (stripAccents(scanned.toLowerCase()).match(/[\p{L}\p{N}]+/gu) ?? []).filter((w) => w.length > 2);
  if (done.length < anchorWords || words.length < anchorWords) return 0;
  const anchor = done.slice(-anchorWords);
  const expected = done.length - anchorWords;
  let best = -1;
  for (let i = 0; i + anchorWords <= words.length; i++) {
    let hits = 0;
    for (let k = 0; k < anchorWords; k++) if (words[i + k]!.w === anchor[k]) hits++;
    if (hits >= anchorWords - 1 && (best < 0 || Math.abs(i - expected) < Math.abs(best - expected))) best = i;
  }
  if (best < 0) return 0;
  const end = words[best + anchorWords - 1]!.end;
  return end + (/^[.!?…»"']*/.exec(text.slice(end))?.[0].length ?? 0);
}
