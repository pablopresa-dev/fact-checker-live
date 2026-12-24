import { useRef, type ReactNode } from "react";
import type { Claim, UiLocale, VerdictFrom } from "@fcl/shared";
import { Acierto, Pronostico } from "../features/pronostico/Pronostico";
import { sePuedeDecir } from "../features/pronostico/logica";
import type { Pronostico as Pronosticos } from "../features/pronostico/usePronosticos";
import { BotonCompartir } from "../features/tarjeta/Compartir";
import { labelText, localeTag, quote, useLocale } from "../lib/i18n";
import { Joining, Logo } from "./Logo";
import { closed, deepText, factOf, gapText, labelOf, pendingText, perplexityUrl, rectifiedText, unconfirmedText, whoSaid } from "./model";
import { SearchSuggestions, SourcesList, kindsOf } from "./Sources";

const timeByLocale: Record<UiLocale, Intl.DateTimeFormat> = {
  es: new Intl.DateTimeFormat(localeTag("es"), { hour: "2-digit", minute: "2-digit" }),
  en: new Intl.DateTimeFormat(localeTag("en"), { hour: "2-digit", minute: "2-digit" }),
};

/** The class that gives the word of the verdict its color. */
export const toneOf = (c: Claim) => (c.status === "done" ? labelOf(c) : "pending");

export const Time = ({ claim: c }: { claim: Claim }) => {
  const locale = useLocale();
  return <time dateTime={new Date(c.createdAt).toISOString()}>{timeByLocale[locale].format(c.createdAt)}</time>;
};

export const Cite = ({ claim: c, as: Tag = "p" }: { claim: Claim; as?: "p" | "h2" | "span" }) => {
  const locale = useLocale();
  return <Tag className="cite">{quote(closed(c.claim), locale)}</Tag>;
};

/** The verdict as the end of the name of the app: «De hecho: falso.» Without a verdict there is no fact to announce. */
export function Verdict({ claim: c }: { claim: Claim }) {
  const locale = useLocale();
  if (c.status !== "done") return <p className="verdict plain">{pendingText(c, locale)}</p>;
  return (
    <p className="verdict">
      <Logo /> {labelText(labelOf(c), locale).toLowerCase()}.
    </p>
  );
}

/** Only the word, for the lists. */
export const VerdictWord = ({ claim: c, as: Tag = "p" }: { claim: Claim; as?: "p" | "span" }) => {
  const locale = useLocale();
  return <Tag className="verdict">{c.status === "done" ? labelText(labelOf(c), locale) : pendingText(c, locale)}</Tag>;
};

/** The short form of a disagreement, for the views that have no room for its reasons. It is never left out. */
export function Disagreement({ claim: c, as: Tag = "p" }: { claim: Claim; as?: "p" | "span" }) {
  const locale = useLocale();
  if (!c.second) return null;
  return (
    <Tag className="disagrees">
      {locale === "en" ? "A second check disagrees: " : "Una segunda comprobación no coincide: "}
      <b className={c.second.label}>{labelText(c.second.label, locale).toLowerCase()}</b>
    </Tag>
  );
}

/** Somebody rectified: the claim that was corrected and the one that corrects it both say so. */
export function Rectified({ claim: c, all }: { claim: Claim; all: Claim[] }) {
  const locale = useLocale();
  const later = rectifiedText(c, all, locale);
  return (
    <>
      {later ? <p className="who rectified">{later}</p> : null}
      {c.corrects ? <p className="who rectified">{locale === "en" ? "Corrects what was said earlier." : "Corrige lo dicho antes."}</p> : null}
    </>
  );
}

function Block({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="block">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

/** A question to ask at the table. */
export function Question({ text }: { text: string }) {
  const en = useLocale() === "en";
  return (
    <Block title={en ? "To clarify" : "Para aclararlo"}>
      <p>{text}</p>
    </Block>
  );
}

/** To go on asking elsewhere, with or without a question of its own. One per claim. */
function AskPerplexity({ claim: c }: { claim: Claim }) {
  const locale = useLocale();
  const en = locale === "en";
  const label = en ? "Ask Perplexity" : "Preguntar en Perplexity";
  return (
    <a
      className="btn"
      href={perplexityUrl(c.claim, c.question, locale)}
      target="_blank"
      rel="noopener noreferrer"
      aria-label={`${label} (${en ? "opens in a new tab" : "se abre en una pestaña nueva"})`}
    >
      {label}
    </a>
  );
}

function SecondCheck({ claim: c }: { claim: Claim }) {
  const en = useLocale() === "en";
  if (!c.second) return null;
  return (
    <>
      <p>{closed(c.second.summary)}</p>
      <SourcesList sources={c.second.sources} name={en ? "Second check sources" : "Fuentes de la segunda comprobación"} />
    </>
  );
}

function Related({ claim: c }: { claim: Claim }) {
  const en = useLocale() === "en";
  if (!c.related?.length) return null;
  return (
    <Block title={en ? "Fact-checkers who covered this" : "Verificadores que han tratado el tema"}>
      <SourcesList sources={c.related} name={en ? "Fact-checker articles" : "Artículos de verificadores"} />
    </Block>
  );
}

/** «Profundizar» and what comes of it, always in the same place and without letting go of the focus. Perplexity and «Compartir» go next to it. */
function Deep({ claim: c, canDeepen, onDeepen }: Pick<ClaimProps, "claim" | "canDeepen" | "onDeepen">) {
  const locale = useLocale();
  const en = locale === "en";
  const box = useRef<HTMLDivElement>(null);
  const { deep } = c;
  const again = deep?.status === "error" || deep?.status === "kept";
  if (c.status !== "done") return null;
  return (
    <div className="deep" ref={box} tabIndex={-1}>
      <div role="status">
        {deep?.status === "running" ? (
          <p className="reading">
            <Joining />
            {en ? "Reading full pages… This may take up to 40 seconds." : "Leyendo páginas completas… Puede tardar hasta 40 segundos."}
          </p>
        ) : deep?.status === "done" ? (
          <Block title={en ? "Checked in depth" : "Comprobado a fondo"}>
            <p>{deepText(c, locale)}</p>
          </Block>
        ) : deep?.note ? (
          <p>{deep.note}</p>
        ) : c.doubtful && !c.second ? (
          <p>{en ? "The sources don't make it completely clear." : "Las fuentes no lo dejan del todo claro."}</p>
        ) : null}
      </div>
      <div className="row">
        {canDeepen ? (
          <button
            type="button"
            className="btn"
            title={en ? "Reads full pages. May take up to 40 seconds." : "Lee páginas completas. Puede tardar hasta 40 segundos."}
            onClick={() => {
              // The button is about to go: the focus waits for the result here.
              box.current?.focus({ preventScroll: true });
              onDeepen();
            }}
          >
            {again ? (en ? "Deep check again" : "Profundizar otra vez") : en ? "Deep check" : "Profundizar"}
          </button>
        ) : null}
        <AskPerplexity claim={c} />
        <BotonCompartir claim={c} />
      </div>
    </div>
  );
}

/** Whether the other check has anything to add. */
function Completing({ claim: c }: { claim: Claim }) {
  const locale = useLocale();
  const en = locale === "en";
  if (c.completing)
    return (
      <p className="reading" role="status">
        <Joining />
        {en ? "Second check running…" : "Segunda comprobación en marcha…"}
      </p>
    );
  return c.unconfirmed ? <p>{unconfirmedText(c.unconfirmed, locale)}</p> : null;
}

const FROM_TEXT: Record<UiLocale, Record<VerdictFrom, string>> = {
  es: {
    fast: "Veredicto de la comprobación rápida.",
    deep: "Veredicto tras leer páginas completas.",
    factcheck: "Veredicto de un verificador humano.",
    cache: "Veredicto de una comprobación anterior de hoy.",
  },
  en: {
    fast: "Verdict from the fast check.",
    deep: "Verdict after reading full pages.",
    factcheck: "Verdict from a human fact-checker.",
    cache: "Verdict from an earlier check today.",
  },
};

/** For whoever wants to know more: it must not compete with the verdict. */
function Small({ claim: c }: { claim: Claim }) {
  const locale = useLocale();
  const en = locale === "en";
  const repeats = c.repeats ?? [];
  const last = repeats.at(-1);
  const kinds = kindsOf(c.sources, locale);
  return (
    <>
      {c.second?.explanation ? (
        <p>
          {en ? "Second check: " : "Segunda comprobación: "}
          {c.second.explanation}
        </p>
      ) : null}
      {c.passageGap ? <p>{gapText(c.passageGap, locale)}</p> : null}
      {kinds ? (
        <p>
          {en ? "Source types: " : "Tipos de fuente: "}
          {kinds}.
        </p>
      ) : null}
      {c.from ? <p>{FROM_TEXT[locale][c.from]}</p> : null}
      {c.note ? <p>{c.note}</p> : null}
      <p>
        {en ? "Heard: " : "Se ha oído: "}
        {quote(c.quote, locale)}
      </p>
      {last ? (
        <p>
          {en ? (
            <>
              Repeated {repeats.length === 1 ? "once" : `${repeats.length} times`}
              {last.speaker ? `, last by ${last.speaker === "yo" ? "you" : "the call"}` : ""}: {quote(last.quote, locale)}
            </>
          ) : (
            <>
              Repetido {repeats.length === 1 ? "una vez" : `${repeats.length} veces`}
              {last.speaker ? `, la última por ${last.speaker === "yo" ? "ti" : "la llamada"}` : ""}: {quote(last.quote, locale)}
            </>
          )}
        </p>
      ) : null}
    </>
  );
}

export interface ClaimProps {
  claim: Claim;
  /** Every claim of the session, to find the one that corrects this. */
  all: Claim[];
  canCheck: boolean;
  onCheck: () => void;
  canDeepen: boolean;
  onDeepen: () => void;
}

const CheckButton = ({ claim: c, canCheck, onCheck }: Pick<ClaimProps, "claim" | "canCheck" | "onCheck">) => {
  const en = useLocale() === "en";
  return canCheck ? (
    <button type="button" className="btn" onClick={onCheck}>
      {c.status === "error" ? (en ? "Retry" : "Reintentar") : en ? "Check" : "Comprobar"}
    </button>
  ) : null;
};

/** What can be done about a claim without a verdict. If the check failed, Perplexity is the way out. */
const PendingActions = (props: Pick<ClaimProps, "claim" | "canCheck" | "onCheck">) =>
  props.claim.status === "error" ? (
    <div className="row">
      <CheckButton {...props} />
      <AskPerplexity claim={props.claim} />
    </div>
  ) : (
    <CheckButton {...props} />
  );

/** An explanation longer than this waits in «Más detalles». */
const SHORT = 240;

/** The one to read from across the table. */
export function Lead({ onDismiss, pronostico, ...props }: ClaimProps & { onDismiss: () => void; pronostico: Pronosticos }) {
  const locale = useLocale();
  const en = locale === "en";
  const { claim: c } = props;
  const who = whoSaid(c, locale);
  return (
    <article>
      <div className="who-line">
        <p className="who">
          {who ? `${who}, ` : null}
          <Time claim={c} />
        </p>
        <button
          type="button"
          className="quiet"
          onClick={onDismiss}
          aria-label={en ? `Dismiss from screen: ${c.claim}` : `Quitar de la pantalla: ${c.claim}`}
        >
          {en ? "Dismiss" : "Quitar"}
        </button>
      </div>
      <Fact {...props} pronostico={pronostico} />
    </article>
  );
}

/** What was said and what it is, whole. `pronostico`: ask for a guess while it is being checked. */
export function Fact({ pronostico, ...props }: ClaimProps & { pronostico?: Pronosticos }) {
  const locale = useLocale();
  const en = locale === "en";
  const { claim: c, all } = props;
  const done = c.status === "done";
  const long = (c.explanation?.length ?? 0) > SHORT;
  const left = c.sources.length > 0 || c.searchSuggestions || c.question || c.related?.length;
  return (
    <div className={toneOf(c)}>
      <Cite claim={c} as="h2" />
      <Rectified claim={c} all={all} />
      {c.status === "checking" ? (
        <div className="sheet">
          {pronostico && sePuedeDecir(c) ? (
            <Pronostico claim={c} pronostico={pronostico} />
          ) : (
            <p className="watching">
              <Joining />
              {en ? "Checking…" : "Comprobando…"}
            </p>
          )}
        </div>
      ) : !done ? (
        <div className="sheet">
          <Verdict claim={c} />
          {c.note && c.note !== pendingText(c, locale) ? <p className="why">{c.note}</p> : null}
          <PendingActions {...props} />
          {c.question ? (
            <div className="more">
              <Question text={c.question} />
            </div>
          ) : null}
        </div>
      ) : (
        <div className="sheet arrive">
          {pronostico ? <Acierto claim={c} pronostico={pronostico} /> : null}
          <Verdict claim={c} />
          <p className="why">{factOf(c, locale)}</p>
          {c.explanation && !long ? <p className="explains">{c.explanation}</p> : null}
          {c.second ? (
            <section className="second" aria-label={en ? "Second check" : "Segunda comprobación"}>
              <Disagreement claim={c} />
              <SecondCheck claim={c} />
            </section>
          ) : null}
          <div className="more">
            {left ? (
              <div>
                {c.sources.length ? (
                  <Block title={en ? "Sources" : "Fuentes"}>
                    <SourcesList sources={c.sources} />
                  </Block>
                ) : null}
                {c.searchSuggestions ? <SearchSuggestions html={c.searchSuggestions} /> : null}
                {c.question ? <Question text={c.question} /> : null}
                <Related claim={c} />
              </div>
            ) : null}
            <div>
              {c.consensus ? (
                <Block title={en ? "What they say" : "Qué dicen"}>
                  <p>{c.consensus}</p>
                </Block>
              ) : null}
              <Completing claim={c} />
              <Deep {...props} />
            </div>
          </div>
          <details className="details">
            <summary>{en ? "More details" : "Más detalles"}</summary>
            <div className="details-in">
              {long ? <p>{c.explanation}</p> : null}
              <Small claim={c} />
            </div>
          </details>
        </div>
      )}
    </div>
  );
}

/** The other cards, in short. Each one is a button that takes the big place. */
export function Short({ claim: c, onPick }: { claim: Claim; onPick: () => void }) {
  const locale = useLocale();
  const en = locale === "en";
  const fact = factOf(c, locale);
  return (
    <li className={toneOf(c)}>
      <button type="button" id={`short-${c.id}`} onClick={onPick}>
        <Cite claim={c} as="span" />
        <VerdictWord claim={c} as="span" />
        {fact ? <span className="why">{fact}</span> : null}
        <Disagreement claim={c} as="span" />
        {c.deep?.status === "running" ? (
          <span className="why">{en ? "Reading full pages…" : "Leyendo páginas completas…"}</span>
        ) : null}
      </button>
    </li>
  );
}

/** What an entry of the history says of a claim. */
export function EntryText({ claim: c, all }: Pick<ClaimProps, "claim" | "all">) {
  const locale = useLocale();
  const fact = factOf(c, locale);
  return (
    <>
      <Rectified claim={c} all={all} />
      {fact ? <p className="why">{fact}</p> : null}
      {c.explanation ? <p className="explains">{c.explanation}</p> : null}
      {c.status === "candidate" && c.note ? <p className="explains">{c.note}</p> : null}
      <Disagreement claim={c} />
    </>
  );
}

export function EntrySources({ claim: c }: { claim: Claim }) {
  return (
    <>
      <SourcesList sources={c.sources} />
      {c.status === "done" && c.searchSuggestions ? <SearchSuggestions html={c.searchSuggestions} /> : null}
    </>
  );
}

interface EntryMoreProps extends ClaimProps {
  open: boolean;
  onOpen: (open: boolean) => void;
  /** At the start of the details. */
  children?: ReactNode;
}

/** The rest, and what can still be done about it. */
export function EntryMore({ open, onOpen, children, ...props }: EntryMoreProps) {
  const en = useLocale() === "en";
  const { claim: c } = props;
  return (
    <>
      <PendingActions {...props} />
      <details className="details" open={open} onToggle={(e) => onOpen(e.currentTarget.open)}>
        <summary>{en ? "More details" : "Más detalles"}</summary>
        <div className="details-in">
          {children}
          {c.consensus ? (
            <Block title={en ? "What they say" : "Qué dicen"}>
              <p>{c.consensus}</p>
            </Block>
          ) : null}
          {c.second ? (
            <Block title={en ? "Second check" : "Segunda comprobación"}>
              <SecondCheck claim={c} />
            </Block>
          ) : null}
          {c.question ? <Question text={c.question} /> : null}
          <Related claim={c} />
          <Completing claim={c} />
          <Deep {...props} />
          <Small claim={c} />
        </div>
      </details>
    </>
  );
}
