import type { Claim, Label, Source, UiLocale } from "@fcl/shared";
import { contar } from "../features/numeros/calculo";
import { labelText, localeTag, quote } from "../lib/i18n";
import { APP_NAME } from "../name";
import { LABELS, beforeText, closed, factOf, labelOf, plural, rectifiedText, unconfirmedText, whoSaid } from "./model";
import { countWords, summaryOrder } from "./summary-text";

/**
 * The report of a session. Pure: nothing here sends, saves or copies anything. It is made to be given to other people, so,
 * like the shared card, it has the claim, the verdict and the sources, and never the text of the search results: neither
 * the facts found nor the passages. Google's terms limit who may be shown that text.
 */

export interface Span {
  from: number;
  to: number;
}

export interface ReportChoice {
  title: string;
  notes: string;
  /** Ids of the claims that go in. The rest leave no trace in the file. */
  picked: ReadonlySet<string>;
  /** Say who said each thing. */
  voices: boolean;
  /** Include the literal words that were heard. */
  heard: boolean;
  /** When the conversation was. */
  date: number;
  span?: Span;
}

export type ReportFormat = "html" | "md" | "txt";

interface Link {
  title: string;
  /** Only http or https. Missing: the title is shown without a link. */
  url?: string;
}

/** One content for the three formats, so that none of them says more than the others. */
type Block =
  | { t: "h1" | "h2"; text: string }
  | { t: "h3"; text: string; label?: Label }
  | { t: "p"; label?: string; text: string }
  /** The literal words of a person. */
  | { t: "quote"; text: string }
  | { t: "links"; links: Link[] };

export const DEFAULT_TITLE = "Informe de la conversación";

export function defaultReportTitle(locale: UiLocale = "es"): string {
  return locale === "en" ? "Conversation report" : DEFAULT_TITLE;
}

const WARNING: Record<UiLocale, string> = {
  es: "los veredictos son automáticos y pueden fallar. Antes de usarlos, abre las fuentes y compruébalo.",
  en: "verdicts are automatic and can be wrong. Before using them, open the sources and check for yourself.",
};
const SCOPE: Record<UiLocale, string> = {
  es: "Las afirmaciones están redactadas por la aplicación a partir de lo que entendió: no son frases literales. Este informe recoge solo lo que eligió quien lo ha preparado.",
  en: "Claims are worded by the app from what it understood: they are not literal quotes. This report includes only what its author chose.",
};

/** One line without invisible characters, which could hide text or reorder it. */
function clean(text: string): string {
  return text
    .replace(/[­​-‏‪-‮⁠-⁯﻿\u{e0000}-\u{e007f}]/gu, "")
    .replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, " ")
    .trim();
}

export function safeUrl(raw: string): string | undefined {
  if (!URL.canParse(raw)) return undefined;
  const url = new URL(raw);
  return (url.protocol === "https:" || url.protocol === "http:") && !url.username && !url.password ? url.href : undefined;
}

function linkOf(s: Source, locale: UiLocale = "es"): Link {
  const url = safeUrl(s.url);
  return { title: clean(s.title) || (url ? new URL(url).hostname : locale === "en" ? "Source" : "Fuente"), ...(url && { url }) };
}

const isChecked = (c: Claim) => c.status === "done" && labelOf(c) !== "sin_datos";

/** What has a verdict, and what is still to be cleared up. They are reviewed apart. */
export function splitClaims(claims: Claim[]): { checked: Claim[]; pending: Claim[] } {
  const useful = claims.filter((c) => c.status !== "skipped");
  return {
    checked: summaryOrder(useful).filter(isChecked),
    pending: useful.filter((c) => !isChecked(c)).sort((a, b) => a.createdAt - b.createdAt),
  };
}

export function statusText(c: Claim, locale: UiLocale = "es"): string {
  if (c.status === "done") return labelText(labelOf(c), locale);
  if (locale === "en") return c.status === "error" ? "Couldn't be checked" : "Not checked";
  return c.status === "error" ? "No se pudo comprobar" : "Sin comprobar";
}

const p = (text: string | undefined, label?: string): Block[] => {
  const line = clean(text ?? "");
  return line ? [{ t: "p", text: line, ...(label && { label }) }] : [];
};

function sourceBlocks(label: string, sources: Source[], locale: UiLocale = "es"): Block[] {
  if (!sources.length) return [];
  return [
    { t: "p", label, text: "" },
    { t: "links", links: sources.map((s) => linkOf(s, locale)) },
  ];
}

/** Everything the report says about a claim. `others`: the claims it may mention, only those that go in. */
function claimBlocks(c: Claim, others: Claim[], { voices, heard }: Pick<ReportChoice, "voices" | "heard">, locale: UiLocale = "es"): Block[] {
  const en = locale === "en";
  const label = labelOf(c);
  const blocks: Block[] = [{ t: "h3", text: `${statusText(c, locale)}: ${closed(clean(c.claim))}`, ...(c.status === "done" && { label }) }];
  if (voices) blocks.push(...p(whoSaid(c, locale), en ? "Who said it" : "Quién lo dijo"));
  if (heard && clean(c.quote)) blocks.push({ t: "p", label: en ? "Heard" : "Se ha oído", text: "" }, { t: "quote", text: clean(c.quote) });
  blocks.push(...p(rectifiedText(c, others, locale)));
  // Saying that it corrects something would give away a claim that was left out.
  if (others.some((x) => x.id === c.corrects)) blocks.push(...p(en ? "Corrects what was said earlier." : "Corrige lo dicho antes."));
  if (c.status === "done") {
    blocks.push(
      // Without its summary, only our own sentence for «sin datos» is left.
      ...p(factOf({ ...c, summary: undefined }, locale), en ? "Check" : "Comprobación"),
      ...sourceBlocks(en ? "Sources" : "Fuentes", c.sources, locale),
      ...p(c.unconfirmed && unconfirmedText(c.unconfirmed, locale)),
      ...p(c.completing ? (en ? "The second check hadn't finished." : "La segunda comprobación no había terminado.") : undefined),
    );
    if (c.second) {
      blocks.push(
        ...p(`${labelText(c.second.label, locale)}.`, en ? "A second check disagrees" : "Una segunda comprobación no coincide"),
        ...sourceBlocks(en ? "Second check sources" : "Fuentes de la segunda comprobación", c.second.sources, locale),
      );
    }
    blocks.push(
      ...p(beforeText(c, locale)),
      ...sourceBlocks(en ? "Fact-checkers who covered this" : "Verificadores que han tratado el tema", c.related ?? [], locale),
    );
  }
  if (!isChecked(c)) blocks.push(...p(c.question, en ? "To clarify" : "Para aclararlo"));
  return blocks;
}

export function durationText({ from, to }: Span, locale: UiLocale = "es"): string {
  const minutes = Math.round((to - from) / 60_000);
  if (minutes < 1) return locale === "en" ? "less than 1 min" : "menos de 1 min";
  const hours = Math.floor(minutes / 60);
  return [hours ? `${hours} h` : "", minutes % 60 ? `${minutes % 60} min` : ""].filter(Boolean).join(" ");
}

function reportBlocks(claims: Claim[], choice: ReportChoice, locale: UiLocale = "es"): Block[] {
  const en = locale === "en";
  const chosen = claims.filter((c) => choice.picked.has(c.id) && c.status !== "skipped");
  const { checked, pending } = splitClaims(chosen);
  const unchecked = chosen.filter((c) => c.status !== "done").length;
  const total = contar(chosen.filter((c) => c.status === "done").map((c) => ({ frase: { label: labelOf(c) } })));
  const counts = LABELS.filter((l) => total[l]).map((l) => {
    const [one, many] = countWords(l, locale);
    return plural(total[l], one, many);
  });
  if (unchecked) counts.push(en ? `${unchecked} unchecked` : `${unchecked} sin comprobar`);

  const section = (title: string, content: Block[]): Block[] => (content.length ? [{ t: "h2", text: title }, ...content] : []);
  const items = (list: Claim[]) => list.flatMap((c) => claimBlocks(c, chosen, choice, locale));
  return [
    { t: "h1", text: clean(choice.title) || defaultReportTitle(locale) },
    ...p(new Intl.DateTimeFormat(localeTag(locale), { dateStyle: "long", timeStyle: "short" }).format(choice.date), en ? "Date" : "Fecha"),
    ...p(choice.span && durationText(choice.span, locale), en ? "Approximate duration" : "Duración aproximada"),
    ...p(counts.length ? `${counts.join(", ")}.` : en ? "no claims included." : "ninguna afirmación incluida.", en ? "Count" : "Recuento"),
    ...p(WARNING[locale], en ? "Important" : "Importante"),
    ...p(SCOPE[locale]),
    ...section(en ? "Notes" : "Notas", choice.notes.split(/\r?\n/).flatMap((line) => p(line))),
    ...section(en ? "Checked claims" : "Afirmaciones comprobadas", items(checked)),
    ...section(en ? "Pending" : "Pendientes", items(pending)),
    ...p(en ? `Made with ${quote(APP_NAME, "en")}.` : `Hecho con «${APP_NAME}».`),
  ];
}

// ---------- formats ----------

const esc = (text: string) =>
  text.replace(/[&<>"']/g, (ch) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[ch]!);

const STYLE = `:root{color-scheme:light}
body{max-width:720px;margin:0 auto;padding:32px 24px;background:#fff;color:#17191c;font:16px/1.5 "Schibsted Grotesk Variable","Schibsted Grotesk",system-ui,sans-serif;overflow-wrap:anywhere}
h1{margin:0 0 16px;font-size:32px;line-height:1.1;font-weight:800}h2{margin:36px 0 0;padding-top:18px;border-top:1px solid #cdd1cb;font-size:22px;line-height:1.2;font-weight:800;break-after:avoid}
h3{margin:26px 0 8px;font-size:19px;line-height:1.25;break-after:avoid}
h3.contradicho{color:#b4271c}h3.en_parte{color:#835300}h3.respaldado{color:#0a6a43}
p{margin:6px 0}ul{margin:6px 0;padding-left:22px}blockquote{margin:6px 0 12px 22px;color:#5b6167}a{color:#1f45d1}`;

function toHtml(blocks: Block[], name: string, locale: UiLocale = "es"): string {
  const anchor = ({ title, url }: Link) =>
    url ? `<a href="${esc(url)}" target="_blank" rel="noreferrer noopener">${esc(title)}</a>` : esc(title);
  const body = blocks.map((b) => {
    switch (b.t) {
      case "h3":
        return `<h3${b.label ? ` class="${b.label}"` : ""}>${esc(b.text)}</h3>`;
      case "p":
        return `<p>${b.label ? `<strong>${esc(b.label)}:</strong> ` : ""}${esc(b.text)}</p>`;
      case "quote":
        return `<blockquote>${quote(esc(b.text), locale)}</blockquote>`;
      case "links":
        return `<ul>${b.links.map((l) => `<li>${anchor(l)}</li>`).join("")}</ul>`;
      default:
        return `<${b.t}>${esc(b.text)}</${b.t}>`;
    }
  });
  // The browser suggests <title> as the name of the PDF, so it is never the title that was typed.
  return `<!doctype html>
<html lang="${locale}">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>${esc(name)}</title>
<style>${STYLE}</style>
</head>
<body>
${body.join("\n")}
</body>
</html>
`;
}

/** Text that Markdown shows as it is: no formatting, links, images, HTML, lists or headings. */
const md = (text: string) =>
  text
    .replace(/[\\`*_[\]|~#$]/g, "\\$&")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/^([-+=])/, "\\$1")
    .replace(/^(\d+)([.)])/, "$1\\$2");

function toMarkdown(blocks: Block[], locale: UiLocale = "es"): string {
  const address = (url: string) =>
    url.replace(/[\\<>()]/g, (ch) => `%${ch.charCodeAt(0).toString(16).toUpperCase()}`).replace(/&(?=#?\w+;)/g, "&amp;");
  const anchor = (l: Link) => (l.url ? `[${md(l.title)}](<${address(l.url)}>)` : md(l.title));
  const lines = blocks.map((b) => {
    switch (b.t) {
      case "p":
        return b.label ? `**${md(b.label)}:** ${md(b.text)}`.trimEnd() : md(b.text);
      case "quote":
        return `> ${quote(md(b.text), locale)}`;
      case "links":
        return b.links.map((l) => `- ${anchor(l)}`).join("\n");
      default:
        return `${"#".repeat(Number(b.t[1]))} ${md(b.text)}`;
    }
  });
  return `${lines.join("\n\n")}\n`;
}

function toText(blocks: Block[], locale: UiLocale = "es"): string {
  const anchor = (l: Link) => (l.url ? `${l.title}: ${l.url}` : l.title);
  const lines = blocks.map((b) => {
    switch (b.t) {
      case "h1":
        return b.text;
      case "h2":
        return `\n${b.text.toUpperCase()}`;
      case "h3":
        return `\n${b.text}`;
      case "p":
        return b.label ? `${b.label}: ${b.text}`.trimEnd() : b.text;
      case "quote":
        return quote(b.text, locale);
      case "links":
        return b.links.map((l) => `- ${anchor(l)}`).join("\n");
    }
  });
  return `${lines.join("\n")}\n`;
}

/** `informe-2026-12-16`: nothing about the conversation but its day. */
export function reportName(date: number, locale: UiLocale = "es"): string {
  const d = new Date(date);
  const two = (n: number) => String(n).padStart(2, "0");
  const prefix = locale === "en" ? "report" : "informe";
  return `${prefix}-${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
}

/** The exact content of the file, which is also what the preview shows. */
export function renderReport(format: ReportFormat, claims: Claim[], choice: ReportChoice, locale: UiLocale = "es"): string {
  const blocks = reportBlocks(claims, choice, locale);
  return format === "html" ? toHtml(blocks, reportName(choice.date, locale), locale) : format === "md" ? toMarkdown(blocks, locale) : toText(blocks, locale);
}

// ---------- personal data ----------

const EMAIL = /[\p{L}\d._%+-]+@[\p{L}\d-]+(?:\.[\p{L}\d-]+)+|\barroba\b/iu;
const ACCOUNT = /\b[A-Z]{2}\d{2}(?:[ -]?[A-Z0-9]{4}){2,7}(?:[ -]?[A-Z0-9]{1,3})?\b|\b\d{4}[ -]?\d{4}[ -]?\d{2}[ -]?\d{10}\b/gi;
const ID_CARD = /\b(?:\d{8}|\d{2}\.\d{3}\.\d{3})(?:[ -]?[A-Z]|-?[a-z])\b|\b[XYZxyz][ -]?\d{7}[ -]?[A-Za-z]\b/;
const PHONE = /(?<![\d.,])(?:(?:\+|00)\d{1,3}[ .-]?(?:\d[ .-]?){7,11}\d|[6-9]\d{2}(?:[ .-]?\d{2}){3}|[6-9]\d{2}(?:[ -]?\d{3}){2})(?!\d|[.,]\d)/g;

/** What looks like personal data. A help for whoever reviews, not a guarantee: names, addresses and much else get through. */
export function personalData(text: string, locale: UiLocale = "es"): string[] {
  const en = locale === "en";
  const found = new Set<string>();
  if (EMAIL.test(text)) found.add(en ? "an email address" : "un correo");
  // Words and years can look like an IBAN; a real one is mostly digits.
  const rest = text.replace(ACCOUNT, (m) => {
    if (m.replace(/\D/g, "").length < 12) return m;
    found.add(en ? "an IBAN or account number" : "un IBAN o una cuenta");
    return " ";
  });
  if (ID_CARD.test(rest)) found.add(en ? "an ID number" : "un DNI o NIE");
  // «650 000 000» is a figure, not a phone.
  if (rest.match(PHONE)?.some((m) => !m.endsWith("000"))) found.add(en ? "a phone number" : "un teléfono");
  return [...found];
}

/** What looks like personal data in what the report would say about a claim, with the options in use. */
export function claimWarnings(c: Claim, claims: Claim[], options: Pick<ReportChoice, "voices" | "heard">, locale: UiLocale = "es"): string[] {
  const texts = claimBlocks(c, claims, options, locale).flatMap((b) =>
    b.t === "links" ? b.links.map((l) => l.title) : [b.text],
  );
  return personalData(texts.join("\n"), locale);
}
