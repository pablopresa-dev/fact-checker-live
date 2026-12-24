import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Claim, Guess } from "@fcl/shared";
import { PuntoDeEncuentro } from "../features/encuentro/PuntoDeEncuentro";
import { Barra } from "../features/numeros/Barra";
import { conclusion, cuentaDe } from "../features/numeros/calculo";
import { cuentan } from "../features/numeros/datos";
import { GuardarResultados } from "../features/numeros/GuardarResultados";
import { QuienLoDijo, type Personas } from "../features/numeros/QuienLoDijo";
import { fraseGuardado, type Guardado } from "../features/numeros/useGuardado";
import { labelText, useLocale } from "../lib/i18n";
import { Ordered, spanText, type EntryActions } from "./History";
import { Logo } from "./Logo";
import { labelOf, plural, type Place } from "./model";
import { Report } from "./Report";
import { summaryOrder } from "./summary-text";
import { useBackStep } from "./useBackStep";
import type { FactCheck } from "./useFactCheck";

interface Props {
  fc: EntryActions & Pick<FactCheck, "span" | "server" | "ground" | "wrapUp">;
  claims: Claim[];
  place: Place;
  personas: Personas;
  guardado: Guardado;
  /** Notices and connection problems, common to every screen. */
  alerts?: ReactNode;
  onNumbers: () => void;
  onBack: () => void;
  onNew: () => void;
}

export function Summary({ fc, claims, place, personas, guardado, alerts, onNumbers, onBack, onNew }: Props) {
  const { span } = fc;
  const locale = useLocale();
  const en = locale === "en";
  const [reporting, setReporting] = useState(false);
  /** The verdict chosen in the bar: the list shows only its claims. */
  const [filter, setFilter] = useState<{ label: Guess; follow?: string }>();
  const title = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLHeadingElement>(null);
  const done = summaryOrder(claims);
  const counted = cuentan(claims);
  const count = cuentaDe(claims);
  const pending = claims.length - done.length;
  const rectified = done.length - counted.length;
  // A deep check can change the verdict. Keep the open card mounted even if it leaves its group.
  const followed = filter?.follow && done.find((c) => c.id === filter.follow);
  const only = followed && labelOf(followed) !== filter?.label ? undefined : filter?.label;
  const shown = only ? done.filter((c) => counted.includes(c) && labelOf(c) === only) : done;

  useBackStep(true, onBack);
  useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, []);

  const choose = (label: Guess) => {
    const next = label === only ? undefined : label;
    setFilter(next && { label: next });
    if (next) list.current?.scrollIntoView({ block: "start" });
  };

  return (
    <main className="page summary">
      <header className="top">
        <h1>
          <Logo />
        </h1>
        <div className="top-right">
          <button type="button" className="quiet" onClick={onBack}>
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
          <button type="button" className="quiet" onClick={onNew}>
            {en ? "Start another" : "Empezar otra"}
          </button>
        </div>
      </header>
      <div className="alerts">{alerts}</div>

      <section className="result" aria-labelledby="result">
        <h2 id="result" ref={title} tabIndex={-1}>
          {done.length
            ? conclusion(count, locale)
            : en
              ? "No claims were checked in this conversation."
              : "No hay ningún dato comprobado en esta conversación."}
        </h2>
        {count.total ? <Barra nombre={en ? "In this conversation" : "En esta conversación"} cuenta={count} grande elegido={only} onElegir={choose} /> : null}
        <p>
          {count.total && count.sin_datos
            ? en
              ? `And ${count.sin_datos} with not enough data, excluded from percentages. `
              : `Y ${count.sin_datos} sin datos, fuera de los porcentajes. `
            : ""}
          {rectified
            ? en
              ? `${rectified} rectified and not counted. `
              : `${plural(rectified, "se rectificó y no cuenta", "se rectificaron y no cuentan")}. `
            : ""}
          {pending
            ? en
              ? `${pending} still unchecked. `
              : `${plural(pending, "sigue", "siguen")} sin comprobar. `
            : ""}
          {spanText(claims.length, span, locale)} {fraseGuardado(guardado, locale)}
        </p>
      </section>

      <PuntoDeEncuentro claims={claims} estado={fc.ground} conectado={fc.server === "open"} principal={!reporting} onBuscar={() => fc.wrapUp("ground")} />

      {done.length ? (
        <section className="said-list" aria-labelledby="said-list">
          <div className="side">
            <h2 id="said-list" ref={list} tabIndex={-1}>
              {only
                ? en
                  ? `${labelText(only, locale)}: ${shown.length} of ${done.length}`
                  : `${labelText(only, locale)}: ${shown.length} de ${done.length}`
                : en
                  ? "Checked claims"
                  : "Datos comprobados"}
            </h2>
            {only ? (
              <button type="button" onClick={() => setFilter(undefined)}>
                {en ? "Show all" : "Ver todos"}
              </button>
            ) : null}
          </div>
          <Ordered
            claims={shown}
            all={claims}
            fc={fc}
            onAct={(c) => only && setFilter({ label: only, follow: c.id })}
            who={(c) => <QuienLoDijo claim={c} place={place} personas={personas} />}
          />
        </section>
      ) : null}

      <GuardarResultados guardado={guardado} onVer={onNumbers} />

      <div className="actions">
        {claims.length && !reporting ? (
          <button type="button" className="btn" onClick={() => setReporting(true)}>
            {en ? "Prepare report" : "Preparar informe"}
          </button>
        ) : null}
        <button type="button" className="btn" id="to-numbers" onClick={onNumbers}>
          {en ? "In numbers" : "En números"}
        </button>
      </div>
      {reporting ? (
        <>
          <Report claims={claims} span={span} place={place} />
          <p className="hint">
            {en ? "If you go back to the conversation, the report starts over." : "Si vuelves a la conversación, el informe se empieza de nuevo."}
          </p>
        </>
      ) : null}
    </main>
  );
}
