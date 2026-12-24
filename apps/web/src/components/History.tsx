import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Claim, Label, Speaker, UiLocale } from "@fcl/shared";
import { QuienLoDijo, type Personas } from "../features/numeros/QuienLoDijo";
import { fraseGuardado, type Guardado } from "../features/numeros/useGuardado";
import { labelText, useLocale } from "../lib/i18n";
import { Logo } from "./Logo";
import { labelOf, plural, speakerName, whoSaid, type Place } from "./model";
import type { Span } from "./report-text";
import { Choice } from "./Settings";
import { Status } from "./Status";
import type { FactCheck } from "./useFactCheck";
import { useBackStep } from "./useBackStep";
import type { Listening } from "./useListening";
import { Cite, EntryMore, EntrySources, EntryText, Time, VerdictWord, toneOf } from "./Verdict";

/** Not in TypeScript's DOM library yet: https://developer.mozilla.org/docs/Web/API/CloseWatcher */
declare global {
  interface Window {
    CloseWatcher?: new () => { onclose: (() => void) | null; destroy(): void };
  }
}

export type HistoryView = "columnas" | "orden";
type Group = Label | "pendiente";
type Column = Exclude<Label, "sin_datos">;

const COLUMNS: Column[] = ["contradicho", "en_parte", "respaldado"];
const groupOf = (c: Claim): Group => (c.status === "done" ? labelOf(c) : "pendiente");
const isColumn = (g: Group): g is Column => g !== "sin_datos" && g !== "pendiente";

export function spanText(claims: number, span?: Span, locale: UiLocale = "es"): string {
  const en = locale === "en";
  const count = plural(claims, en ? "claim" : "dato", en ? "claims" : "datos");
  if (!span) return `${count}.`;
  const minutes = Math.round((span.to - span.from) / 60_000);
  if (en) return `${minutes < 1 ? "Less than a minute" : plural(minutes, "minute", "minutes")}, ${count}.`;
  return `${minutes < 1 ? "Menos de un minuto" : plural(minutes, "minuto", "minutos")}, ${count}.`;
}

export type EntryActions = Pick<FactCheck, "canCheck" | "check" | "canDeepen" | "deepen">;

interface EntriesProps {
  claims: Claim[];
  all: Claim[];
  fc: EntryActions;
  /** Who said it, for whoever wants to note it down: under the claim, or with the details. */
  who?: (claim: Claim) => ReactNode;
  details?: (claim: Claim) => ReactNode;
}

/** Which entries have their details open, and what each one can do. */
function useEntries({ all, fc }: Pick<EntriesProps, "all" | "fc">, onAct?: (c: Claim) => void) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  return (claim: Claim) => ({
    claim,
    all,
    canCheck: fc.canCheck(claim),
    canDeepen: fc.canDeepen(claim),
    onCheck: () => {
      onAct?.(claim);
      fc.check(claim.id);
    },
    onDeepen: () => {
      onAct?.(claim);
      fc.deepen(claim.id);
    },
    open: open.has(claim.id),
    onOpen: (on: boolean) =>
      setOpen((old) => {
        if (old.has(claim.id) === on) return old;
        const next = new Set(old);
        if (on) next.add(claim.id);
        else next.delete(claim.id);
        return next;
      }),
  });
}

/** One after another, with the time in front. */
export function Ordered({ claims, who: whoOf, details, onAct, ...rest }: EntriesProps & { onAct?: (c: Claim) => void }) {
  const locale = useLocale();
  const entry = useEntries(rest, onAct);
  return (
    <ol className="ordered">
      {claims.map((c) => {
        const who = whoSaid(c, locale);
        return (
          <li key={c.id} className={`entry ${toneOf(c)}`}>
            <Time claim={c} />
            <div>
              {who ? <p className="who">{who}</p> : null}
              <Cite claim={c} />
              {whoOf?.(c)}
            </div>
            <div className="entry-text">
              <VerdictWord claim={c} />
              <EntryText claim={c} all={rest.all} />
            </div>
            <div className="entry-sources">
              <EntrySources claim={c} />
            </div>
            <div className="entry-more">
              <EntryMore {...entry(c)}>{details?.(c)}</EntryMore>
            </div>
          </li>
        );
      })}
    </ol>
  );
}

interface Props {
  fc: FactCheck;
  listening: Listening;
  claims: Claim[];
  place: Place;
  personas: Personas;
  guardado: Guardado;
  view: HistoryView;
  onView: (view: HistoryView) => void;
  onClose: () => void;
}

/** The whole conversation. It keeps listening meanwhile. */
export function History({ fc, listening, claims, place, personas, guardado, view, onView, onClose }: Props) {
  const locale = useLocale();
  const en = locale === "en";
  const [voice, setVoice] = useState<Speaker | "todos">("todos");
  const [column, setColumn] = useState<Column>("contradicho");
  const title = useRef<HTMLHeadingElement>(null);
  /** The entry somebody asked to check: if its verdict changes column, it is followed there. */
  const asked = useRef<{ id: string; group: Group }>(undefined);
  const entry = useEntries({ all: claims, fc }, (c) => (asked.current = { id: c.id, group: groupOf(c) }));

  useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, []);

  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // Where it exists it is also the back gesture of the phone, which would otherwise leave the page.
    if (window.CloseWatcher) {
      const watcher = new window.CloseWatcher();
      watcher.onclose = () => close.current();
      return () => watcher.destroy();
    }
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && !document.querySelector("dialog[open]") && close.current();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  useBackStep(true, onClose);

  useLayoutEffect(() => {
    const follow = asked.current;
    const now = follow && claims.find((c) => c.id === follow.id);
    if (!now || groupOf(now) === follow.group) return;
    follow.group = groupOf(now);
    if (view !== "columnas") return;
    if (isColumn(follow.group)) setColumn(follow.group);
    // Its element is another one now. If the focus went with the old one, it goes to the new one.
    if (document.activeElement === document.body)
      requestAnimationFrame(() => document.getElementById(`entry-${follow.id}`)?.focus({ preventScroll: true }));
  }, [claims, view]);

  const voices = [
    ["todos", en ? "All voices" : "Todas las voces"],
    ["yo", speakerName("yo", locale)],
    ["llamada", speakerName("llamada", locale)],
  ] as const;
  const views = [
    ["columnas", en ? "By verdict" : "Por conclusión"],
    ["orden", en ? "In order" : "En orden"],
  ] as const;
  const heard = claims.filter((c) => voice === "todos" || c.speaker === voice || c.attribution === "dudosa");
  const of = (g: Group) => heard.filter((c) => groupOf(c) === g);
  const asides = [["sin_datos", labelText("sin_datos", locale)], ["pendiente", en ? "Pending" : "Pendientes"]] as const;

  const quien = (c: Claim) => <QuienLoDijo claim={c} place={place} personas={personas} />;

  const item = (c: Claim, className: string) => {
    const who = whoSaid(c, locale);
    return (
      <article key={c.id} id={`entry-${c.id}`} tabIndex={-1} className={`entry ${className}`}>
        <p className="who">
          {who ? <span>{who}</span> : null}
          <Time claim={c} />
        </p>
        <Cite claim={c} />
        {c.status === "done" ? null : <VerdictWord claim={c} />}
        <EntryText claim={c} all={claims} />
        <EntrySources claim={c} />
        <EntryMore {...entry(c)}>{quien(c)}</EntryMore>
      </article>
    );
  };

  return (
    <main className="page history">
      <header className="top">
        <h1>
          <Logo />
        </h1>
        <div className="top-right">
          <button type="button" className="quiet" onClick={onClose}>
            {en ? (
              <>
                Back<span className="wide-only">&nbsp;to conversation</span>
              </>
            ) : (
              <>
                Volver<span className="wide-only">&nbsp;a la conversación</span>
              </>
            )}
          </button>
        </div>
      </header>
      <div className="head">
        <div>
          <h2 ref={title} tabIndex={-1}>
            {en ? "This conversation" : "Esta conversación"}
          </h2>
          <p>
            <Status fc={fc} listening={listening} />
            {spanText(heard.length, fc.span, locale)} {fraseGuardado(guardado, locale)}
          </p>
        </div>
        <div className="head-right">
          {place === "llamada" ? <Choice name={en ? "Who said it" : "Quién lo dijo"} options={voices} value={voice} onChange={setVoice} /> : null}
          <Choice name={en ? "View" : "Cómo verlo"} options={views} value={view} onChange={onView} />
        </div>
      </div>

      {view === "orden" ? (
        heard.length ? (
          <Ordered claims={heard} all={claims} fc={fc} details={quien} />
        ) : (
          <p className="who">{en ? "Nothing so far." : "Nada por ahora."}</p>
        )
      ) : (
        <>
          <Choice
            className="tabs"
            name={en ? "Verdict" : "Conclusión"}
            options={COLUMNS.map((l) => [l, `${labelText(l, locale)} ${of(l).length}`] as const)}
            value={column}
            onChange={setColumn}
          />
          <div className="columns">
            {COLUMNS.map((l) => (
              <section key={l} className={`${l} ${l === column ? "current" : ""}`}>
                <h3>
                  {labelText(l, locale)} <span>{of(l).length}</span>
                </h3>
                {of(l).length ? of(l).map((c) => item(c, "card")) : <p className="who">{en ? "Nothing so far." : "Nada por ahora."}</p>}
              </section>
            ))}
          </div>
          {asides.map(([g, name]) =>
            of(g).length ? (
              <section key={g} className="aside pending">
                <h3>
                  {name} <span>{of(g).length}</span>
                </h3>
                <div>{of(g).map((c) => item(c, ""))}</div>
              </section>
            ) : null,
          )}
        </>
      )}
    </main>
  );
}
