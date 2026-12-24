import { TOPICS, type Claim, type Guess, type Label, type Topic, type UiLocale } from "@fcl/shared";
import { speakerName, type Place } from "../../components/model";
import type { Span } from "../../components/report-text";

/** What is kept of a conversation, and nothing else. Pure: nothing here reads or writes the device. */

export const VERSION = 1;

export interface SavedClaim {
  id: string;
  /** The app's own wording. Never the literal words. */
  claim: string;
  label: Label;
  topic?: Topic;
  who?: string;
  guess?: Guess;
  at: number;
}

export interface SavedSession {
  v: 1;
  id: string;
  startedAt: number;
  endedAt: number;
  place: Place;
  title?: string;
  claims: SavedClaim[];
}

/** A conversation as the app has it in memory. */
export interface Conversacion {
  claims: Claim[];
  place: Place;
  span?: Span;
  topics?: Partial<Record<string, Topic>>;
  guesses?: Partial<Record<string, Guess>>;
  /** Names put by hand, by claim id. */
  who?: Partial<Record<string, string>>;
  title?: string;
}

/** Who said it. In person there is one microphone, so only a person can tell. */
export function quienDe(c: Claim, place: Place, who: Conversacion["who"] = {}, locale: UiLocale = "es"): string | undefined {
  const byHand = who[c.id]?.trim();
  if (byHand) return byHand;
  return place === "llamada" && c.speaker && c.attribution !== "dudosa" ? speakerName(c.speaker, locale) : undefined;
}

/**
 * The claims that count: with a verdict, once each. A repeated claim is one card already. A rectified one gives way to
 * the claim that corrects it, even while that one has no verdict: nobody holds the first any more.
 */
export function cuentan(claims: Claim[]): Claim[] {
  const byId = new Map(claims.map((c) => [c.id, c]));
  return [...byId.values()].filter((c) => {
    const later = c.correctedBy ? byId.get(c.correctedBy) : undefined;
    return c.status === "done" && !(later && later.status !== "skipped");
  });
}

/**
 * Undefined while there is nothing worth keeping: no claim with a verdict of true, debatable or false.
 * The id comes from the moment the conversation began, so saving it again replaces it.
 */
export function construirSesion({ claims, place, span, topics = {}, guesses = {}, who, title }: Conversacion, locale: UiLocale = "es"): SavedSession | undefined {
  const counted = cuentan(claims).sort((a, b) => a.createdAt - b.createdAt);
  if (!counted.some((c) => c.label && c.label !== "sin_datos")) return undefined;
  const startedAt = span?.from ?? Math.min(...claims.map((c) => c.createdAt));
  const endedAt = span?.to ?? Math.max(...claims.map((c) => c.createdAt));
  const name = title?.trim();
  return {
    v: VERSION,
    id: `conversacion-${startedAt}`,
    startedAt,
    endedAt,
    place,
    ...(name && { title: name }),
    // Field by field: a claim also holds quotes, sources and explanations, which must not get in.
    claims: counted.map((c) => {
      const topic = topics[c.id];
      const guess = guesses[c.id];
      const person = quienDe(c, place, who, locale);
      return {
        id: c.id,
        claim: c.claim,
        label: c.label ?? "sin_datos",
        ...(topic && { topic }),
        ...(person && { who: person }),
        ...(guess && { guess }),
        at: c.createdAt,
      };
    }),
  };
}

// ---------- reading what an earlier or later version of the app left ----------

const LABELS: readonly unknown[] = ["respaldado", "en_parte", "contradicho", "sin_datos"] satisfies Label[];
const isObject = (x: unknown): x is Record<string, unknown> => typeof x === "object" && x !== null && !Array.isArray(x);
const isTime = (x: unknown): x is number => typeof x === "number" && Number.isFinite(x) && Math.abs(x) <= 8.64e15;

function leerFrase(raw: unknown): SavedClaim | undefined {
  if (!isObject(raw)) return undefined;
  const { id, claim, label, topic, who, guess, at } = raw;
  if (typeof id !== "string" || typeof claim !== "string" || !LABELS.includes(label) || !isTime(at)) return undefined;
  return {
    id,
    claim,
    label: label as Label,
    ...((TOPICS as readonly unknown[]).includes(topic) && { topic: topic as Topic }),
    ...(typeof who === "string" && who.trim() && { who: who.trim() }),
    ...(LABELS.includes(guess) && guess !== "sin_datos" && { guess: guess as Guess }),
    at,
  };
}

/** Undefined when it is from a version this one does not know, or damaged. It is never guessed nor deleted. */
export function leerSesion(raw: unknown): SavedSession | undefined {
  if (!isObject(raw) || raw.v !== VERSION) return undefined;
  const { id, startedAt, endedAt, place, title, claims } = raw;
  if (typeof id !== "string" || !isTime(startedAt) || !isTime(endedAt) || !Array.isArray(claims)) return undefined;
  if (place !== "persona" && place !== "llamada") return undefined;
  return {
    v: VERSION,
    id,
    startedAt,
    endedAt,
    place,
    ...(typeof title === "string" && title.trim() && { title: title.trim() }),
    claims: claims.map(leerFrase).filter((c) => c !== undefined),
  };
}

export function leerTodo(raws: unknown[]): { sesiones: SavedSession[]; ilegibles: number } {
  const sesiones = raws.map(leerSesion).filter((s) => s !== undefined);
  return { sesiones, ilegibles: raws.length - sesiones.length };
}
