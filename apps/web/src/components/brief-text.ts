import { BRIEF_LIMITS, type BriefParticipant, type SessionBrief, type UiLocale } from "@fcl/shared";

export interface ParticipantDraft extends BriefParticipant {
  id: number;
  /** Just added by hand: its name gets the focus. */
  added?: boolean;
}

export function draftOf(brief: SessionBrief | null): ParticipantDraft[] {
  return (brief?.participants ?? []).map((p, id) => ({ ...p, id }));
}

export function vocabularyTerms(text: string): string[] {
  return [...new Set(text.split(/[,;\n]/).map((t) => t.trim()).filter(Boolean))];
}

/** What the form sends, or null when it was left empty. The server cuts and cleans it again. */
export function briefFrom(topic: string, people: ParticipantDraft[], words: string, call: boolean): SessionBrief | null {
  const participants = people
    .filter((p) => p.name.trim())
    .slice(0, BRIEF_LIMITS.participants)
    .map(({ name, role, speaker }) => ({
      name: name.trim(),
      ...(role?.trim() && { role: role.trim() }),
      // In person there are no sides.
      ...(call && speaker && { speaker }),
    }));
  const vocabulary = vocabularyTerms(words).slice(0, BRIEF_LIMITS.vocabulary);
  if (!topic.trim() && !participants.length && !vocabulary.length) return null;
  return {
    ...(topic.trim() && { topic: topic.trim() }),
    ...(participants.length && { participants }),
    ...(vocabulary.length && { vocabulary }),
  };
}

/** The brief in one line. */
export function briefSummary(brief: SessionBrief, locale: UiLocale = "es"): string {
  const people = brief.participants?.length ?? 0;
  const terms = brief.vocabulary?.length ?? 0;
  if (locale === "en") {
    return [
      brief.topic,
      people ? `${people} ${people === 1 ? "participant" : "participants"}` : "",
      terms ? `${terms} ${terms === 1 ? "term" : "terms"}` : "",
    ].filter(Boolean).join(" · ");
  }
  return [
    brief.topic,
    people ? `${people} ${people === 1 ? "participante" : "participantes"}` : "",
    terms ? `${terms} ${terms === 1 ? "término" : "términos"}` : "",
  ].filter(Boolean).join(" · ");
}
