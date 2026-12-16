import type { Label } from "@fcl/shared";
import { stripAccents } from "../text.ts";
import type { VerifyInput } from "./types.ts";

/**
 * A search for something just said on television finds the programme itself, and a model may take "X said this in the
 * debate" for proof of what X said. The instructions forbid it and both models still do it, so the code checks the
 * summary too. Every rule here leans to the same side: when the summary might add a fact, the verdict stays.
 */

export const ONLY_SAID_SUMMARY = "Solo se encontró que se dijo, no si es cierto.";

const AR = "(?:o|a|an|aron|aba|aban|ado|ando|ar)";
/**
 * The claim is about words, a request, a criticism, a position or a vote: that somebody said it is then the evidence.
 * "Habla" in the present is left out: "cuando habla de extranjeros, habla de los fondos buitre" is about the funds.
 */
const ABOUT_WORDS = new RegExp(String.raw`[«“"]|\b(?:` + [
  `(?:afirm|asegur|declar|explic|senal|coment|mencion|indic|anunci|llam|critic|reproch|acus|culp|denunci|vot|pregunt|contest|reclam|solicit|rechaz|apoy|opin|consider|interpel|insult|amenaz|felicit|disculp|elogi|atac|nombr|cit|pronunci|plante|recuerd|record|conden|lament)${AR}`,
  "dij(?:o|eron)|dic(?:e|en|iendo)|dich[oa]s?|dec(?:ia|ian|ir)|habl(?:o|aron|ado|aba|aban)",
  "pid(?:e|en|io|ieron|iendo)|ped(?:ido|ia|ian|ir)|exig(?:e|en|io|ieron|ido|ia)|sost(?:iene|ienen|uvo|uvieron|enido)",
  "admit(?:e|en|io|ieron|ido)|reconoc(?:e|en|io|ieron|ido)|promet(?:e|en|io|ieron|ido)|comprometi(?:o|eron|do)|nieg(?:a|an)|neg(?:o|aron|ado|aba)|desm(?:iente|ienten|intio|entido)",
  "prop(?:one|onen|uso|usieron|uesto)|def(?:iende|ienden|endio|endieron|endido)|op(?:one|onen|uso|usieron|uesto)|respond(?:e|en|io|ieron|ido)|alud(?:e|en|io|ido)|ref(?:iere|ieren|irio|erido)|quier(?:e|en)|queri(?:a|an)|cre(?:e|en|ia|ian|yo|ido)",
  "frases?|citas?|palabras?|declaraciones|discursos?|lemas?|eslogan|promesas?|propuestas?|preguntas?",
].join("|") + String.raw`)\b`);

const DEBATE = "(?:debate|entrevista|conversacion|coloquio|tertulia|cara a cara)";
/** The programme being heard, not just any interview: "en el debate", "durante esta entrevista", "en debate". */
const HERE = new RegExp(String.raw`\b(?:en|durante) (?:(?:el|este|ese|la|esta|esa) )?(?:propi[oa] |mism[oa] )?${DEBATE}\b`);

/** "Durante el debate, " and who spoke, with a description between commas at most. */
const WHO = String.raw`^(?:(?:en|durante) [^,;:]{3,80}, )?([^,;:.]{2,70}?)(?:, [^,;:.]{2,60},)? (?:ha |habia )?`;
const ADVERBS = "(?:(?:exactamente|literalmente|textualmente|efectivamente|publicamente|expresamente) )*";
const THIS_PHRASE = String.raw`(?:(?:est|es)as? (?:mismas? )?(?:frases?|palabras|afirmacion(?:es)?|declaracion(?:es)?|citas?|acusacion(?:es)?|expresion|intervencion)|dich[oa]s? (?:frase|palabras|afirmacion|declaracion|cita)|la(?:s)? (?:misma )?(?:frase|cita|palabras))\b`;
/** "Ada Colau pronunció [exactamente] esta frase…" */
const SAID_PHRASE = new RegExp(
  WHO + String.raw`(?:pronunci|formul|realiz|lanz|emple|utiliz|us|expres|dirigi|dij|hizo|hecho|dicho)(?:o|ado|do)? ${ADVERBS}${THIS_PHRASE}`,
);
/** "Ada Colau lo dijo [así] en el debate", "Lo dijo Ada Colau en el debate", "La frase fue pronunciada por…" */
const SAID_IT = [
  new RegExp(WHO.replace("(?:ha |habia )?", "") + String.raw`lo (?:ha )?(?:dijo|dicho|afirmo|afirmado|aseguro|asegurado|declaro|declarado)\b`),
  /^(?:asi )?lo (?:ha )?(?:dijo|dicho|afirmo|afirmado|aseguro|asegurado|declaro|declarado)()\b/,
  /^(?:la|esta|esa|dicha) (?:frase|cita|afirmacion|declaracion)([^,;:.]{0,30}?) (?:(?:fue|ha sido) (?:pronunciada|dicha|formulada|realizada)|la (?:pronuncio|dijo|formulo)|corresponde a)\b/,
];
/** "Ada Colau afirmó en el debate que…", "Ada Colau dijo que … durante el debate" */
const SAID_THAT = new RegExp(
  WHO + String.raw`(?:dijo|dicho|(?:afirm|asegur|declar|senal|mencion|record|denunci|critic|reproch)(?:o|ado)|sostuvo|sostenido|defendi(?:o|do)|repiti(?:o|do))\b([^,;:.]{0,80}?) que `,
);

/** Another clause, a check or a source of data: the summary may say more than that it was said. */
const VERDICT_WORDS = /\b(?:pero|aunque|sino|sin embargo|no obstante|mientras|segun|conforme|en realidad|ciert[oa]s?|verdad|verdader[oa]s?|fals[oa]s?|correct[oa]s?|incorrect[oa]s?|errone[oa]s?|bas(?:ado|ada|andose)|apoyandose|(?:respald|confirm|desmient|desmint|contradi|coincid|corrobor|aval|acredit|demuestr|demostr|prueb|reflej|constat|evidenci)\w*)\b/;
const DATA_WORDS = /\b(?:datos?|cifras?|estadisticas?|oficial(?:es)?|informes?|estudios?|registros?|censo|encuestas?|ine|epa|boe|cis|eurostat|ministerio|banco|airef|tribunal(?:es)?|sentencias?|leyes|ley|decreto|miles|millon(?:es)?|por ciento|mayoria|mitad|tercio|doble|triple)\b|%/g;
/** After a comma, only more about how and where it was said. */
const ABOUT_SAYING = /^(?:dirigid[oa]|dirigiendose|interpelando|reprochando|criticando|respondiendo|en respuesta|refiriendose|frente a|contra|durante|en (?:el|la|un|una|su) |ante|celebrad[oa]|emitid[oa]|organizad[oa]|televisad[oa])/;
const MONTH = "(?:enero|febrero|marzo|abril|mayo|junio|julio|agosto|septiembre|octubre|noviembre|diciembre)";
/** "26 de noviembre", "de 2026", "el 26N", "a 4": numbers that only place the programme. "2000 viviendas" is not one. */
const DATES = new RegExp(String.raw`\b(?:\d{1,2} de ${MONTH}|(?:de|del|en) (?:19|20)\d\d(?= (?:en|por|de|del|entre|sobre|ante|frente|contra|con)\b|[,;:]|$)|\d{1,2}[anj]|a [2-9])\b(?![.,]\d)`, "g");

const plain = (s: string) => stripAccents(s).toLowerCase().replace(/\s+/g, " ").trim().replace(/\.$/, "");
const numbers = (s: string) => s.replace(DATES, " ").match(/\d+(?:[.,]\d+)*/g) ?? [];

/** Whether the part that tells what was said, or how, brings nothing that a source could have added. */
function addsNothing(rest: string, claim = ""): boolean {
  if (VERDICT_WORDS.test(rest)) return false;
  const known = new Set(numbers(claim));
  if (numbers(rest).some((n) => !known.has(n))) return false;
  if ((rest.match(DATA_WORDS) ?? []).some((w) => !claim.includes(w))) return false;
  if (/ y /.test(rest) && !/ y /.test(claim)) return false;
  return rest.split(/[,;:.](?!\d)/).slice(1).every((part) => !part.trim() || ABOUT_SAYING.test(part.trim()));
}

/** Whether the claim is that somebody said, asked, criticised or voted something, rather than a fact about the world. */
export function aboutWords(input: Pick<VerifyInput, "claim" | "about">): boolean {
  return input.about ? input.about === "dicho" : ABOUT_WORDS.test(plain(input.claim));
}

/** Whether the only thing a summary proves is that the claim was uttered, when the claim is not about that. */
export function onlySaid(input: Pick<VerifyInput, "claim" | "about">, label: Label, summary: string): boolean {
  if (label === "sin_datos" || aboutWords(input)) return false;
  const claim = plain(input.claim);
  // What goes between quotation marks is the phrase itself.
  const text = plain(summary.replace(/«[^»]*»|“[^”]*”|"[^"]*"/g, (q) => (/[\p{L}\d]/u.test(q) ? "que eso" : "")));
  const who = (m: RegExpExecArray) => !/\b(?:no|nunca|jamas|tampoco|nadie|ni|que|cuando|porque|como|si|donde)\b/.test(m[1]!);
  const phrase = SAID_PHRASE.exec(text) ?? (HERE.test(text) ? SAID_IT.map((r) => r.exec(text)).find(Boolean) : undefined);
  if (phrase) {
    const rest = text.slice(phrase[0].length).replace(/^[\s:,]*que eso/, "");
    return who(phrase) && !/\b(?:que|cuy[oa]s?|donde|porque|como)\b/.test(rest) && addsNothing(`${phrase[1]}${rest}`);
  }
  // Told in other words it could be about something else, so only a "verdadero" resting on it is discarded.
  const told = label === "respaldado" && HERE.test(text) ? SAID_THAT.exec(text) : null;
  return !!told && who(told) && addsNothing(`${told[1]}${told[2]} ${text.slice(told[0].length)}`, claim);
}
