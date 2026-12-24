/**
 * The optional brief of a conversation: topic, participants and vocabulary. It comes from the network, lives in the
 * session's memory and reaches the models only as data. Pure functions.
 */
import { BRIEF_LIMITS, type BriefParticipant, type SessionBrief, type Speaker, type UiLocale } from "@fcl/shared";
import { normalize, otherLanguageOfSpain, sameWord, spokenNumbers } from "./text.ts";

/** One line of plain text: no control or invisible characters, no line breaks that could imitate a prompt section. */
export function cleanText(value: unknown, max: number): string {
  if (typeof value !== "string") return "";
  const line = value.slice(0, max * 4).replace(/[\p{C}\p{Zl}\p{Zp}\s]+/gu, " ").trim();
  return [...line].slice(0, max).join("").trim();
}

/** A list of short terms, cut to `max` terms, without empty or repeated ones. */
export function cleanTerms(value: unknown, max: number = BRIEF_LIMITS.vocabulary): string[] {
  if (!Array.isArray(value)) return [];
  const terms = value.slice(0, max * 4).map((t) => cleanText(t, BRIEF_LIMITS.term)).filter(Boolean);
  return [...new Set(terms)].slice(0, max);
}

/** What the session keeps of a brief sent by a client, or undefined when nothing useful is left. */
export function cleanBrief(value: unknown): SessionBrief | undefined {
  if (!value || typeof value !== "object") return undefined;
  const raw = value as Record<string, unknown>;
  const topic = cleanText(raw.topic, BRIEF_LIMITS.topic);
  const vocabulary = cleanTerms(raw.vocabulary);
  const participants: BriefParticipant[] = [];
  for (const item of Array.isArray(raw.participants) ? raw.participants.slice(0, BRIEF_LIMITS.participants * 4) : []) {
    if (participants.length >= BRIEF_LIMITS.participants) break;
    if (!item || typeof item !== "object") continue;
    const p = item as Record<string, unknown>;
    const name = cleanText(p.name, BRIEF_LIMITS.name);
    if (!name) continue;
    const role = cleanText(p.role, BRIEF_LIMITS.role);
    const speaker = p.speaker === "yo" || p.speaker === "llamada" ? p.speaker : undefined;
    participants.push({ name, ...(role && { role }), ...(speaker && { speaker }) });
  }
  if (!topic && !participants.length && !vocabulary.length) return undefined;
  return {
    ...(topic && { topic }),
    ...(participants.length && { participants }),
    ...(vocabulary.length && { vocabulary }),
  };
}

/** The brief as one line of JSON for the prompt: quoted values cannot be taken for the prompt's own text. */
export function briefData(brief: SessionBrief): string {
  return JSON.stringify({
    tema: brief.topic,
    participantes: brief.participants?.map((p) => ({ nombre: p.name, quien_es: p.role, lado: p.speaker?.toUpperCase() })),
    vocabulario: brief.vocabulary,
  });
}

const PARTICLES = new Set(["del", "los", "las", "san", "don", "dona", "van", "von"]);

export function nameWords(name: string): string[] {
  return normalize(name).split(" ").filter((w) => w.length >= 3 && !PARTICLES.has(w));
}

/** Whether one word is the other misheard: up to one changed letter in a short word, two in a long one. */
function soundsLike(a: string, b: string): boolean {
  if (a === b) return true;
  const max = Math.min(a.length, b.length) <= 5 ? 1 : 2;
  if (Math.min(a.length, b.length) < 4 || Math.abs(a.length - b.length) > max) return false;
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) {
      next.push(Math.min(row[j]! + 1, next[j - 1]! + 1, row[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1)));
    }
    row = next;
  }
  return row[b.length]! <= max;
}

/**
 * A participant the claim names although nothing heard points to them: the detector took the name from the brief and
 * guessed who was speaking. Being named, even misheard, or having their role mentioned is enough to trust it, and so
 * is being the only participant the brief puts on the side of the call that is speaking.
 */
export function guessedParticipant(
  claim: string,
  heard: string,
  brief: SessionBrief | undefined,
  speaker?: Speaker,
): BriefParticipant | undefined {
  const participants = brief?.participants;
  if (!participants?.length) return undefined;
  const written = new Set((claim.match(/\p{Lu}[\p{L}-]+/gu) ?? []).map(normalize));
  const named = participants.filter((p) => nameWords(p.name).some((w) => written.has(w)));
  if (!named.length) return undefined;
  const said = new Set(normalize(heard).split(" "));
  const wasHeard = (words: string[]) => words.some((w) => said.has(w) || [...said].some((s) => soundsLike(w, s)));
  const onSide = participants.filter((p) => speaker && p.speaker === speaker);
  return named.find((p) =>
    !wasHeard(nameWords(p.name))
    && !wasHeard(nameWords(p.role ?? "").filter((w) => w.length >= 5))
    && !(onSide.length === 1 && onSide[0] === p)
    // Two participants can share a surname: one of them being heard explains the word.
    && !named.some((o) => o !== p && wasHeard(nameWords(o.name))));
}

/** Capitalized words that name nobody in particular: «Comunidad de Madrid» brings only Madrid. */
const GENERIC = new Set(("comunidad ministerio ministro ministra gobierno estado congreso senado ley partido union ayuntamiento junta "
  + "reino tribunal constitucion real consejo banco universidad policia administracion seguridad social hacienda autonoma "
  + "presidente presidenta parlamento camara iglesia corona boletin oficial instituto nacional audiencia suprema supremo").split(" "));
/** After the capitalized first word of a sentence: "Existe una ley", "Sube el paro". A name is followed by its verb. */
const AFTER_OPENER = /^(?:el|la|los|las|un|una|unos|unas|en|de|del|a|al|por|que|mas|menos|\d\S*)$/;
const OPENER = /^(?:[a-z]+(?:aron|ieron|mente)|hay|ha|han|hubo|es|era|fue|cada|segun|casi|ningun\w*|nadie|alguien|tod[oa]s?|much[oa]s?|poc[oa]s?|no|ya|tambien|gran|gente)$/;
/** "En Francia", "Desde Trump": a preposition that opens the claim is not part of the name after it. */
const PREPOSITION = /^(?:en|con|bajo|por|para|desde|durante|segun|tras|sin|sobre|entre|hasta|contra|ante)$/;
const FUNCTION_WORD = /^(?:el|la|lo|un|una|de|del|al|a|y|e|o|u|su|se|le|que|este|esta|esto|ese|esa|eso|aquel|aquella|yo|llamada)$/;
const ROMAN = /^[IVXLCDM]+$/;
const MONTH_NAMES = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];

/** The same months in Catalan, Galician and Basque, where they differ. «Març» keeps its ç: «Marc» is a name. */
const MONTHS_ELSEWHERE = ["gener|xaneiro|urtarril\\p{L}*", "febrer|febreiro|otsail\\p{L}*", "març|martxo\\p{L}*", "apiril\\p{L}*", "maig|maio|maiatz\\p{L}*",
  "juny|xuño|ekain\\p{L}*", "juliol|xullo|uztail\\p{L}*", "agost|abuztu\\p{L}*", "setembre|setembro|irail\\p{L}*", "outubro|urri(?:a\\p{L}*|ko\\p{L}*|tik)?",
  "novembre|novembro|azaro\\p{L}*", "desembre|decembro|abendu\\p{L}*"].map((m) => new RegExp(`(?<!\\p{L})(?:${m})(?!\\p{L})`, "iu"));

/** Bodies whose initials change with the language. «EE» alone is also a Basque party, so it does not bring the United States. */
const SAME_BODY = ["otan nato", "onu nbe", "ue eb", "pnv eaj pnb", "eeuu ee uu aeb eua", "pib bpg", "iva bez ive", "ipc kpi"].map((g) => g.split(" "));
const BASQUE = /^(?:vasc[oa]s?|basc|basca|bascos|basques|eusko|euskal)$/;
/** «NATOn», «EAJk»: Basque adds its endings to the initials. */
const INITIALS = /^(\p{Lu}{2,6})\p{Ll}{0,6}$/u;
const stemOf = (word: string) => INITIALS.exec(word)?.[1]!.toLowerCase();

/** Every initials heard, without Basque endings, and those of the same body in the other languages. */
function initialsHeard(source: string): string[] {
  const heard = (source.match(/(?<![\p{L}\p{N}])\p{Lu}\p{L}+/gu) ?? []).map((w) => stemOf(w) ?? w.toLowerCase());
  const bodies = SAME_BODY.filter((g) => g.some((s) => s !== "ee" && heard.includes(s))).flat();
  return [...new Set([...(source.match(/\p{L}+/gu) ?? []).flatMap((w) => stemOf(w) ?? []), ...bodies])];
}

/**
 * Figures as Spanish writes them: Basque joins its endings to them («2024an», «% 3an»), and «millóns» is a scale too.
 * An ending of one letter needs a year or a percentage, because «5a» and «2n» are Catalan ordinals.
 */
function plainFigures(s: string): string {
  return s
    .replace(/(\d)(?=(?:e?an|en|[ae]k|e?ko(?:a|ak)?|e?tik|era|[ae]?ren|[ae]?ri|a?rekin|e?rako|e?raino|e?tan|[ae]z)(?!\p{L}))/giu, "$1 ")
    .replace(/(% ?\d[\d.,]*|(?<!\d)\d{4})(?=[aknz](?!\p{L}))/giu, "$1 ")
    .replace(/\bp[eo]r cento?\b/gi, "%")
    .replace(/(?<!\p{L})(m|b)(?:illóns?|ilions|ilió|ilioi\p{L}*)(?!\p{L})/giu, "$1illones");
}

/** Figures in words that spokenNumbers does not read. One in the claim must have been heard as it is. */
const NUMBER_ELSEWHERE = new RegExp("^(?:" + [
  "quatre|cinc|sis|set|vuit|nou|deu|onze|dotze|tretze|catorze|quinze|setze|vint|trenta|quaranta|cinquanta|seixanta|setanta|vuitanta|noranta|cent|cents|centes",
  "dous|duas|catro|sete|oito|dez|vinte|trinta|corenta|oitenta|cen|cento|(?:dous|duas|tres|catro|cinco|seis|sete|oito|nove)cent[oa]s",
  "bi|hiru|lau|bost|sei|zazpi|zortzi|bederatzi|hama(?:r|ika|bi|hiru|lau|bost|sei|zazpi|zortzi|bederatzi)|hogei\\p{L}*|berrogei\\p{L}*|hirurogei\\p{L}*|laurogei\\p{L}*|ehun|berrehun|\\p{L}+ehun|mila",
].join("|") + ")$", "u");

const NAME_RUN = /(?<![\p{L}\p{N}])\p{Lu}[\p{L}\p{N}'’-]*(?: \p{Lu}[\p{L}\p{N}'’-]*)*/gu;

/** Initials of a name, single and doubled: "INE", "CCOO". */
function initialsOf(name: string): string[] {
  const initials = normalize(name).split(" ").filter((w) => !FUNCTION_WORD.test(w) && !PARTICLES.has(w)).map((w) => w[0]!);
  return initials.length < 2 ? [] : [initials.join(""), initials.map((c) => c + c).join("")];
}

/** Years and months that "el año pasado", "hace dos años" or "este mes" name without saying them. */
function impliedDates(heard: string, today: string): { years: number[]; months: string[] } {
  const year = Number(today.slice(0, 4)), month = Number(today.slice(5, 7)) - 1;
  const years: number[] = [], months: string[] = [];
  // A day and a month without a year are this year's.
  const month_ = new RegExp(`\\b(?:${MONTH_NAMES.join("|")})\\b`);
  if (/\b(?:este ano|ano actual|hoy|ahora|actualmente|este mes|esta semana|ayer)\b/.test(heard) || month_.test(heard)) years.push(year);
  if (/\b(?:ano pasado|pasado ano|ultimo ano)\b/.test(heard)) years.push(year - 1);
  if (/\b(?:ano que viene|proximo ano)\b/.test(heard)) years.push(year + 1);
  for (const m of heard.matchAll(/\bhace (?:unos |casi |mas de )?(\d+|un) anos?\b/g)) years.push(year - (m[1] === "un" ? 1 : Number(m[1])));
  // «La ley del 78», «los años 90».
  for (const m of heard.matchAll(/\b(?:el|del|anos) (\d\d)\b(?! ?%| por ciento)/g)) years.push(1900 + Number(m[1]), 2000 + Number(m[1]));
  if (/\b(?:este mes|hoy|ayer|esta semana)\b/.test(heard)) months.push(MONTH_NAMES[month]!);
  if (/\bmes pasado\b/.test(heard)) months.push(MONTH_NAMES[(month + 11) % 12]!);
  return { years, months };
}

/**
 * What a rewritten claim brings that nobody said and the brief does not have. Resolving «esa ley» is reading what was
 * said, so every figure, date and name in the result must come from there. A longer form of a name that was heard
 * («Irene Montero» for «Montero») is cut back to what was heard instead: which Montero it is would be a guess.
 * `quote` decides one case only: the conversations take place in Spain, so "aquí" may be written as "España".
 */
export function groundClaim(claim: string, quote: string, heard: string, brief: SessionBrief | undefined, today: string, locale: UiLocale = "es"):
{ claim: string; invented?: "figure" | "name" } {
  const source = [heard, ...(brief ? [brief.topic, ...(brief.participants ?? []).flatMap((p) => [p.name, p.role]), ...(brief.vocabulary ?? [])] : [])]
    .filter(Boolean).join(" . ");
  const text = normalize(source);
  // In Spanish nothing below that asks for this applies.
  const elsewhere = otherLanguageOfSpain(quote) || otherLanguageOfSpain(claim);
  const implied = impliedDates(text, today);

  // «10 por ciento» y «10 %» son la misma cifra. «Ciento» no añade un 100.
  const figures = (s: string) => spokenNumbers((elsewhere ? plainFigures(s) : s).replace(/\bpor ciento\b/gi, "%"));
  const amounts = figures(source);
  const said = (n: number) => n === 1 || amounts.includes(n) || implied.years.includes(n)
    // «Uno sesenta» is 1,60.
    || amounts.some((a, i) => i > 0 && Number(`${amounts[i - 1]}.${a}`) === n);
  if (!figures(claim.replace(/\bcovid[- ]?19\b/gi, "covid")).every(said)) return { claim, invented: "figure" };
  const claimWords = normalize(claim).split(" ");
  const list = text.split(" ");
  if (MONTH_NAMES.some((m, i) => (claimWords.includes(m) || (elsewhere && MONTHS_ELSEWHERE[i]!.test(claim)))
    && !list.includes(m) && !(elsewhere && MONTHS_ELSEWHERE[i]!.test(source)) && !implied.months.includes(m))) {
    return { claim, invented: "figure" };
  }
  if (elsewhere && normalize(plainFigures(claim)).split(" ").some((w) => NUMBER_ELSEWHERE.test(w) && !list.includes(w))) return { claim, invented: "figure" };

  // Two words heard can be one name: «bil du».
  const words = new Set([...list, ...list.slice(1).map((w, i) => list[i]! + w)]);
  const longNames = source.match(/\p{Lu}\p{L}+(?: (?:(?:de|del|la|las|los|y) ){0,2}\p{Lu}\p{L}+)+/gu) ?? [];
  const spelledOut = new Set(longNames.flatMap(initialsOf));
  const shortNames = (source.match(/(?<!\p{L})\p{Lu}{2,6}(?:\. ?\p{Lu}{2})?(?!\p{L})/gu) ?? []).map((w) => w.replace(/[. ]/g, "").toLowerCase());
  const initials = new Set(elsewhere ? initialsHeard(source) : []);
  shortNames.push(...initials);
  // «el INE» lets the claim spell it out, and «el Partido Socialista» lets it say «PSOE».
  const expanded = new Set((claim.match(/\p{Lu}\p{L}+(?: (?:(?:de|del|la|las|los|y) ){0,2}\p{Lu}\p{L}+)+/gu) ?? [])
    .filter((n) => initialsOf(n).some((a) => shortNames.some((s) => s.startsWith(a))))
    .flatMap((n) => normalize(n).split(" ")));
  const wasHeard = (w: string) => words.has(w) || expanded.has(w)
    || [...spelledOut].some((a) => a.length >= 2 && w.length <= 6 && w.startsWith(a))
    || [...words].some((o) => o.length >= 4 && w.length >= 4 && (sameWord(w, o) || soundsLike(w, o)));
  // The same name in another language of Spain: «Eusko» for «Vasco», «EAJk» for «PNV».
  const heardElsewhere = (raw: string) => elsewhere
    && (initials.has(stemOf(raw) ?? "") || (BASQUE.test(normalize(raw)) && list.some((w) => BASQUE.test(w))));
  const spain = !/\b(?:alli|alla|ahi|(?:ese|aquel) (?:pais|sitio|lugar))\b/.test(normalize(quote))
    && !(elsewhere && /\b(?:ali|ala|ai|aquell|hor)\b/.test(normalize(quote)));

  let out = claim;
  // Written in capitals throughout, a capital says nothing about names.
  if (claim === claim.toUpperCase()) return { claim };
  for (const run of claim.matchAll(NAME_RUN)) {
    const parts = run[0].split(" ");
    const next = normalize(claim.slice(run.index + run[0].length)).split(" ")[0]!;
    const opens = (raw: string, i: number) => run.index === 0 && i === 0
      && ((locale === "en" && /^(?:the|an?|in|on|at|by|from|during|since|after|before|under|over|according|about|nearly|more|less|there)$/i.test(raw))
        || OPENER.test(normalize(raw)) || PREPOSITION.test(normalize(raw)) || /ó$/.test(raw) || (parts.length === 1 && (/^L[oa]s$/.test(raw)
          // «Frantziak 2024an»: Basque puts the date after the name.
          || (AFTER_OPENER.test(next) && !(elsewhere && /^\d/.test(next))))));
    const names = parts.filter((raw, i) => {
      const w = normalize(raw);
      return w && !/\d/.test(raw) && !ROMAN.test(raw) && !FUNCTION_WORD.test(w) && !GENERIC.has(w) && !opens(raw, i) && !(spain && w === "espana");
    });
    const missing = names.filter((raw) => !wasHeard(normalize(raw)) && !heardElsewhere(raw));
    if (!missing.length || initialsOf(run[0]).some((a) => shortNames.some((s) => s.startsWith(a)))) continue;
    // Only a name that was heard as it is can stand alone: «Euskal Herria» does not leave «el Vasco».
    if (names.every((raw) => !wasHeard(normalize(raw)))) return { claim, invented: "name" };
    const kept = parts.filter((raw) => !missing.includes(raw)).join(" ");
    out = out.replace(run[0], kept);
  }
  return { claim: out };
}
