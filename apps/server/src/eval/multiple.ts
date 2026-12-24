import { normalize } from "../text.ts";

/**
 * Pairs each expected claim (the words it must have, as stems without accents) with a different detected claim, so one
 * claim that joins two facts covers only one of them. What is left on each side is what was missed and what was extra.
 */
export function matchExpected(expected: string[][], claims: string[]): { missing: string[][]; extra: string[] } {
  const texts = claims.map((c) => normalize(c).split(" "));
  const fits = (words: string[], text: string[]) => words.every((w) => text.some((t) => t.startsWith(w)));
  const takenBy = new Map<number, number>();
  const assign = (e: number, seen: Set<number>): boolean => texts.some((text, c) => {
    if (seen.has(c) || !fits(expected[e]!, text)) return false;
    seen.add(c);
    const other = takenBy.get(c);
    if (other !== undefined && !assign(other, seen)) return false;
    takenBy.set(c, e);
    return true;
  });
  const missing = expected.filter((_, e) => !assign(e, new Set()));
  return { missing, extra: claims.filter((_, c) => !takenBy.has(c)) };
}
