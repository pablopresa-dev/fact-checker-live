import type { Source, SourceLean, UiLocale } from "@fcl/shared";
import { useLocale } from "../lib/i18n";
import { stanceText } from "./model";
import { safeUrl } from "./report-text";

const LEAN_NAME: Record<UiLocale, Record<SourceLean, string>> = {
  es: {
    oficial: "oficial",
    izquierda: "de izquierda",
    centro: "de centro",
    derecha: "de derecha",
    local: "local",
    especializado: "especializada",
    otro: "sin clasificar",
  },
  en: {
    oficial: "official",
    izquierda: "left-leaning",
    centro: "center",
    derecha: "right-leaning",
    local: "local",
    especializado: "specialist",
    otro: "unclassified",
  },
};

/** What kind of sources there are, in words. Undefined when none of them is classified. */
export function kindsOf(sources: Source[], locale: UiLocale = "es"): string | undefined {
  const counts = new Map<SourceLean, number>();
  for (const s of sources) counts.set(s.lean ?? "otro", (counts.get(s.lean ?? "otro") ?? 0) + 1);
  if (!counts.size || (counts.size === 1 && counts.has("otro"))) return undefined;
  return [...counts].map(([lean, n]) => `${LEAN_NAME[locale][lean]} (${n})`).join(", ");
}

const sentence = (text: string) => `${text[0]!.toUpperCase()}${text.slice(1)}.`;

/** Under each source, its literal words when they could be checked in the page. Without them, nothing is made up. */
export function SourcesList({ sources, name }: { sources: Source[]; name?: string }) {
  const locale = useLocale();
  if (!sources.length) return null;
  const label = name ?? (locale === "en" ? "Sources" : "Fuentes");
  return (
    <ul className="sources" aria-label={label}>
      {sources.map((s, i) => {
        const url = safeUrl(s.url);
        const kind = s.tag ?? (s.lean && s.lean !== "otro" ? sentence(LEAN_NAME[locale][s.lean]).slice(0, -1) : undefined);
        return (
          <li key={`${s.url}-${i}`}>
            {url ? (
              <a href={url} target="_blank" rel="noreferrer noopener">
                {s.title}
              </a>
            ) : (
              s.title
            )}
            {kind ? <small>{kind}</small> : null}
            {s.quote ? (
              <p>
                <q cite={s.url}>{s.quote}</q> {s.stance ? sentence(stanceText(s.stance, locale)) : null}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

/**
 * Google's search suggestions, which its terms ask to show unchanged next to the result. It is somebody else's HTML, so
 * it lives in a frame without scripts or access to this page; <base> only makes its links open in another tab.
 */
export function SearchSuggestions({ html }: { html: string }) {
  const en = useLocale() === "en";
  return (
    <iframe
      className="suggestions"
      title={en ? "Suggested searches by Google" : "Búsquedas sugeridas por Google"}
      sandbox="allow-popups allow-popups-to-escape-sandbox"
      referrerPolicy="no-referrer"
      srcDoc={`<!doctype html><base target="_blank"><body style="margin:0">${html}`}
    />
  );
}
