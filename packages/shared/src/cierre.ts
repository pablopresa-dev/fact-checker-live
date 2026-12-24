import type { Label } from "./index.ts";

/** Closed list, so that conversations can be compared. */
export const TOPICS = [
  "politica",
  "economia",
  "historia",
  "ciencia",
  "salud",
  "tecnologia",
  "sociedad",
  "geografia",
  "cultura",
  "deporte",
  "otros",
] as const;

export type Topic = (typeof TOPICS)[number];

export const TOPIC_TEXT: Record<Topic, string> = {
  politica: "Política",
  economia: "Economía",
  historia: "Historia",
  ciencia: "Ciencia",
  salud: "Salud",
  tecnologia: "Tecnología",
  sociedad: "Sociedad",
  geografia: "Geografía",
  cultura: "Cultura",
  deporte: "Deporte",
  otros: "Otros temas",
};

/** One side of the conversation: a position, not a person, unless the call or the brief says who it is. */
export interface CommonGroundSide {
  /** «Tú», «La llamada», a name from the brief, or the position in a few words. */
  name: string;
  /** What this side got right, with the facts. */
  right?: string;
  /** What did not hold up, with the facts. */
  loose?: string;
  /** The claims this comes from. Always at least one. */
  claimIds: string[];
}

/** «Punto de encuentro»: what the checked facts let everybody share. */
export interface CommonGround {
  /** One sentence both sides could sign. */
  headline: string;
  /** Up to three facts nobody has to argue about any more. */
  agreed: { text: string; claimIds: string[] }[];
  /** Up to three sides. */
  sides: CommonGroundSide[];
  /** Up to two things the facts do not settle: values, preferences or missing data. */
  open: string[];
  /** One neutral question to go on with. */
  question: string;
}

/** What `wrap_up` can ask for. */
export type WrapUpWant = "topics" | "ground";

/** The person's guess before seeing the verdict. Never "sin_datos". */
export type Guess = Exclude<Label, "sin_datos">;
