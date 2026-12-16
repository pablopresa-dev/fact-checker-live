import type { Claim, Label, Mode, Speaker, Unconfirmed } from "@fcl/shared";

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
  radar: { name: "Radar", hint: "Te avisa solo cuando algo es falso o debatible." },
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

export const LABEL_ICON: Record<Label, string> = {
  respaldado: "✓",
  en_parte: "◐",
  contradicho: "✕",
  sin_datos: "?",
};

export const SPEAKER_NAME: Record<Speaker, string> = { yo: "Tú", llamada: "La llamada" };

/** A fast verdict that stands alone. Finding nothing is neither agreeing nor disagreeing. */
export const UNCONFIRMED_TEXT: Record<Unconfirmed, string> = {
  no_data: "La segunda comprobación no encontró datos suficientes: ni lo confirma ni lo desmiente.",
  failed: "La segunda comprobación no pudo terminar: este veredicto es solo de la rápida.",
};

/** Claims the final transcript corrected were never really said: they are noise for the person. */
export const isUseful = (c: Claim) => c.status !== "skipped";

export const labelOf = (c: Claim): Label => c.label ?? "sin_datos";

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
  return c.summary || (labelOf(c) === "sin_datos" ? "No hay fuentes suficientes para confirmarlo ni desmentirlo." : undefined);
}

export function plural(n: number, one: string, many: string): string {
  return `${n} ${n === 1 ? one : many}`;
}
