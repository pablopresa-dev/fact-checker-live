import { createContext, createElement, useContext, type ReactNode } from "react";
import { LABEL_TEXT, TOPIC_TEXT, type Label, type Topic, type UiLocale } from "@fcl/shared";

export type { UiLocale };

const LocaleContext = createContext<UiLocale>("es");

export function LocaleProvider({ locale, children }: { locale: UiLocale; children: ReactNode }) {
  return createElement(LocaleContext.Provider, { value: locale }, children);
}

export function useLocale(): UiLocale {
  return useContext(LocaleContext);
}

/** Derives the UI locale from the user's language setting and browser preference. */
export function resolveLocale(language: "ES" | "EN" | "Auto", navLang?: string): UiLocale {
  if (language === "EN") return "en";
  if (language === "ES") return "es";
  const detected = navLang ?? (typeof navigator !== "undefined" ? navigator.language : "");
  return detected.toLowerCase().startsWith("en") ? "en" : "es";
}

/** Reads an explicit `?lang=en` or `?lang=es` override from the query string. */
export function initialLanguageFromUrl(search?: string): "ES" | "EN" | undefined {
  const raw = new URLSearchParams(search ?? (typeof window !== "undefined" ? window.location.search : "")).get("lang")?.toLowerCase();
  if (raw === "en") return "EN";
  if (raw === "es") return "ES";
  return undefined;
}

export function localeTag(locale: UiLocale = "es"): string {
  return locale === "en" ? "en-US" : "es-ES";
}

export function quote(text: string, locale: UiLocale = "es"): string {
  return locale === "en" ? `“${text}”` : `«${text}»`;
}

const EN_LABELS: Record<Label, string> = {
  respaldado: "True",
  en_parte: "Debatable",
  contradicho: "False",
  sin_datos: "Not enough data",
};

export function labelText(label: Label, locale: UiLocale = "es"): string {
  return locale === "en" ? EN_LABELS[label] : LABEL_TEXT[label];
}

const EN_TOPICS: Record<Topic, string> = {
  politica: "Politics",
  economia: "Economy",
  historia: "History",
  ciencia: "Science",
  salud: "Health",
  tecnologia: "Technology",
  sociedad: "Society",
  geografia: "Geography",
  cultura: "Culture",
  deporte: "Sports",
  otros: "Other topics",
};

export function topicText(topic: Topic, locale: UiLocale = "es"): string {
  return locale === "en" ? EN_TOPICS[topic] : TOPIC_TEXT[topic];
}

export function tr<T>(locale: UiLocale, es: T, en: T): T {
  return locale === "en" ? en : es;
}
