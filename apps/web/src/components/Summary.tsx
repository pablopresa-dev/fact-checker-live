import { useEffect, useRef, useState, type ReactNode } from "react";
import { LABEL_TEXT, type Claim, type Guess } from "@fcl/shared";
import { PuntoDeEncuentro, type EstadoEncuentro } from "../features/encuentro/PuntoDeEncuentro";
import { Barra } from "../features/numeros/Barra";
import { conclusion, cuentaDe } from "../features/numeros/calculo";
import { cuentan } from "../features/numeros/datos";
import { GuardarResultados } from "../features/numeros/GuardarResultados";
import { QuienLoDijo, type Personas } from "../features/numeros/QuienLoDijo";
import { fraseGuardado, type Guardado } from "../features/numeros/useGuardado";
import { Ordered, spanText } from "./History";
import { Logo } from "./Logo";
import { labelOf, plural, type Place } from "./model";
import { Report } from "./Report";
import type { Span } from "./report-text";
import { summaryOrder } from "./summary-text";
import { useBackStep } from "./useBackStep";

interface Props {
  claims: Claim[];
  /** From the first thing heard to the last one. */
  span?: Span;
  place: Place;
  personas: Personas;
  guardado: Guardado;
  encuentro: EstadoEncuentro;
  /** There is a connection to look for the common ground through. */
  connected: boolean;
  /** Notices and connection problems, common to every screen. */
  alerts?: ReactNode;
  onGround: () => void;
  onNumbers: () => void;
  onBack: () => void;
  onNew: () => void;
}

export function Summary({ claims, span, place, personas, guardado, encuentro, connected, alerts, onGround, onNumbers, onBack, onNew }: Props) {
  const [reporting, setReporting] = useState(false);
  /** The verdict chosen in the bar: the list shows only its claims. */
  const [only, setOnly] = useState<Guess>();
  const title = useRef<HTMLHeadingElement>(null);
  const list = useRef<HTMLHeadingElement>(null);
  const done = summaryOrder(claims);
  const counted = cuentan(claims);
  const count = cuentaDe(claims);
  const pending = claims.length - done.length;
  const rectified = done.length - counted.length;
  const shown = only ? done.filter((c) => counted.includes(c) && labelOf(c) === only) : done;

  useBackStep(true, onBack);
  useEffect(() => {
    window.scrollTo(0, 0);
    title.current?.focus({ preventScroll: true });
  }, []);

  const choose = (label: Guess) => {
    const next = label === only ? undefined : label;
    setOnly(next);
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
            Volver<span className="wide-only">&nbsp;a la conversación</span>
          </button>
          <button type="button" className="quiet" onClick={onNew}>
            Empezar otra
          </button>
        </div>
      </header>
      <div className="alerts">{alerts}</div>

      <section className="result" aria-labelledby="result">
        <h2 id="result" ref={title} tabIndex={-1}>
          {done.length ? conclusion(count) : "No hay ningún dato comprobado en esta conversación."}
        </h2>
        {count.total ? <Barra nombre="En esta conversación" cuenta={count} grande elegido={only} onElegir={choose} /> : null}
        <p>
          {count.total && count.sin_datos ? `Y ${count.sin_datos} sin datos, fuera de los porcentajes. ` : ""}
          {rectified ? `${plural(rectified, "se rectificó y no cuenta", "se rectificaron y no cuentan")}. ` : ""}
          {pending ? `${plural(pending, "sigue", "siguen")} sin comprobar. ` : ""}
          {spanText(claims.length, span)} {fraseGuardado(guardado)}
        </p>
      </section>

      <PuntoDeEncuentro claims={claims} estado={encuentro} conectado={connected} principal={!reporting} onBuscar={onGround} />

      {done.length ? (
        <section className="said-list" aria-labelledby="said-list">
          <div className="side">
            <h2 id="said-list" ref={list} tabIndex={-1}>
              {only ? `${LABEL_TEXT[only]}: ${shown.length} de ${done.length}` : "Datos comprobados"}
            </h2>
            {only ? (
              <button type="button" onClick={() => setOnly(undefined)}>
                Ver todos
              </button>
            ) : null}
          </div>
          <Ordered claims={shown} all={claims} who={(c) => <QuienLoDijo claim={c} place={place} personas={personas} />} />
        </section>
      ) : null}

      <GuardarResultados guardado={guardado} onVer={onNumbers} />

      <div className="actions">
        {claims.length && !reporting ? (
          <button type="button" className="btn" onClick={() => setReporting(true)}>
            Preparar informe
          </button>
        ) : null}
        <button type="button" className="btn" id="to-numbers" onClick={onNumbers}>
          En números
        </button>
      </div>
      {reporting ? (
        <>
          <Report claims={claims} span={span} place={place} />
          <p className="hint">Si vuelves a la conversación, el informe se empieza de nuevo.</p>
        </>
      ) : null}
    </main>
  );
}
