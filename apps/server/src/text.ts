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

// El primer término puede ir incluso entre «más» y «que»: «se trabaja más en España que en Alemania».
const COMPARISON = /\b(?:(mas|menos|mayor|menor|mejor|peor|antes|despues)\b(.*?) que|(?:por (delante|detras)|(antes|despues)) del?|(supera|gana) al?) (.+)$/;
const INVERSE: Record<string, string> = { mas: "menos", mayor: "menor", mejor: "peor", antes: "despues", delante: "detras" };

function comparison(text: string) {
  const m = COMPARISON.exec(text);
  if (!m) return undefined;
  const [, degree, middle = "", position, time, verb, right] = m;
  // No descartes términos cortos como «té» o las letras que identifican un tren.
  const terms = (s: string) => new Set(s.split(" ").filter((w) => w && !ARTICLE.test(w) && !/^(?:de|del|en|al)$/.test(w)));
  const before = text.slice(0, m.index);
  const word = (degree ?? position ?? time ?? verb)!;
  // Solo al cotejar el resto de la frase: «más caro» puede pasar a «menos cara» al cambiar el sujeto.
  const rest = () => terms(before + middle.replace(/^ (\p{L}{3,})[oa]$/u, "$1") + " " + right);
  return { word, left: terms(before + middle), right: terms(right!), rest };
}

/** «A más que B» se contradice al cambiar los términos o el sentido. Cambiar ambos puede decir lo mismo. */
function comparisonChange(a: string, b: string) {
  const x = comparison(a);
  if (!x) return;
  const y = comparison(b);
  if (!y) return;
  // Busca un término que cruce en cada sentido. «Tren» o «en 2025» pueden repetirse a ambos lados.
  const crosses = (from: typeof x, to: typeof x) =>
    [...from.right].some((w) => !from.left.has(w) && to.left.has(w) && !to.right.has(w));
  const turnedAround = crosses(x, y) && crosses(y, x);
  const inverse = INVERSE[x.word] === y.word || INVERSE[y.word] === x.word;
  if (turnedAround !== inverse) return "opposite";
  if (!inverse) return;
  // Un 20 % más y un 20 % menos usan bases distintas. Exige además que se compare la misma cosa.
  return !/%|\bpor ciento\b/.test(a + " " + b) && jaccard(x.rest(), y.rest()) === 1 ? "equivalent" : "different";
}

/** «Aquí más horas que allí» y «allí cada hora rinde más que aquí» hablan a favor de lados distintos. */
export function speaksForTheOther(position: string, extra: string): boolean {
  const x = normalize(position), y = normalize(extra);
  const terms = contentTokens(position);
  return comparisonChange(x, y) === "opposite" && [...comparison(y)!.right].every((w) => terms.has(w));
}

/** A repeat hint cannot make a changed fact inherit an earlier verdict. Check both
 * the normalized claims and the words actually heard, since a rewrite may lose a negation. */
export function conflictingDetails(a: string, b: string): boolean {
  const x = normalize(a), y = normalize(b);
  if (x === y) return false;
  const change = comparisonChange(x, y);
  if (change === "opposite" || change === "different") return true;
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
export function sameWord(a: string, b: string): boolean {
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

/** Even a verbatim detector rewrite may have lost a spoken denial or reversed a trend or comparison. */
export function oppositeQuotes(a: string, b: string): boolean {
  return negative(a) !== negative(b) || oppositeDirection(words(a), words(b))
    || comparisonChange(normalize(a), normalize(b)) === "opposite";
}

/** Positions of the content words that occur only in the first claim. */
function unsharedWords(list: Word[], other: Word[]): number[] {
  return list.flatMap((w, i) => w.content && !other.some((o) => o.content && sameWord(w.key, o.key)) ? [i] : []);
}

/** The word before a noun, skipping its article ("con la izquierda", "con Lula"). */
function beforeNoun(list: Word[], i: number): string {
  const before = list[i - 1]?.key ?? "";
  return ARTICLE.test(before) ? list[i - 2]?.key ?? "" : before;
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
  const ua = unsharedWords(wa, wb), ub = unsharedWords(wb, wa);
  const sa = ua.filter((i) => !wa[i]!.name).length, sb = ub.filter((i) => !wb[i]!.name).length;
  if (sa && sb) return sa <= swaps && sb <= swaps;
  if (ua.length && ub.length) return false;
  const [extra, list, other] = ua.length ? [ua, wa, wb] : [ub, wb, wa];
  const shared = (w: Word | undefined) => !!w?.content && other.some((o) => o.content && sameWord(w.key, o.key));
  return extra.some((i) => shared(list[i - 1]) || (list[i]!.name && PREPOSITION.test(beforeNoun(list, i))));
}

/** Nouns that only introduce the matter: in "la situación de la economía" and "la tasa de paro" it comes after them. */
const CARRIER = /^(?:situacion|estado|tema|cuestion|problema|asunto|caso|numero|cifra|cantidad|total|nivel|tasa|indice|conjunto)(?:e?s)?$/;
/** Acronyms everybody also says in words, beyond the initials ("PIB", "producto interior bruto"). */
const SPOKEN_ACRONYM: Record<string, RegExp> = { smi: /\bsalario minimo\b/, ipc: /\binflacion\b/ };

/** What a claim talks about: its nouns with an article and no preposition in front, and what each noun is "de". */
function topics(s: string): { heads: Word[]; of: Map<string, Word> } {
  const list = words(s);
  const caps = s === s.toUpperCase() ? [] : (s.match(/(?<!\p{L})\p{Lu}{2,6}(?!\p{L})/gu) ?? []).map(normalize);
  // "De Madrid" is a place, left to conflictingDetails; "el Ibex" and "del IVA" are matters like "la inflación".
  const matter = (w: Word | undefined) => !!w && w.content && (!w.name || caps.includes(w.key));
  const complement = (i: number) => {
    if (!/^(?:de|del)$/.test(list[i + 1]?.key ?? "")) return undefined;
    return ARTICLE.test(list[i + 2]?.key ?? "") ? i + 3 : i + 2;
  };
  const heads: Word[] = [];
  const of = new Map<string, Word>();
  list.forEach((w, i) => {
    const c = w.content ? complement(i) : undefined;
    if (c !== undefined && matter(list[c])) of.set(w.key, list[c]!);
    if (!ARTICLE.test(w.key) || /^(?:en|de|desde|a|para|hacia|por|con|contra|segun|sobre|tras|durante|hasta|sin|entre|ante)$/.test(list[i - 1]?.key ?? "")) return;
    let head = i + 1;
    if (CARRIER.test(list[head]?.key ?? "")) head = complement(head) ?? head + 1;
    if (list[head]?.content) heads.push(list[head]!);
  });
  return { heads, of };
}

/**
 * Two parallel claims about different matters: "la economía empeoró desde 2020" and "la situación de la sanidad pública
 * empeoró desde 2020". However many words each matter takes and whatever else they share, one is not a rewording of the
 * other. With `quote`, the words both were taken from, only matters named in it count: another noun is wording that drifted.
 */
export function separateTopics(a: string, b: string, quote?: string): boolean {
  const wa = words(a), wb = words(b);
  const heard = quote === undefined ? undefined : words(quote);
  const own = (w: Word, other: Word[], text: string) => {
    if (other.some((o) => o.content && sameWord(w.key, o.key))) return false;
    if (heard && !heard.some((o) => o.content && sameWord(w.key, o.key))) return false;
    if (!w.name) return true;
    const initials = normalize(text).split(" ").filter((t) => !STOPWORDS.has(t)).map((t) => t[0]).join("");
    return !initials.includes(w.key) && !SPOKEN_ACRONYM[w.key]?.test(normalize(text));
  };
  const x = topics(a), y = topics(b);
  const mine = x.heads.filter((w) => own(w, wb, b)), theirs = y.heads.filter((w) => own(w, wa, a));
  if (mine.length && theirs.length) return true;
  // "El precio de la luz" and "el precio del alquiler de vivienda".
  return [...x.of].some(([noun, w]) => own(w, wb, b)
    && [...y.of].some(([other, o]) => sameWord(noun, other) && own(o, wa, a)));
}

/** `later` repeats `earlier` and adds one more matter to it: "la economía empeoró" and "la economía y la sanidad empeoraron". */
export function addsTopic(earlier: string, later: string): boolean {
  const before = words(earlier), list = words(later);
  return list.some((w, i) => w.content && ARTICLE.test(list[i - 1]?.key ?? "") && /^(?:y|e|ni)$/.test(list[i - 2]?.key ?? "")
    && !before.some((o) => o.content && sameWord(w.key, o.key)));
}

const PLURAL_ARTICLE = /^(?:los|las)$/;
const COLLECTIVE = /^(?:izquierda|derecha|oposicion|banca|prensa|industria|competencia|gente|juventud|sur|norte)$/;
const SETTING = /^(?:con|en|bajo|durante|desde)$/;

/** "Las plataformas", "los móviles chinos", "la izquierda". */
function isGroup(list: Word[], i: number): boolean {
  return COLLECTIVE.test(list[i]!.key) || PLURAL_ARTICLE.test(list[i - 1]?.key ?? "")
    || (!!list[i - 1]?.content && PLURAL_ARTICLE.test(list[i - 2]?.key ?? ""));
}

/**
 * A name replaces a common noun ("Netflix" for "las plataformas"). Across readings we also require a group
 * in the same position, since "el presidente" and "Sánchez" can refer to the same person.
 */
export function ruleAndCase(a: string, b: string, strict = false): boolean {
  const read = (list: Word[], other: Word[]) => {
    const own = new Set(unsharedWords(list, other));
    // The start and end of a claim also count as shared neighbors.
    const neighbor = (i: number, step: number) => {
      for (let j = i + step; list[j]; j += step) {
        if (list[j]!.content && !own.has(j)) return list[j]!.key;
      }
      return "";
    };
    return [...own].map((i) => ({
      name: list[i]!.name, first: i === 0, group: isGroup(list, i), prep: beforeNoun(list, i),
      left: neighbor(i, -1), right: neighbor(i, 1),
    }));
  };
  const wa = words(a), wb = words(b);
  const x = read(wa, wb), y = read(wb, wa);
  const pair = (rule: typeof x, example: typeof x) => {
    const nouns = rule.filter((w) => !w.name);
    // An initial capital alone is weak evidence unless the other claim puts its subject first too.
    const leads = nouns.some((w) => !w.left);
    const names = example.filter((w) => w.name && (!w.first || leads));
    if (!strict) return nouns.length > 0 && names.length > 0;
    return nouns.some((w) => w.group && names.some((n) =>
      sameWord(w.left, n.left) || sameWord(w.right, n.right) || (SETTING.test(w.prep) && w.prep === n.prep)));
  };
  return pair(x, y) || pair(y, x);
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
 * figures, months, names or units (conflictingDetails and changedUnits) and, unless `swaps` is 0, another matter
 * (separateTopics) or a changed subject, subgroup, place or quantifier (changedWording). A detector that already judged two claims the same allows 1 swapped
 * word; 0 is for two quotes of the same speech, where one misheard word must not split a card.
 */
export function differentFacts(a: string, b: string, swaps = 2): boolean {
  if (conflictingDetails(a, b) || changedUnits(a, b) || oppositeDirection(words(a), words(b))) return true;
  // "Alguien robó dinero" must not pass its verdict to whoever is named next.
  if (otherStatement(a, b) || oppositeStance(a, b) || anonymousSubject(a) !== anonymousSubject(b)) return true;
  const x = normalize(a), y = normalize(b);
  return swaps > 0 && x !== y && comparisonChange(x, y) !== "equivalent" && (separateTopics(a, b) || changedWording(a, b, swaps));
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

function claimSimilarity(a: string, b: string): number {
  return comparisonChange(normalize(a), normalize(b)) === "equivalent" ? 1 : jaccard(contentTokens(a), contentTokens(b));
}

/** Similar wording alone is not sufficient if a fact has changed. */
export function isSameClaim(a: string, b: string, sameQuote = false): boolean {
  const j = claimSimilarity(a, b);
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
  const onlyEarlier = unsharedWords(x.list, y.list), onlyLater = unsharedWords(y.list, x.list);
  const shared = y.list.filter((w) => w.content).length - onlyLater.length;
  const bothSay = reportedAuthor(a) !== undefined && reportedAuthor(b) !== undefined;
  if (shared < (bothSay && (x.open || y.open) ? 1 : 2)) return false;
  if (onlyEarlier.length && onlyLater.length) return false;

  /** The words fill the gap the other claim leaves open: "a los maestros". */
  const fillsGap = (list: Word[], at: number[]) => {
    if (!at.length) return true;
    const first = at[0]!;
    return at.length <= 2 && at.at(-1)! - first < 2 && /^(?:a|al|de|del|con|contra|por|para|sobre)$/.test(beforeNoun(list, first));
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

/** A short piece that leans on the previous sentence: an answer, a correction or a figure on its own. */
const LEANS = /^[¿¡"«]*(?:no|sí|perd[oó]na?|disculpa|digo|quiero decir|mejor dicho|corrijo|rectifico)[,. ]|^(?:un|una|en|de|del|y|e|o|pero|\d\S*)\s/iu;

/**
 * Splits transcript text into sentences for per-sentence classification. Fillers under 12 characters ("¿no?", "Vale.")
 * and pieces under `min` that lean on their neighbour ("No, en abril.", "¿Cuánto? Un tres por ciento.") are glued; two
 * short statements in a row ("El paro bajó. La inflación subió.") stay apart. Very long run-ons are cut at a comma.
 */
export function splitSentences(text: string, min = 35, max = 320): string[] {
  const raw = text.replace(/\s+/g, " ").trim().split(/(?<=[.!?…])\s+(?=[¿¡"«]?\p{Lu}|\d|[¿¡])/u);
  const out: string[] = [];
  for (const piece of raw) {
    const s = piece.trim();
    if (!s) continue;
    const prev = out.length - 1;
    const filler = Math.min(12, min);
    const glued = prev >= 0 && (s.length < filler || (s.length < min && LEANS.test(s))
      || out[prev]!.length < filler || (out[prev]!.length < min && out[prev]!.endsWith("?")));
    if (glued) out[prev] += " " + s;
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
  return claimSimilarity(a, b) >= 0.2 && !differentFacts(a, b, sameQuote ? 0 : 1);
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

// ------------------------------------------------------------------ figures, as anybody may say them

const HUNDREDS = ["doscient", "trescient", "cuatrocient", "quinient", "seiscient", "setecient", "ochocient", "novecient"];
const SPOKEN: Record<string, number> = {
  ...NUMBER_WORDS, un: 1, uno: 1, una: 1, ciento: 100,
  ...Object.fromEntries(HUNDREDS.flatMap((w, i) => [[w + "os", (i + 2) * 100], [w + "as", (i + 2) * 100]])),
};

/** "Entre todas" marks a total, but "entre todas las ciudades" introduces a comparison. */
const TOGETHER = /\b(?:entre (?:tod[oa]s(?! (?:l[oa]s|es[oa]s|est[oa]s|nuestr[oa]s|sus)\b)|amb[oa]s|l[oa]s (?:[2-9]|10)\b(?! y))|junt[oa]s|en total|en conjunto|sumad[oa]s|suman|sumaron|sumaban)\b/;

/**
 * "Los bancos grandes, como Santander y BBVA, ganaron juntos 20.000 millones" gives no individual earnings.
 * For each repeated total keep the claim that covers most of the sentence, taking the first on ties.
 */
export function dropSharedSum<T extends { claim: string }>(found: T[], sentence: string): T[] {
  if (found.length < 2 || !TOGETHER.test(normalize(sentence))) return found;
  const said = [...contentTokens(sentence)];
  const candidates = found.map((item) => ({
    item, total: spokenNumbers(item.claim).sort().join("|"),
    coverage: [...contentTokens(item.claim)].filter((w) => said.some((o) => sameWord(w, o))).length,
  }));
  const best = new Map<string, typeof candidates[number]>();
  for (const c of candidates) {
    const previous = best.get(c.total);
    if (!previous || c.coverage > previous.coverage) best.set(c.total, c);
  }
  return candidates.filter((c) => !c.total || best.get(c.total) === c).map((c) => c.item);
}

const DETERMINER = /^(?:el|la|los|las|un|una|unos|unas|est[oa]s|es[oa]s|aquell[oa]s|otr[oa]s|much[oa]s|algun[oa]s|tod[oa]s|vari[oa]s|poc[oa]s|nuestr[oa]s|sus|mis|\d+)$/;

/** "Futbolistas como Iniesta" only supports a claim about Iniesta. Keep the group if no case survived. */
export function dropBareGroup<T extends { claim: string }>(found: T[], sentence: string): T[] {
  if (found.length < 2) return found;
  const raw = sentence.split(/\s+/), list = raw.map(normalize);
  if (!list.includes("como")) return found;
  const claims = found.map(({ claim }) => new Set(normalize(claim).split(" ")));
  const bare = list.flatMap((word, i) => {
    if (word !== "como") return [];
    let j = i + 1;
    while (/^(?:en|con|el|la|los|las)$/.test(list[j] ?? "")) j++;
    const name = list[j];
    if (!name || !/^\p{Lu}/u.test(raw[j]!) || !claims.some((c) => c.has(name))) return [];

    // Look back up to three words without crossing punctuation or a determiner.
    const group: string[] = [];
    for (let k = i - 1; k >= Math.max(0, i - 3) && !/[,.;:?!]$/.test(raw[k]!); k--) {
      const w = list[k]!;
      if (DETERMINER.test(w)) return [];
      if (w.endsWith("s")) group.push(w);
    }
    return [{ group, name }];
  });
  if (!bare.length) return found;
  return found.filter(({ claim }, i) => {
    const [subject = ""] = contentTokens(claim);
    return !bare.some(({ group, name }) => !claims[i]!.has(name) && group.some((w) => sameWord(subject, w)));
  });
}

/**
 * Every amount in a text as a number, in words, digits or both: "mil ciento ochenta y cuatro", "1.184", "3,5 millones".
 * numbersIn compares two transcriptions; this one answers whether a figure was said at all.
 */
export function spokenNumbers(s: string): number[] {
  const text = stripAccents(s.toLowerCase())
    .replace(/\b[1-9]\d{0,2}(?:\.\d{3})+\b/g, (n) => n.replaceAll(".", ""))
    .replace(/\b(\d+),(\d+)\b/g, "$1.$2");
  const out: number[] = [];
  let millions = 0, thousands = 0, scale = 1;
  let group: number | undefined;
  let open = false, inWords = false;
  const flush = () => {
    if (open) out.push(Math.round((millions + thousands + (group ?? 0)) * 1e4) / 1e4);
    millions = thousands = 0;
    scale = 1;
    group = undefined;
    open = inWords = false;
  };
  const tokens = text.match(/[\p{L}\p{N}]+(?:\.\d+)?|[^\s\p{L}\p{N}]/gu) ?? [];
  tokens.forEach((t, i) => {
    const word = SPOKEN[t];
    const n = word ?? (/^\d+(?:\.\d+)?$/.test(t) ? Number(t) : undefined);
    if (n !== undefined) {
      // «6 millones 27.000»: what follows a scale fills it.
      const joins = group === undefined ? n < (millions && !thousands ? scale : 1000)
        : word !== undefined && inWords && (group % 100 === 0 ? n < 100 : group % 10 === 0 && n < 10 && tokens[i - 1] === "y");
      if (open && !joins) flush();
      group = (group ?? 0) + n;
      open = true;
      inWords = word !== undefined;
    } else if (t === "mil") {
      if (thousands) flush();
      thousands = (group ?? 1) * 1000;
      group = undefined;
      scale = 1000;
      open = true;
    } else if (/^(?:millon|millones|billon|billones)$/.test(t)) {
      scale = t.startsWith("b") ? 1e12 : 1e6;
      millions += (thousands + (group ?? (thousands ? 0 : 1))) * scale;
      thousands = 0;
      group = undefined;
      open = true;
    } else if (open && /^medi[oa]$/.test(t) && tokens[i - 1] === "y") {
      group = (group ?? 0) + 0.5 * scale;
      flush();
    } else if (t !== "y") flush();
  });
  flush();
  return out;
}

// ------------------------------------------------------------------ Catalan, Galician and Basque

const wordsOf = (list: string, flags = "iu") => new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${list})(?![\p{L}\p{N}])`, flags);

/** One is enough: Spanish has none of these words, and the accents count («és», «què»). */
const NOT_SPANISH = [
  wordsOf(String.raw`és|amb|dels|aquest(?:a|s|es)?|aquell(?:s|es)?|això|allò|què|perquè|també|són|molt(?:a|s|es)?|segona|basc|basques|quants|quantes|tenen|hi ha|des del|\p{L}{3,}cions|milions|milió`),
  wordsOf(String.raw`é|foi|ao|aos|unha|unhas|dunha|nunha|máis|moi|tamén|teñen|xente|isto|dixo|cando|súa|foron|tiveron|fixeron|gañaron|\p{L}{3,}dade|\p{L}+óns|xaneiro|febreiro|xuño|xullo|setembro|outubro|novembro|decembro`),
  wordsOf(String.raw`dago|daude|dira|diren|ditu|dituzte|dute|duten|zuen|zuten|zituen|zituzten|ziren|zegoen|dut|ditugu|nuen|jaio|baino|\d+(?:e?an|e?koa?|e?tik|ren)|\d+era(?<=%\s?\d+era)`),
  // In lower case only: «Més Madrid», «Els Joglars» and «Guangzhou» are names.
  wordsOf(String.raw`més|[Ee]ls(?= \p{Ll})|\p{Ll}{3,}(?:ou|eu|iu)|\p{Ll}{2,}[ií]ron`, "u"),
];
/** Two different ones are needed: Spanish has them too, in names or with another meaning. */
const HARDLY_SPANISH = [
  wordsOf(String.raw`[Tt]é|[Tt]en|da(?=\s*(?:[.,;!?]|$)|\s\p{Lu})`, "u"), wordsOf("non"), wordsOf("na"), wordsOf("coa"), wordsOf("uns"),
  wordsOf(String.raw`(?:va|van) \p{L}+(?:ar|er|ir|re)`), wordsOf(String.raw`\p{L}+ació`), /(?<![\p{L}\p{N}])[dln]['’](?=\p{L})/iu,
  /(?:^|[.!?]\s+)(?:O (?!(?:sea|da|té|ten|van?)\s)(?=\p{L})|(?:Os|Els) (?=\p{Lu}))/u,
  wordsOf("ez"), wordsOf("zen"), wordsOf("du"), wordsOf("igo"), wordsOf("eta", "u"),
  wordsOf(String.raw`\p{L}{4,}(?:ak|ek)`), wordsOf(String.raw`\p{L}{4,}[aeiou]ko`), wordsOf(String.raw`\p{Lu}{2,}(?:n|k|a|ak|ek|ko|ren|ri|tik)`, "u"),
];

/** Whether a text heard in Spain looks Catalan, Galician or Basque. In doubt it is Spanish. */
export function otherLanguageOfSpain(text: string): boolean {
  return NOT_SPANISH.some((r) => r.test(text)) || HARDLY_SPANISH.filter((r) => r.test(text)).length >= 2;
}

// ------------------------------------------------------------------ references left open

const DEMONSTRATIVE = String.raw`(?:es[ea]s?|es[oa]s|est[ea]|est[oa]s|aquel|aquell[oa]s?)`;
/** "Eso subió…", "Allí el paro…", "En aquel año…": the claim opens with something only the conversation explains. */
const OPENS_WITH_REFERENCE = new RegExp(String.raw`^(?:(?:en|de|con|por|para|a|segun|desde|hasta|durante) )?(?:eso|esto|aquello|alli|alla|ahi|(?:es[ea]|es[oa]s|aquel|aquell[oa]s?) (?!que\b|de\b)\p{L}+\b(?! (?:de|del|que)\b))(?= |$)`, "u");
const ANYWHERE_REFERENCE: { pattern: RegExp; resolvedBy: RegExp }[] = [
  {
    pattern: new RegExp(String.raw`\b${DEMONSTRATIVE} (?:ley|norma|decreto|reforma|medida|sentencia|articulo|impuesto|acuerdo|informe|estudio)(?:es|s)?\b(?! (?:de|del)\b)`),
    resolvedBy: /\b(?:ley|norma|decreto|reforma|medida|sentencia|articulo|impuesto|acuerdo|informe|estudio)(?:es|s)?\b/,
  },
  // «este año» is not one: today's date explains it.
  { pattern: /\b(?:ese|aquel|esos|aquellos) (?:ano|mes|dia|verano|invierno|siglo)s?\b|\b(?:esa|aquella) (?:epoca|decada|semana|fecha)\b/, resolvedBy: /\d|\b(?:cuando|durante|tras|desde)\b/ },
];
/** "El alquiler cuesta el doble": than what? */
const BARE_MULTIPLE = /\b(?:el (?:doble|triple|cuadruple)|la mitad)\b(?! (?:de|del|que|mas|menos)\b)/;
/** "La inmigración lo mismo", "El turismo también", "En Francia pasó igual": the predicate is in another sentence. */
const NO_PREDICATE = /^(?:en )?(?:(?:el|la|los|las) )?\p{L}+(?: (?:de|del|en)(?: (?:el|la|los|las))? \p{L}+)*(?: (?:pasa|paso|ocurre|ocurrio|sucede|sucedio|ha pasado|ha ocurrido))? (?:lo mismo|igual|tambien|tampoco)$/u;
const COMPARED = /\b(?:que|desde|respecto|frente|comparad[oa]s?|antes|hace|entre|ano|anos|mes|meses|siglo)\b|\d/;

/**
 * Whether a rewritten claim still leans on something said before. The detector is asked to resolve those references, so
 * one that is still there was not clear. Only wordings that cannot stand on their own count.
 */
export function openReference(claim: string): boolean {
  const c = normalize(claim);
  if (OPENS_WITH_REFERENCE.test(c) || NO_PREDICATE.test(c)) return true;
  for (const { pattern, resolvedBy } of ANYWHERE_REFERENCE) {
    const m = pattern.exec(c);
    if (m && !resolvedBy.test(c.slice(0, m.index))) return true;
  }
  return BARE_MULTIPLE.test(c) && !COMPARED.test(c);
}

// ------------------------------------------------------------------ corrections

/**
 * Ways of taking back one's own words. «Perdona» is said to somebody else and «perdón, pero…» starts an objection, so
 * neither is here; «pidió perdón» is a fact.
 */
const OWN_CORRECTION = [
  String.raw`(?<!\b(?:pid\p{L}*|ped\p{L}*|el|un|su|sin|de|al|con) )(?<!¿\s*)perdon\b(?!\s*\?)(?!\s*,?\s*(?:pero|que)\b)`,
  String.raw`mejor dicho\b`,
  String.raw`(?<!\b(?:no|que|eso|te|os|le|les) )(?:quiero|queria) decir\b`,
  String.raw`(?<!\bno )me (?:he equivocado|equivoque|he confundido|confundi)\b`,
  String.raw`(?<!\b(?:no|si|que) )(?:lo )?he dicho mal\b`,
  String.raw`(?<!\bno )(?:me )?(?:corrijo|rectifico)\b`,
  String.raw`(?<=[,.…]\s*)digo\b(?=\s*,|\s+\d|\s+en\b)(?!\s*,?\s*(?:que|yo)\b)`,
].join("|");
const EXPLICIT = new RegExp(String.raw`(?<![\p{L}\p{N}])(?:${OWN_CORRECTION})`, "gu");
/** «No, en 2019»: one's own correction or an answer to somebody else. The words alone do not tell. */
const BARE_NO = /(?:^|[.,;:…]\s*)(?:(?:que )?no|perdona|perdone|disculpa|disculpe)\s*,\s*(?:no\s*,\s*)?/gu;

/** The text between a marker and the corrected words must not say anything else. */
function nothingBetween(text: string): boolean {
  if (/[?¿!¡]/.test(text)) return false;
  const words = text.match(/[\p{L}\p{N}]+/gu)?.length ?? 0;
  return /[.…]/.test(text) ? words === 0 : words <= 3;
}

const folded = (s: string) => stripAccents(s.toLowerCase()).replace(/\s+/g, " ").trim();

/**
 * Whether `quote`, inside the `fresh` text of one voice, is said as a correction. "explicit": with words nobody uses to
 * contradict another person. "weak": with a «no, …» that could also be an answer.
 */
export function correctionMarker(fresh: string, quote: string): "explicit" | "weak" | undefined {
  const text = folded(fresh);
  const q = folded(quote).replace(/[.!?…]+$/, "");
  const at = q ? text.lastIndexOf(q) : -1;
  if (at < 0) return undefined;
  const end = at + q.length;
  const near = (pattern: RegExp) => [...text.matchAll(pattern)].some((m) => {
    const after = m.index + m[0].length;
    if (m.index < end && after > at) return true;
    return after <= at && nothingBetween(text.slice(after, at));
  });
  if (near(EXPLICIT) || /^\s*,?\s*perdon\s*(?:[.,;]|$)(?!\s*pero)/.test(text.slice(end))) return "explicit";
  return near(BARE_NO) ? "weak" : undefined;
}

/**
 * Whether the claim states what its own quote takes back: «bajó un 10, perdón, un 12 %» rewritten as a 10 %. Only when
 * the figures before and after the marker say so.
 */
export function statesWithdrawn(claim: string, quote: string): boolean {
  const q = folded(quote);
  const marker = [...q.matchAll(EXPLICIT)].at(-1);
  if (!marker) return false;
  const before = spokenNumbers(q.slice(0, marker.index)), after = spokenNumbers(q.slice(marker.index + marker[0].length));
  const own = spokenNumbers(claim).filter((n) => n !== 1);
  return after.some((n) => n !== 1) && own.some((n) => before.includes(n) && !after.includes(n)) && !own.some((n) => after.includes(n));
}

/**
 * Whether `later` is `earlier` with one fact changed: the same matter with another figure, date, name or direction.
 * `hinted` is for a pair the detector already linked. Two figures about different things are never a correction.
 */
export function changesOneFact(earlier: string, later: string, hinted = false): boolean {
  if (!differentFacts(earlier, later)) return false;
  // "Dijo que…" and what was said are two facts, not two versions of one.
  if (otherStatement(earlier, later)) return false;
  const a = names(earlier), b = names(later);
  const matter = (s: string, other: Set<string>, own: Set<string>) => new Set(
    [...stems(s.replace(/%|\bpor ciento\b/gi, " "))].filter((w) => !w.match(MONTH) && ![...own].some((n) => n.startsWith(w) && !other.has(n))),
  );
  const x = matter(earlier, b, a), y = matter(later, a, b);
  const shared = [...x].filter((w) => y.has(w)).length;
  if (!shared) return false;
  if (hinted) return jaccard(x, y) >= 0.34;
  // "El paro de Francia es del 7 %" and "el de Italia, del 6 %": with both changed, they are two facts.
  const figure = numbersIn(earlier).join() !== numbersIn(later).join();
  const name = [...a].some((n) => !b.has(n)) && [...b].some((n) => !a.has(n));
  return !(figure && name) && jaccard(x, y) >= 0.6;
}
