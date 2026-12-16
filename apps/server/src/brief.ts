/**
 * The optional brief of a conversation: topic, participants and vocabulary. It comes from the network, lives in the
 * session's memory and reaches the models only as data. Pure functions.
 */
import { BRIEF_LIMITS, type BriefParticipant, type SessionBrief, type Speaker } from "@fcl/shared";
import { normalize } from "./text.ts";

/** One line of plain text: no control or invisible characters, no line breaks that could imitate a prompt section. */
function cleanText(value: unknown, max: number): string {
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

function nameWords(name: string): string[] {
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
