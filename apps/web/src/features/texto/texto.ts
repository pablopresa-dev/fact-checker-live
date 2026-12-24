export const MAX_CHARACTERS = 2_000;

/** Count code points, so a character outside the BMP doesn't use two slots. */
export function lengthOf(text: string): number {
  let length = 0;
  for (const _ of text) length++;
  return length;
}

export function onlyLink(text: string): boolean {
  const value = text.trim().replace(/^[<«“"(']+|[>»”"').,;!]+$/gu, "");
  if (/\s/u.test(value)) return false;
  const explicit = /^https?:\/\//i.test(value);
  if (!explicit && !/^(?:[\p{L}\d-]+\.)+\p{L}{2,}(?::\d+)?(?:[/?#]|$)/u.test(value)) return false;
  try {
    return !!new URL(explicit ? value : "https://" + value).hostname;
  } catch {
    return false;
  }
}

export function inputIssue(text: string, length = lengthOf(text)): string | undefined {
  if (length > MAX_CHARACTERS) return "El texto supera los 2.000 caracteres. Acórtalo para poder comprobarlo.";
  if (!text.trim()) return "Escribe o pega un texto para comprobarlo.";
  if (onlyLink(text)) return "Todavía no podemos leer enlaces. Pega el texto de la página.";
}

const abbreviation = /(?:^|\s|[«"(])(?:sr|sres|sras?|srta|dr|dra|d|dña|uds?|prof|profa|avda|av|c|núms?|nro|págs?|arts?|cap|aprox|tel|ej|fig|vol|dto|excmo|excma|p|vs|ref|admón|lic)\.$/iu;

function continues(before: string, after: string): boolean {
  if (abbreviation.test(before)) return true;
  if (/(?:^|\s)a\.$/iu.test(before) && /^m\./i.test(after)) return true;
  // Initials and doubled initials (J. R. R. Tolkien, EE. UU., CC. AA.).
  if (/(?:^|\s)\p{Lu}\.$/u.test(before) && /^\p{Lu}/u.test(after)) return true;
  if (/(?:^|\s)\p{Lu}{2}\.$/u.test(before) && /^\p{Lu}{2}\./u.test(after)) return true;
  return /(?:\p{Lu}{2}\.\s*\p{Lu}{2}\.|(?:\p{L}\.){2,}|[ap]\.\s*m\.|etc\.)$/u.test(before)
    && /^[\p{Ll},;]/u.test(after);
}

/** Only consider boundaries at whitespace. Internal dots in URLs, acronyms
 * and numbers are part of their token. Keep the punctuation and quotes. */
export function sentences(text: string): string[] {
  const result: string[] = [];
  let start = 0;
  for (const match of text.matchAll(/[.!?…]+[»”"')\]]*\s+|(?:\r?\n)+/gu)) {
    const end = match.index + match[0].length;
    const part = text.slice(start, end).trim();
    if (part.endsWith(".") && continues(part, text.slice(end))) continue;
    if (part) result.push(part);
    start = end;
  }
  const last = text.slice(start).trim();
  if (last) result.push(last);
  return result;
}
