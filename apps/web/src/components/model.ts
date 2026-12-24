import { type Claim, type Guess, type Label, type Mode, type PassageGap, type QuoteStance, type Speaker, type UiLocale, type Unconfirmed } from "@fcl/shared";
import { labelText } from "../lib/i18n";

/** Where the conversation happens. In a call there are two separate voices: the user and the rest. */
export type Place = "persona" | "llamada";

/** One stream of speech. In person everybody shares the microphone. */
export type Channel = "mesa" | Speaker;

export type ListenStatus = "connecting" | "live" | "reconnecting" | "paused";

/** opening: first connection, not worth alarming anybody yet. */
export type ServerStatus = "opening" | "open" | "lost";

export interface Notice {
  id: number;
  level: "info" | "warn" | "error";
  text: string;
}

export interface TranscriptLine {
  seq: number;
  text: string;
  speaker?: Speaker;
}

export const MODES: Record<Mode, { name: string; hint: string }> = {
  radar: { name: "Radar", hint: "Te avisa solo cuando algo es falso o debatible. Lo verdadero se queda en «Antes»." },
  auto: { name: "Todo", hint: "Te enseña cada dato que comprueba, también los verdaderos." },
  manual: { name: "Botón", hint: "No comprueba nada hasta que pulsas «¿Es verdad?»." },
};

const MODES_EN: Record<Mode, { name: string; hint: string }> = {
  radar: { name: "Radar", hint: "Alerts you only when something is false or debatable. True claims stay in “Earlier”." },
  auto: { name: "All", hint: "Shows every claim it checks, including true ones." },
  manual: { name: "Button", hint: "Checks nothing until you press “Is that true?”." },
};

export function modesFor(locale: UiLocale = "es"): Record<Mode, { name: string; hint: string }> {
  return locale === "en" ? MODES_EN : MODES;
}

export const LANGUAGES = {
  ES: { codes: ["es-ES"], name: "Español" },
  EN: { codes: ["en-US"], name: "Inglés" },
  Auto: { codes: [], name: "Detección automática" },
} as const;
export type Language = keyof typeof LANGUAGES;

const LANGUAGE_NAMES_EN: Record<Language, string> = {
  ES: "Spanish",
  EN: "English",
  Auto: "Auto-detect",
};

export function languageName(language: Language, locale: UiLocale = "es"): string {
  return locale === "en" ? LANGUAGE_NAMES_EN[language] : LANGUAGES[language].name;
}

export const LABELS: Label[] = ["contradicho", "en_parte", "respaldado", "sin_datos"];

/** What a claim can turn out to be, or be guessed to be. The order of every bar and of every question. */
export const GUESSES: readonly Guess[] = ["respaldado", "en_parte", "contradicho"];

/** For the bars, where a narrow segment has no room for the word. */
export const LABEL_ICON: Record<Label, string> = { respaldado: "✓", en_parte: "◐", contradicho: "✕", sin_datos: "?" };

export const SPEAKER_NAME: Record<Speaker, string> = { yo: "Tú", llamada: "La llamada" };
const SPEAKER_NAME_EN: Record<Speaker, string> = { yo: "You", llamada: "The call" };

export function speakerName(speaker: Speaker, locale: UiLocale = "es"): string {
  return locale === "en" ? SPEAKER_NAME_EN[speaker] : SPEAKER_NAME[speaker];
}

export function speakerNames(locale: UiLocale = "es"): Record<Speaker, string> {
  return locale === "en" ? SPEAKER_NAME_EN : SPEAKER_NAME;
}

/** Who said it, in words. When both channels may have heard the same voice, it does not pick one. */
export function whoSaid(c: Claim, locale: UiLocale = "es"): string | undefined {
  if (c.attribution === "dudosa") {
    return locale === "en" ? "You or the call: not clear who said it" : "Tú o la llamada: no está claro quién lo dijo";
  }
  return c.speaker && speakerName(c.speaker, locale);
}

export const STANCE_TEXT: Record<QuoteStance, string> = {
  apoya: "apoya lo que se dijo",
  contradice: "contradice lo que se dijo",
  matiza: "matiza lo que se dijo",
};

const STANCE_TEXT_EN: Record<QuoteStance, string> = {
  apoya: "supports what was said",
  contradice: "contradicts what was said",
  matiza: "qualifies what was said",
};

export function stanceText(stance: QuoteStance, locale: UiLocale = "es"): string {
  return locale === "en" ? STANCE_TEXT_EN[stance] : STANCE_TEXT[stance];
}

/** Why there is no literal passage. */
export const GAP_TEXT: Record<PassageGap, string> = {
  buscador: "Sin fragmento de la fuente: el buscador da los enlaces, no el texto de las páginas.",
  no_encontrado: "Sin fragmento de la fuente: se leyó la página y no se encontró ninguno que se pudiera comprobar.",
};

const GAP_TEXT_EN: Record<PassageGap, string> = {
  buscador: "No quote from the source: the search engine returns links, not the pages' text.",
  no_encontrado: "No quote from the source: the page was read and no verifiable passage was found.",
};

export function gapText(gap: PassageGap, locale: UiLocale = "es"): string {
  return locale === "en" ? GAP_TEXT_EN[gap] : GAP_TEXT[gap];
}

/** What somebody said about this claim later or before. `all`: where to look for the other claim. */
export function rectifiedText(c: Claim, all: Claim[], locale: UiLocale = "es"): string | undefined {
  if (!c.correctedBy) return undefined;
  const later = all.find((x) => x.id === c.correctedBy);
  if (locale === "en") return later ? `Corrected later: ${closed(later.claim)}` : "Corrected later.";
  return later ? `Corregido después: ${closed(later.claim)}` : "Corregido después.";
}

/** What the card said before the deep check, the second check's verdict included when it disagreed. */
export function beforeText(c: Claim, locale: UiLocale = "es"): string | undefined {
  const [first, second] = c.deep?.before ?? [];
  if (!first) return undefined;
  if (locale === "en") {
    return `Checked in depth. Before: ${labelText(first, "en")}${second ? `; the second check said: ${labelText(second, "en")}` : ""}.`;
  }
  return `Comprobado a fondo. Antes: ${labelText(first, "es")}${second ? `; la segunda comprobación decía: ${labelText(second, "es")}` : ""}.`;
}

/** The same, for the card, which already shows the verdict it has now. */
export function deepText(c: Claim, locale: UiLocale = "es"): string | undefined {
  const [first, second] = c.deep?.before ?? [];
  if (!first) return undefined;
  const say = (label: Label) => labelText(label, locale).toLowerCase();
  if (locale === "en") {
    const read = "Read the full pages";
    const other = second ? ` The second check said: ${say(second)}.` : "";
    if (first === labelOf(c)) {
      return first === "sin_datos"
        ? `${read} and there is still ${say(first)}.${other}`
        : `${read} and it is still ${say(first)}.${other}`;
    }
    return `${read}. Before it said: ${say(first)}.${other}`;
  }
  const read = "Ha leído las páginas enteras";
  const other = second ? ` La segunda comprobación decía: ${say(second)}.` : "";
  return first === labelOf(c) ? `${read} y sigue siendo ${say(first)}.${other}`.replace("siendo sin", "sin") : `${read}. Antes decía: ${say(first)}.${other}`;
}

/** A fast verdict that stands alone. Finding nothing is neither agreeing nor disagreeing. */
export const UNCONFIRMED_TEXT: Record<Unconfirmed, string> = {
  no_data: "La segunda comprobación no encontró datos suficientes: ni lo confirma ni lo desmiente.",
  failed: "La segunda comprobación no pudo terminar: este veredicto es solo de la rápida.",
};

const UNCONFIRMED_TEXT_EN: Record<Unconfirmed, string> = {
  no_data: "The second check didn't find enough data: it neither confirms nor refutes it.",
  failed: "The second check couldn't finish: this verdict is from the fast check only.",
};

export function unconfirmedText(u: Unconfirmed, locale: UiLocale = "es"): string {
  return locale === "en" ? UNCONFIRMED_TEXT_EN[u] : UNCONFIRMED_TEXT[u];
}

/** Claims the final transcript corrected were never really said: they are noise for the person. */
export const isUseful = (c: Claim) => c.status !== "skipped";

export const labelOf = (c: Claim): Label => c.label ?? "sin_datos";

/** True, and nobody asked: it interrupts nobody, neither big nor with a sound. It waits in «Antes». */
export const isQuiet = (c: Claim) => c.status === "done" && c.label === "respaldado" && !c.surface;

/** A failed or inconclusive deep check can be retried. A completed one cannot. */
export const canDeepenClaim = (c: Claim) =>
  c.status === "done" && !c.completing && c.deep?.status !== "running" && c.deep?.status !== "done";

/** A claim as it is painted, always closed. Some arrive with a full stop and some without; the claim itself stays as it came. */
export function closed(text: string): string {
  const t = text.trim();
  return !t || /[.!?…]$/.test(t) ? t : `${t.replace(/[,;:]$/, "")}.`;
}

/** Opens Ask Brave, which answers without an account. Only the speaker's claim and the question, or a generic one, may leave the page: never the search summary or suggestions. */
export function braveUrl(claim: string, question: string | undefined, locale: UiLocale): string {
  const asked = question?.trim() || (locale === "en" ? "Is this true? Explain with sources." : "¿Es cierto? Explícalo con fuentes.");
  const budget = 400 - 3; // Two quotation marks and a space.
  const statement = [...closed(claim)];
  // Reserve up to half for the claim so even a long question has context.
  const reserved = Math.min(statement.length, Math.floor(budget / 2));
  const ask = [...asked].slice(0, budget - reserved);
  const limit = budget - ask.length;
  const excerpt = statement.length > limit ? statement.slice(0, limit - 1).join("") + "…" : statement.join("");
  const quoted = locale === "en" ? `"${excerpt}"` : `«${excerpt}»`;
  const query = `${quoted} ${ask.join("")}`;
  return `https://search.brave.com/ask?q=${encodeURIComponent(query)}`;
}

/** A claim without a verdict, in words. */
export function pendingText(c: Claim, locale: UiLocale = "es"): string {
  const queued = !!c.note && (c.note.startsWith("En cola") || c.note.startsWith("Queued"));
  if (locale === "en") {
    switch (c.status) {
      case "checking":
        return "Checking…";
      case "error":
        return "Couldn't be checked";
      case "skipped":
        return "Corrected";
      default:
        return queued ? "Queued" : "Not checked";
    }
  }
  switch (c.status) {
    case "checking":
      return "Comprobando…";
    case "error":
      return "No se pudo comprobar";
    case "skipped":
      return "Corregido";
    default:
      return queued ? "En cola" : "Sin comprobar";
  }
}

/** The correct fact, or what to make of its absence. */
export function factOf(c: Claim, locale: UiLocale = "es"): string | undefined {
  if (c.status === "error") return c.note;
  if (c.status !== "done") return undefined;
  const none = locale === "en"
    ? "Not enough sources to confirm or refute this."
    : "No hay fuentes suficientes para confirmarlo ni desmentirlo.";
  return closed(c.summary ?? "") || (labelOf(c) === "sin_datos" ? none : undefined);
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
