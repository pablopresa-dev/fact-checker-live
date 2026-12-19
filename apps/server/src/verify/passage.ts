import type { Label, QuoteStance } from "@fcl/shared";
import { figures, normalize, numbersIn } from "../text.ts";

/** Longest passage shown on a card. */
export const MAX_PASSAGE = 300;
/** Shorter than this, a match says nothing about where the words came from. Same limit as quoteInPage. */
const MIN_QUOTE = 12;

/** A full stop that does not end a sentence: "art. 5", "EE. UU.", "J. Pérez". */
const ABBREVIATION = /(?:^|[\s(«"])(?:\p{Lu}{1,2}|[Aa]rts?|[Nn]úms?|[Pp]ágs?|[Aa]prox|etc|[Aa]vd?a?|[Ss]r[ae]?s?|[Dd]r[ae]?s?|D|Dña|[Pp]rof|[Vv]ol|[Ee]d|[Cc]f|[Cc]ap|[Aa]pdo)\.$/u;

function sentences(paragraph: string): string[] {
  const out: string[] = [];
  for (const piece of paragraph.split(/(?<=[.!?…]["»”)\]]*)\s+(?=[¿¡"«“([]*[\p{Lu}\d])/u)) {
    if (out.length && ABBREVIATION.test(out.at(-1)!)) out[out.length - 1] += ` ${piece}`;
    else out.push(piece);
  }
  return out;
}

/** Whole words only: "2 % de paro" is not in "12 % de paro". */
const holds = (text: string, quote: string) => ` ${normalize(text)} `.includes(` ${quote} `);

/**
 * The page's own words around a quote that a model says it copied, or undefined when the page does not have them. The
 * result is cut from the page, never from the model's copy: the whole sentence, so a «no» just before the quote is not
 * lost, and with «…» on each side where a long one had to be cut.
 */
export function literalPassage(quote: string, page: string): string | undefined {
  const wanted = normalize(quote);
  if (wanted.length < MIN_QUOTE) return undefined;
  for (const line of page.split(/\n+/)) {
    const paragraph = line.replace(/\s+/g, " ").trim();
    if (!holds(paragraph, wanted)) continue;
    const all = sentences(paragraph);
    let to = 1;
    while (to < all.length && !holds(all.slice(0, to).join(" "), wanted)) to++;
    let from = to - 1;
    while (from > 0 && !holds(all.slice(from, to).join(" "), wanted)) from--;
    const passage = all.slice(from, to).join(" ");
    return passage.length <= MAX_PASSAGE ? passage : shorten(passage, wanted);
  }
  return undefined;
}

/** Drops words from both ends while the quote is still inside, then cuts what is left over the limit. */
function shorten(passage: string, wanted: string): string {
  const words = passage.split(" ");
  const limit = MAX_PASSAGE - 4; // room for both "… "
  let from = 0, to = words.length;
  const size = () => words.slice(from, to).join(" ").length;
  const fits = (a: number, b: number) => holds(words.slice(a, b).join(" "), wanted);
  // From the end first: what comes before the quote is where a negation or the subject would be.
  while (size() > limit && fits(from, to - 1)) to--;
  while (size() > limit && fits(from + 1, to)) from++;
  while (size() > limit && to - from > 1) to--;
  return `${from ? "… " : ""}${words.slice(from, to).join(" ")}${to < words.length ? " …" : ""}`;
}

const STANCE: Partial<Record<Label, QuoteStance>> = { respaldado: "apoya", contradicho: "contradice", en_parte: "matiza" };

/**
 * What a checked passage does to the claim, from the verdict it led to. «Apoya» is withheld when the claim gives
 * figures and the passage has none of them: the quote is still shown, without saying that it proves the claim.
 */
export function stanceOf(label: Label, claim: string, passage: string): QuoteStance | undefined {
  const stance = STANCE[label];
  if (stance !== "apoya") return stance;
  const claimed = amounts(claim);
  if (!claimed.length) return stance;
  const shown = amounts(passage);
  // A rounded figure is the same figure ("un 10 %" for 10,4 %), but only to the precision it was said with.
  return claimed.some((a) => shown.some((b) => a.percent === b.percent && Math.abs(a.n - b.n) <= a.tolerance)) ? stance : undefined;
}

function amounts(text: string) {
  return figures(text).map((f) => {
    const n = Number(numbersIn(f)[0]);
    const [written = "0", decimals] = f.match(/^\d+(?:\.\d+)?/)![0].split(".");
    const unit = decimals ? 10 ** -decimals.length : 10 ** (written.match(/0*$/)![0].length);
    return { n, percent: f.endsWith("%"), tolerance: (unit * (n / Number(f.match(/^\d+(?:\.\d+)?/)![0]))) / 2 };
  });
}
