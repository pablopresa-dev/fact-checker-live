/** Text helpers: normalization, near-duplicate detection, literal-quote checks. Pure functions, unit-tested. */

const STOPWORDS = new Set(
  (
    "a al algo algunos ante antes como con contra cual cuando de del desde donde durante e el ella ellos en entre era es esa ese eso esta este esto estos fue ha han hay la las le les lo los mas me mi muy no nos o os para pero por que se sea ser si sin sobre son su sus tambien te tiene todo tu un una uno unos y ya yo the of and to in is que eh pues bueno vale osea"
  ).split(" "),
);

export function stripAccents(s: string): string {
  return s.normalize("NFD").replace(/[̀-ͯ]/g, "");
}

// Live transcription writes the same number as a word or in digits from one pass to the next
// ("cuatro años" while speaking, "4 años" in the final). Keep articles as words except in "un millón".
const UNIT_WORDS = ["dos", "tres", "cuatro", "cinco", "seis", "siete", "ocho", "nueve"];
const NUMBER_WORDS: Record<string, number> = {
  ...Object.fromEntries(UNIT_WORDS.map((w, i) => [w, i + 2])),
  diez: 10, once: 11, doce: 12, trece: 13, catorce: 14, quince: 15, dieciseis: 16, diecisiete: 17,
  dieciocho: 18, diecinueve: 19, veinte: 20, veintiun: 21, veintiuno: 21, veintiuna: 21,
  ...Object.fromEntries(UNIT_WORDS.map((w, i) => ["veinti" + w, 22 + i])),
  treinta: 30, cuarenta: 40, cincuenta: 50, sesenta: 60, setenta: 70, ochenta: 80, noventa: 90, cien: 100,
};
const TENS_AND_UNIT = /\b(treinta|cuarenta|cincuenta|sesenta|setenta|ochenta|noventa) y (un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b/g;
const NUMBER_WORD = new RegExp(`\\b(${Object.keys(NUMBER_WORDS).join("|")})\\b`, "g");

function numberWordsToDigits(s: string): string {
  return s
    .replace(TENS_AND_UNIT, (_, tens: string, unit: string) => String(NUMBER_WORDS[tens]! + (NUMBER_WORDS[unit] ?? 1)))
    .replace(NUMBER_WORD, (w) => String(NUMBER_WORDS[w]))
    .replace(/\bun(?=\s+millon\b)/g, "1");
}

/** Collapse grouped thousands before decimals, then join only an explicit thousands remainder to millions. */
function normalizeNumbers(s: string): string {
  return numberWordsToDigits(s)
    .replace(/\b[1-9]\d{0,2}(?:\.\d{3})+\b/g, (n) => n.replaceAll(".", ""))
    .replace(/\b(\d+),(\d+)\b/g, "$1.$2")
    .replace(/(?<!\d\.)\b(\d+)\s+millon(?:es)?\s+(\d{1,3})(?:\s+mil|000)\b(?!\.\d)/g,
      (_, millions: string, thousands: string) => millions + thousands.padStart(3, "0") + "000")
    .replace(/(\d)\s+%/g, "$1%");
}

/** Lowercase, no accents, numbers kept ("3,5" and "3.5" both become "3.5", "cuatro" becomes "4"), punctuation removed. */
export function normalize(s: string): string {
  return normalizeNumbers(stripAccents(s.toLowerCase()))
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

const SCALE_PLACES: Record<string, number> = { mil: 3, millon: 6, millones: 6, "mil millones": 9, billon: 12, billones: 12 };

function withHalves(s: string): string {
  return normalize(s).replace(/\b(\d+) (mil|millones|billones) y medio\b/g, "$1.5 $2");
}

export function numbersIn(s: string): string[] {
  // Compare absolute amounts without rounding large integers or short decimals.
  const text = withHalves(s).replace(/\b(\d+)(?:\.(\d+))? (mil millones|mil|millon|millones|billon|billones)\b/g,
    (_, whole: string, fraction: string = "", scale: string) => {
      const places = SCALE_PLACES[scale]!;
      const digits = whole + fraction.padEnd(places, "0").slice(0, places);
      const rest = fraction.slice(places);
      return digits.replace(/^0+(?=\d)/, "") + (rest ? "." + rest : "");
    });
  return text.match(/\d+(?:\.\d+)?/g) ?? [];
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
  // "Mari Carmen" and "María Carmen" are the same person heard twice.
  const known = (set: Set<string>, n: string) =>
    set.has(n) || [...set].some((m) => Math.min(m.length, n.length) >= 4 && (m.startsWith(n) || n.startsWith(m)));
  return [...left].some((n) => !known(right, n)) && [...right].some((n) => !known(left, n));
}

const SPAN = /^(?:anos?|mes|meses|dias?|semanas?|horas?|minutos?|segundos?|decadas?|veces|ocasiones)$/;
const LABEL_BEFORE = /\b(?:articulo|pagina|antena|canal|numero|n)$/;
const MAGNITUDE = /^(?:mil|miles|millon|millones|billon|billones)$/;

/**
 * Figures that identify a fact, with their unit: "76%", "112.000 millones", "3.5 millones". Not a year, a period
 * ("ocho años"), a label ("artículo 47", "Antena 3") or a bare number under 10, which names too many things.
 */
export function figures(s: string): string[] {
  const text = withHalves(s).replace(/ por ciento\b/g, "%");
  const out: string[] = [];
  for (const m of text.matchAll(/(\d+(?:\.\d+)?)(%)?(?: ([\p{L}]+))?/gu)) {
    const [, n, pct, next] = m;
    const before = text.slice(0, m.index).trimEnd();
    const scale = next && MAGNITUDE.test(next) ? " " + next.replace(/^millon$/, "millones").replace(/^miles$/, "mil") : "";
    if (/^(?:19|20)\d\d$/.test(n!) && !pct && !scale) continue;
    if (next && SPAN.test(next)) continue;
    if (LABEL_BEFORE.test(before)) continue;
    if (!pct && !scale && !n!.includes(".") && Number(n) < 10) continue;
    out.push(n + (pct ? "%" : scale));
  }
  return out;
}

/** Word stems without figures or their scale, so "ocupas" and "ocupaciones" meet. */
function stems(s: string): Set<string> {
  return new Set(
    [...contentTokens(s)].filter((t) => !/\d/.test(t) && !MAGNITUDE.test(t) && t !== "medio").map((t) => t.slice(0, 5)),
  );
}

// Direction of change, whatever the tense: "subió", "ha subido", "suba"; "cayó", "ha caído", "bajaba".
const RISE = /^(?:sub(?:e|i|a|ir)|aument|crec|increm|ascend|encarec|dispar)/;
const FALL = /^(?:baj|dismin|cay|caid|cae|reduj|reduc|descend|abarat|desplom)/;
const PREPOSITION = /^(?:en|de|del|desde|a|al|para|hacia)$/;
const ARTICLE = /^(?:el|la|los|las)$/;

/** A word of a claim as it bears on the fact: direction verbs collapse to one sign, numbers stay out. */
interface Word {
  key: string;
  content: boolean;
  name: boolean;
}

function words(s: string): Word[] {
  const proper = names(s);
  return normalize(s.replace(/\s+por ciento\b/gi, "%"))
    .split(" ")
    .filter(Boolean)
    .map((t) => {
      const content = t.length > 1 && !STOPWORDS.has(t) && !/\d/.test(t) && !MAGNITUDE.test(t) && t !== "medio";
      const key = RISE.test(t) ? "+" : FALL.test(t) ? "-" : t;
      return { key, content, name: proper.has(t) };
    });
}

/** Same word in another form: "vivienda" and "viviendas", "ocupas" and "ocupaciones". */
function sameWord(a: string, b: string): boolean {
  if (a === b) return true;
  if (Math.min(a.length, b.length) >= 4 && (a.startsWith(b) || b.startsWith(a))) return true;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  return i >= 5;
}

function directions(list: Word[]): Set<string> {
  return new Set(list.filter((w) => w.key === "+" || w.key === "-").map((w) => w.key));
}

/** Rose in one and fell in the other. Mixed sentences ("subió aquí mientras bajaba allí") say nothing on their own. */
function oppositeDirection(a: Word[], b: Word[]): boolean {
  const x = directions(a), y = directions(b);
  return x.size === 1 && y.size === 1 && [...x][0] !== [...y][0];
}

/** Even a verbatim detector rewrite may have lost a spoken denial or reversed a trend. */
export function oppositeQuotes(a: string, b: string): boolean {
  return negative(a) !== negative(b) || oppositeDirection(words(a), words(b));
}

/**
 * Words only one claim has, when they change the fact rather than the wording. Up to `swaps` words swapped in an
 * otherwise equal claim ("el precio del alquiler" for "el precio del gas", "siempre" for "en cuatro ocasiones") change
 * what is claimed; more differences on both sides are a paraphrase. Names are left to conflictingDetails. Words only
 * one side adds change it when they narrow a shared word ("el paro juvenil") or bring a place ("en Valencia"); a
 * speaker's name or a "que antes" does not.
 */
function changedWording(a: string, b: string, swaps: number): boolean {
  const wa = words(a), wb = words(b);
  const only = (mine: Word[], other: Word[]) =>
    mine.map((w, i) => ({ w, i })).filter(({ w }) => w.content && !other.some((o) => o.content && sameWord(w.key, o.key)));
  const ua = only(wa, wb), ub = only(wb, wa);
  const sa = ua.filter(({ w }) => !w.name).length, sb = ub.filter(({ w }) => !w.name).length;
  if (sa && sb) return sa <= swaps && sb <= swaps;
  if (ua.length && ub.length) return false;
  const [extra, list, other] = ua.length ? [ua, wa, wb] : [ub, wb, wa];
  const shared = (w: Word | undefined) => !!w?.content && other.some((o) => o.content && sameWord(w.key, o.key));
  return extra.some(({ w, i }) => {
    if (shared(list[i - 1])) return true;
    const before = ARTICLE.test(list[i - 1]?.key ?? "") ? list[i - 2] : list[i - 1];
    return w.name && PREPOSITION.test(before?.key ?? "");
  });
}

/** What each number is a number of: "%", "millones|euros", "|viviendas". Years and lone numbers have nothing. */
function units(s: string): Map<string, string[]> {
  const list = normalize(s.replace(/\s+por ciento\b/gi, "%")).split(" ").filter(Boolean);
  const out = new Map<string, string[]>();
  list.forEach((t, i) => {
    const m = /^(\d+(?:\.\d+)?)(%)?$/.exec(t);
    if (!m) return;
    const [, n, pct] = m;
    let unit: string | undefined, scale = "";
    if (pct || list[i + 1] === "%") unit = "%";
    else {
      if (/^(?:19|20)\d\d$/.test(n!)) return;
      for (let k = i + 1; k < list.length && k <= i + 4; k++) {
        const next = list[k]!;
        if (/\d/.test(next)) break;
        if (MAGNITUDE.test(next)) scale = next.replace(/^millon$/, "millones").replace(/^miles$/, "mil");
        else if (!STOPWORDS.has(next)) {
          unit = next;
          break;
        }
      }
    }
    if (unit || scale) out.set(n!, [...(out.get(n!) ?? []), `${scale}|${unit ?? ""}`]);
  });
  return out;
}

/** The same number of something else: euros or dollars, millions or thousands, a percentage or points. */
function changedUnits(a: string, b: string): boolean {
  const ua = units(a), ub = units(b);
  const fits = (x: string, y: string) => {
    const [sx, nx] = x.split("|"), [sy, ny] = y.split("|");
    return (!sx || !sy || sx === sy) && (!nx || !ny || sameWord(nx, ny));
  };
  for (const [n, list] of ua) {
    const other = ub.get(n);
    if (other && !list.some((x) => other.some((y) => fits(x, y)))) return true;
  }
  return false;
}

/** Verbs that report words, in the forms a claim uses: "dijo", "ha dicho", "afirma", "aseguraba", "llamaron". */
const SAY = String.raw`(?:(?:ha|han|habia|habian) (?:dicho|afirmado|asegurado|declarado|sostenido|explicado|senalado|comentado|mencionado|indicado|recordado|admitido|reconocido|anunciado|prometido|negado|llamado)`
  + String.raw`|dijo|dijeron|dice|dicen|decia|decian|(?:afirm|asegur|declar|explic|senal|coment|mencion|indic|anunci|llam)(?:o|aron|a|an|aba|aban)|sostuvo|sostuvieron|sostiene|sostienen`
  + String.raw`|recordo|recuerda|admitio|admite|reconocio|reconoce|prometio|promete|nego|negaron|niega|niegan)`;
/** "X dijo [en el Congreso] que…", "X llamó garrapatas a…": who said it, and that it was said. */
const REPORTED = new RegExp(String.raw`^(?:(.{1,80}?) )??(?:se |les? |nos )?(?:${SAY}\b(?: (?!que\b)\S+){0,8}? que\b|(?:ha |han )?llam(?:o|aron|a|an|ado|aba|aban) \S+(?: \S+)? (?:a|al)\b)`);

/** Who a claim says said something ("" when it does not name them), or undefined when it is not about somebody's words. */
export function reportedAuthor(claim: string): string | undefined {
  const m = REPORTED.exec(normalize(claim));
  const author = m?.[1] ?? "";
  // "Había un presupuesto que decía que…", "cuando el Gobierno dice que…": the words are not what is claimed.
  return m && !/\b(?:que|cuando|si|donde|quien|aunque|como|mientras|porque)\b/.test(author) ? author : undefined;
}

/** That somebody said it is one fact and what they said is another; so is the same thing said by two people. */
function otherStatement(a: string, b: string): boolean {
  const x = reportedAuthor(a), y = reportedAuthor(b);
  if (x === undefined || y === undefined) return x !== y;
  const left = contentTokens(x), right = contentTokens(y);
  return left.size > 0 && right.size > 0 && ![...left].some((w) => [...right].some((o) => sameWord(w, o)));
}

/** "Votó a favor" and "votó en contra" differ in words every other comparison ignores. */
function oppositeStance(a: string, b: string): boolean {
  const FOR = /\ba favor\b/, AGAINST = /\ben contra\b/;
  const x = normalize(a), y = normalize(b);
  return (FOR.test(x) && AGAINST.test(y) && !FOR.test(y)) || (AGAINST.test(x) && FOR.test(y) && !FOR.test(x));
}

/**
 * Whether two claims state different facts, so one cannot take the other's verdict: changed negation, direction,
 * figures, months, names or units (conflictingDetails and changedUnits) and, unless `swaps` is 0, a changed subject,
 * subgroup, place or quantifier (changedWording). A detector that already judged two claims the same allows 1 swapped
 * word; 0 is for two quotes of the same speech, where one misheard word must not split a card.
 */
export function differentFacts(a: string, b: string, swaps = 2): boolean {
  if (conflictingDetails(a, b) || changedUnits(a, b) || oppositeDirection(words(a), words(b))) return true;
  // "Alguien robó dinero" must not pass its verdict to whoever is named next.
  if (otherStatement(a, b) || oppositeStance(a, b) || anonymousSubject(a) !== anonymousSubject(b)) return true;
  return swaps > 0 && normalize(a) !== normalize(b) && changedWording(a, b, swaps);
}

/** A combined claim in its parts: "comprar es un 76 % más caro", "alquilar un 45 %". Commas inside numbers stay. */
function clauses(s: string): string[] {
  return s
    .split(/[;:]\s*|,\s+|\s+(?:y|e|mientras(?: que)?|pero|aunque|frente a)\s+(?!medio\b|(?:un|uno|una|dos|tres|cuatro|cinco|seis|siete|ocho|nueve)\b)/i)
    .map((c) => c?.trim())
    .filter((c): c is string => !!c);
}

/** The part of a combined claim that carries a figure, with the parts that carry none (the shared place or time). */
function clauseOf(claim: string, figure: string): string {
  const parts = clauses(claim);
  const own = parts.find((p) => figures(p).includes(figure));
  if (!own) return claim;
  return [own, ...parts.filter((p) => p !== own && numbersIn(p).length === 0)].join(", ");
}

/** The stretch of a quote around a number, so "subió aquí mientras bajaba allí" is read one part at a time. */
function quoteAround(quote: string, figure: string): string {
  const n = numbersIn(figure)[0]!;
  return clauses(quote).find((p) => numbersIn(p).includes(n)) ?? quote;
}

/** Share of a clause's words that the earlier claim also has. */
function overlap(clause: string, earlier: string): number {
  const mine = words(clause).filter((w) => w.content);
  const theirs = words(earlier).filter((w) => w.content);
  if (!mine.length) return 0;
  return mine.filter((w) => theirs.some((o) => sameWord(w.key, o.key))).length / mine.length;
}

/**
 * A claim that only restates figures already detected, one or several at once ("comprar es un 76 % más caro y
 * alquilar un 45 %" after both were heard), repeats the earliest of those claims. Each figure is read in its own part
 * of the claim, which must state the same fact as the earlier claim (differentFacts) and share most of its words with
 * it; every other number in the claim ("11 veces más", a year) must also have been heard in those claims.
 */
export function coveringClaim<T extends { claim: string; quote: string }>(claim: string, quote: string, earlier: T[]): T | undefined {
  const own = figures(claim);
  // A figure must identify a unique clause. Otherwise a new fact ("46 heridos") could be
  // mistaken for the first occurrence of the same figure ("46 muertos").
  if (!own.length || new Set(own).size !== own.length) return undefined;
  const mine = stems(claim);
  // One part of "X dijo que A y B" reads like the plain fact B, so the whole claims are compared first.
  earlier = earlier.filter((e) => !otherStatement(claim, e.claim));
  const used: T[] = [];
  for (const f of own) {
    const clause = clauseOf(claim, f);
    const said = quoteAround(quote, f);
    const by = earlier.find((e) => {
      const previous = figures(e.claim);
      if (!previous.includes(f) || previous.indexOf(f) !== previous.lastIndexOf(f)) return false;
      const part = previous.length > 1 ? clauseOf(e.claim, f) : e.claim;
      if (differentFacts(clause, part)) return false;
      const heard = quoteAround(e.quote, f);
      if (oppositeQuotes(said, heard)) return false;
      let common = 0;
      for (const s of stems(part)) if (mine.has(s)) common++;
      return common >= 2 && overlap(clause, part) >= 0.5;
    });
    if (!by) return undefined;
    used.push(by);
  }
  const heard = new Set(used.flatMap((e) => numbersIn(e.claim)));
  if (!numbersIn(claim).every((n) => heard.has(n))) return undefined;
  return used[0];
}

/** Similar wording alone is not sufficient if a fact has changed. */
export function isSameClaim(a: string, b: string, sameQuote = false): boolean {
  const j = jaccard(contentTokens(a), contentTokens(b));
  if (j < (sameQuote ? 0.3 : 0.4) || differentFacts(a, b, sameQuote ? 0 : 2)) return false;
  if (j >= 0.6 || sameQuote) return true;
  const na = numbersIn(a);
  return na.length > 0 && na.join("|") === numbersIn(b).join("|");
}

/**
 * Subjects that name nobody: the one speaking or "alguien". Not a group or a case that can be checked: "los hablantes
 * de catalán", "los entrevistados por el CIS", "alguien que ha cotizado 37 años".
 */
const NOBODY = /^(?:(?:(?:el|la|un|una|otro|otra) )?(?:hablante(?! (?:de|nativ))|interlocutora?|locutora?|entrevistad[oa](?! por))|la persona que habla|alguien(?! (?:que|con|sin|de)\b)|yo)\b/;

/** Whether a claim starts with a subject that names nobody. "La llamada" is a common noun; "LLAMADA" is a side of a call. */
export function anonymousSubject(claim: string): boolean {
  return NOBODY.test(normalize(claim)) || /^\W*LLAMADA\b/.test(claim);
}

/** Somebody or something left open: "a alguien", "de una persona". */
const OPEN = /\b(a|de|con|contra|por|para|sobre) (?:alguien|una persona|alguna persona|algunas personas|unas personas|otra persona|un colectivo|un grupo de personas)(?= |$)/;
const SAYING = new RegExp(`^(?:${SAY}|dicho|decir|llamado|llamar|son|eran)$`);
const DENIES = /\b(?:neg(?:o|aron|ado|aba|aban)|nieg(?:a|an)|desmin\w+|desmient\w+)\b/;

/**
 * The same idea said again seconds later, with no figure to compare: "llamó garrapatas a alguien" and "llamó
 * garrapatas a los maestros". Only one claim may say more than the other, and only where the other leaves it open
 * ("a alguien", or who did it); two claims that each have something of their own are two facts. `later` never
 * brings a name or a subject the earlier card lacks, because the card keeps its text and its verdict.
 */
export function isNearRepeat(earlier: string, later: string): boolean {
  if (numbersIn(earlier).length || numbersIn(later).length) return false;
  if (anonymousSubject(earlier) && !anonymousSubject(later)) return false;
  // The capital of the first word says nothing about it being a name.
  const plain = (s: string) => s.trim().replace(/^\p{Lu}/u, (c) => c.toLowerCase());
  const a = plain(earlier), b = plain(later);
  if (conflictingDetails(a, b) || otherStatement(a, b) || oppositeStance(a, b)) return false;
  if (DENIES.test(normalize(a)) !== DENIES.test(normalize(b))) return false;
  const read = (s: string) => {
    const text = s.replace(/\s+/g, " ");
    const open = OPEN.test(normalize(text));
    const anonymous = anonymousSubject(text);
    const bare = normalize(text).replace(OPEN, "$1").replace(NOBODY, "");
    const proper = names(text);
    const list = words(bare).map((w) => ({ ...w, name: proper.has(w.key), content: w.content && !SAYING.test(w.key) }));
    return { open, anonymous, list };
  };
  const x = read(a), y = read(b);
  if (oppositeDirection(x.list, y.list)) return false;
  const missing = (mine: Word[], other: Word[]) =>
    mine.flatMap((w, i) => (w.content && !other.some((o) => o.content && sameWord(w.key, o.key)) ? [i] : []));
  const onlyEarlier = missing(x.list, y.list), onlyLater = missing(y.list, x.list);
  const shared = y.list.filter((w) => w.content).length - onlyLater.length;
  const bothSay = reportedAuthor(a) !== undefined && reportedAuthor(b) !== undefined;
  if (shared < (bothSay && (x.open || y.open) ? 1 : 2)) return false;
  if (onlyEarlier.length && onlyLater.length) return false;

  /** The words fill the gap the other claim leaves open: "a los maestros". */
  const fillsGap = (list: Word[], at: number[]) => {
    if (!at.length) return true;
    const first = at[0]!;
    const before = ARTICLE.test(list[first - 1]?.key ?? "") ? list[first - 2] : list[first - 1];
    return at.length <= 2 && at.at(-1)! - first < 2 && /^(?:a|al|de|del|con|contra|por|para|sobre)$/.test(before?.key ?? "");
  };
  if (onlyLater.length) return x.open && !onlyLater.some((i) => y.list[i]!.name) && fillsGap(y.list, onlyLater);
  if (!onlyEarlier.length) return true;
  if (y.open && fillsGap(x.list, onlyEarlier)) return true;
  // The later one only leaves out who did it. A place or a time in front is not who.
  const firstShared = x.list.findIndex((w, i) => w.content && !onlyEarlier.includes(i));
  return onlyEarlier.every((i) => i < firstShared)
    && !x.list.slice(0, firstShared).some((w) => PREPOSITION.test(w.key));
}

/** A provisional sentence needs punctuation and two following words before it is safe to read. */
export function completedInterimText(text: string): string {
  const last = [...text.matchAll(/[.!?]+(?=\s+(?:\S+\s+){1}\S+)/g)].at(-1);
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
export function couldBeSameClaim(a: string, b: string, sameQuote = false): boolean {
  return jaccard(contentTokens(a), contentTokens(b)) >= 0.2 && !differentFacts(a, b, sameQuote ? 0 : 1);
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
