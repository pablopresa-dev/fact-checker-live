import { LABEL_TEXT, type Claim, type Guess, type Label, type Mode, type PassageGap, type QuoteStance, type Speaker, type Unconfirmed } from "@fcl/shared";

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

export const LANGUAGES = {
  ES: { codes: ["es-ES"], name: "Español" },
  EN: { codes: ["en-US"], name: "Inglés" },
  Auto: { codes: [], name: "Detección automática" },
} as const;
export type Language = keyof typeof LANGUAGES;

export const LABELS: Label[] = ["contradicho", "en_parte", "respaldado", "sin_datos"];

/** What a claim can turn out to be, or be guessed to be. The order of every bar and of every question. */
export const GUESSES: readonly Guess[] = ["respaldado", "en_parte", "contradicho"];

/** For the bars, where a narrow segment has no room for the word. */
export const LABEL_ICON: Record<Label, string> = { respaldado: "✓", en_parte: "◐", contradicho: "✕", sin_datos: "?" };

export const SPEAKER_NAME: Record<Speaker, string> = { yo: "Tú", llamada: "La llamada" };

/** Who said it, in words. When both channels may have heard the same voice, it does not pick one. */
export function whoSaid(c: Claim): string | undefined {
  if (c.attribution === "dudosa") return "Tú o la llamada: no está claro quién lo dijo";
  return c.speaker && SPEAKER_NAME[c.speaker];
}

export const STANCE_TEXT: Record<QuoteStance, string> = {
  apoya: "apoya lo que se dijo",
  contradice: "contradice lo que se dijo",
  matiza: "matiza lo que se dijo",
};

/** Why there is no literal passage. */
export const GAP_TEXT: Record<PassageGap, string> = {
  buscador: "Sin fragmento de la fuente: el buscador da los enlaces, no el texto de las páginas.",
  no_encontrado: "Sin fragmento de la fuente: se leyó la página y no se encontró ninguno que se pudiera comprobar.",
};

/** What somebody said about this claim later or before. `all`: where to look for the other claim. */
export function rectifiedText(c: Claim, all: Claim[]): string | undefined {
  if (!c.correctedBy) return undefined;
  const later = all.find((x) => x.id === c.correctedBy);
  return later ? `Corregido después: ${closed(later.claim)}` : "Corregido después.";
}

/** What the card said before the deep check, the second check's verdict included when it disagreed. */
export function beforeText(c: Claim): string | undefined {
  const [first, second] = c.deep?.before ?? [];
  if (!first) return undefined;
  return `Comprobado a fondo. Antes: ${LABEL_TEXT[first]}${second ? `; la segunda comprobación decía: ${LABEL_TEXT[second]}` : ""}.`;
}

/** The same, for the card, which already shows the verdict it has now. */
export function deepText(c: Claim): string | undefined {
  const [first, second] = c.deep?.before ?? [];
  if (!first) return undefined;
  const say = (label: Label) => LABEL_TEXT[label].toLowerCase();
  const read = "Ha leído las páginas enteras";
  const other = second ? ` La segunda comprobación decía: ${say(second)}.` : "";
  return first === labelOf(c) ? `${read} y sigue siendo ${say(first)}.${other}`.replace("siendo sin", "sin") : `${read}. Antes decía: ${say(first)}.${other}`;
}

/** A fast verdict that stands alone. Finding nothing is neither agreeing nor disagreeing. */
export const UNCONFIRMED_TEXT: Record<Unconfirmed, string> = {
  no_data: "La segunda comprobación no encontró datos suficientes: ni lo confirma ni lo desmiente.",
  failed: "La segunda comprobación no pudo terminar: este veredicto es solo de la rápida.",
};

/** Claims the final transcript corrected were never really said: they are noise for the person. */
export const isUseful = (c: Claim) => c.status !== "skipped";

export const labelOf = (c: Claim): Label => c.label ?? "sin_datos";

/** True, and nobody asked: it interrupts nobody, neither big nor with a sound. It waits in «Antes». */
export const isQuiet = (c: Claim) => c.status === "done" && c.label === "respaldado" && !c.surface;

/** A claim as it is painted, always closed. Some arrive with a full stop and some without; the claim itself stays as it came. */
export function closed(text: string): string {
  const t = text.trim();
  return !t || /[.!?…]$/.test(t) ? t : `${t.replace(/[,;:]$/, "")}.`;
}

/** A claim without a verdict, in words. */
export function pendingText(c: Claim): string {
  switch (c.status) {
    case "checking":
      return "Comprobando…";
    case "error":
      return "No se pudo comprobar";
    case "skipped":
      return "Corregido";
    default:
      return c.note?.startsWith("En cola") ? "En cola" : "Sin comprobar";
  }
}

/** The correct fact, or what to make of its absence. */
export function factOf(c: Claim): string | undefined {
  if (c.status === "error") return c.note;
  if (c.status !== "done") return undefined;
  return closed(c.summary ?? "") || (labelOf(c) === "sin_datos" ? "No hay fuentes suficientes para confirmarlo ni desmentirlo." : undefined);
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
