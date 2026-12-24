import { chargeSearch } from "../limits.ts";
import type { Label, Source, UiLocale } from "@fcl/shared";
import { config } from "../config.ts";
import { isSameClaim, stripAccents } from "../text.ts";
import { looksTechnical } from "./google.ts";
import { classifySource, isFactChecker, normalizeHost } from "./lean.ts";
import { isPublicUrl } from "./safe-url.ts";
import { assertedAsFact, dependsOnSpeaker, isStableClaim, sameFact } from "./same-claim.ts";
import type { VerifyInput } from "./types.ts";

/**
 * Reviews published by human fact-checkers, through the Google Fact Check Tools API (claims:search, v1alpha1).
 * https://developers.google.com/fact-check/tools/api/reference/rest/v1alpha1/claims/search
 */
const API = "https://factchecktools.googleapis.com/v1alpha1/claims:search";

/** The fields used from the API's Claim and ClaimReview. All of them are optional there. */
interface ApiClaim {
  text?: string;
  claimReview?: ({
    url?: string;
    reviewDate?: string;
    textualRating?: string;
    languageCode?: string;
  } | null)[];
}

export interface FactCheckMatch {
  /** The reviewed claim is this one and its rating has one meaning here. */
  direct?: { label: Label; summary: string; explanation: string; sources: Source[] };
  /** Reviews about the same matter, to show apart from the verifier's own sources. */
  related: Source[];
}

/** Ratings that mean exactly one of our labels. «Engañoso», «sin pruebas» or «falta contexto» do not. */
const RATINGS: Record<string, Label> = {
  falso: "contradicho",
  "es falso": "contradicho",
  "totalmente falso": "contradicho",
  bulo: "contradicho",
  "es un bulo": "contradicho",
  verdadero: "respaldado",
  "es verdadero": "respaldado",
  cierto: "respaldado",
  "es cierto": "respaldado",
  verdad: "respaldado",
  "verdad a medias": "en_parte",
  "media verdad": "en_parte",
  "parcialmente verdadero": "en_parte",
  "parcialmente cierto": "en_parte",
};

const EN_RATINGS: Record<string, Label> = {
  true: "respaldado", false: "contradicho", "half true": "en_parte", "half-true": "en_parte",
  "partly true": "en_parte", "partially true": "en_parte",
};

export function ratingLabel(rating: string, locale: UiLocale = "es"): Label | undefined {
  const key = stripAccents(rating.toLowerCase()).replace(/[.!«»"“”]/g, "").replace(/\s+/g, " ").trim();
  const ratings = locale === "en" ? EN_RATINGS : RATINGS;
  return Object.hasOwn(ratings, key) ? ratings[key] : undefined;
}

export function factCheckEnabled(): boolean {
  return config.factCheck && config.factCheckApiKey !== "";
}

/** What somebody in the conversation says about themselves is not sent: no published review is about it. */
export function worthLookingUp(input: VerifyInput): boolean {
  return !dependsOnSpeaker(input.claim, input.locale);
}

/** Rejects on a timeout, a network failure or an API error; the caller carries on without this lane. */
export async function searchFactChecks(input: VerifyInput, signal?: AbortSignal): Promise<FactCheckMatch> {
  const url = `${API}?${new URLSearchParams({ query: input.claim.slice(0, 300), languageCode: input.locale ?? "es", pageSize: "10" })}`;
  const deadline = AbortSignal.timeout(config.factCheckTimeoutMs);
  // The key goes in a header, so it cannot end up in a log together with the address.
  chargeSearch();
  const res = await fetch(url, {
    headers: { "X-Goog-Api-Key": config.factCheckApiKey },
    redirect: "error",
    signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
  });
  if (!res.ok) {
    await res.body?.cancel();
    throw new Error(`Fact Check respondió ${res.status}`);
  }
  return matchFactChecks(input, await res.json());
}

/**
 * A direct verdict needs all of it: a dated past claim that was said as a fact, a review of that same claim by a known
 * human fact-checker, in the selected language, and a rating with one meaning. If several reviews match, all must agree.
 */
export function matchFactChecks(input: VerifyInput, body: unknown): FactCheckMatch {
  const en = input.locale === "en";
  const claims = (body as { claims?: unknown } | null)?.claims;
  const today = input.today ?? new Date().toISOString().slice(0, 10);
  const stable = isStableClaim(input.claim, today, input.locale) && assertedAsFact(input.claim, input.quote, input.locale);
  const exact: { label?: Label; reviewed: string; rating: string; name: string; date?: string; source: Source }[] = [];
  const related: Source[] = [];
  for (const claim of Array.isArray(claims) ? (claims as (ApiClaim | null)[]) : []) {
    const reviewed = claim?.text;
    if (typeof reviewed !== "string" || !Array.isArray(claim?.claimReview)) continue;
    const same = sameFact(reviewed, input.claim, input.locale);
    if (!same && !isSameClaim(reviewed, input.claim)) continue;
    for (const review of claim.claimReview) {
      const url = review?.url;
      if (typeof url !== "string" || !isPublicUrl(url)) continue;
      const cls = classifySource(url, input.locale);
      const rating = typeof review?.textualRating === "string" ? review.textualRating.trim() : "";
      if (!isFactChecker(cls.tag) || !rating || rating.length > 80 || looksTechnical(rating)) continue;
      const matches = typeof review?.languageCode === "string" && (en ? /^en\b/i : /^es\b/i).test(review.languageCode);
      if (en && !matches) continue;
      const day = typeof review?.reviewDate === "string" ? review.reviewDate.slice(0, 10) : "";
      const date = /^\d{4}-\d{2}-\d{2}$/.test(day) ? day : undefined;
      // In a replay of an old recording, a later review could not have been known that day.
      if (date && date > today) continue;
      const name = normalizeHost(url);
      const title = en ? `${name}: “${rating}”` : `${name}: «${rating}»`;
      const source: Source = { title: `${title}${date ? ` (${date})` : ""}`, url, lean: cls.lean, tag: cls.tag };
      if (related.length < 2 && !related.some((s) => s.url === url)) related.push(source);
      if (same && stable) {
        exact.push({ label: matches ? ratingLabel(rating, input.locale) : undefined, reviewed, rating, name, date, source });
      }
    }
  }
  const first = exact[0];
  if (!first?.label || looksTechnical(first.reviewed) || exact.some((e) => e.label !== first.label)) return { related };
  return {
    related,
    direct: {
      label: first.label,
      summary: en ? `${first.name} rated this claim “${first.rating}”.` : `${first.name} ya revisó esta afirmación y la calificó de «${first.rating}».`,
      explanation: en
        ? `Claim reviewed${first.date ? ` on ${first.date}` : ""}: “${first.reviewed.slice(0, 300)}”. This rating comes from the fact-checker’s original review.`
        : `Afirmación revisada: «${first.reviewed.slice(0, 300)}»${first.date ? `, con fecha ${first.date}` : ""}. La valoración es del verificador, no de una búsqueda nueva.`,
      sources: exact.map((e) => e.source).filter((s, i, all) => all.findIndex((o) => o.url === s.url) === i).slice(0, 4),
    },
  };
}
