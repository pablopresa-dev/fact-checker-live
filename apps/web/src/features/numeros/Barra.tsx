import { useLayoutEffect, useRef, useState } from "react";
import { LABEL_TEXT, type Guess } from "@fcl/shared";
import { LABEL_ICON } from "../../components/model";
import { MINIMO, VEREDICTOS, cifra, type Cuenta } from "./calculo";

interface Props {
  /** What the bar is about, for screen readers. */
  nombre: string;
  cuenta: Cuenta;
  /** The big one says the word and the number too. */
  grande?: boolean;
  elegido?: Guess;
  onElegir: (v: Guess) => void;
}

/** What a label needs, in times the size of its letter. Narrower segments put it outside. */
const CABE = { grande: 6.4, fila: 4.3 };

/** 100 % stacked, always in the same order. No label is ever cut: the one that does not fit goes below. */
export function Barra({ nombre, cuenta, grande = false, elegido, onElegir }: Props) {
  const bar = useRef<HTMLDivElement>(null);
  /** The width of the bar in times the size of its letter, so that it also holds with large text. */
  const [width, setWidth] = useState(0);

  useLayoutEffect(() => {
    const el = bar.current;
    if (!el) return;
    const measure = () => setWidth(el.clientWidth / parseFloat(getComputedStyle(el).fontSize));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const present = VEREDICTOS.filter((v) => cuenta[v]);
  const fits = (v: Guess) => (width * cuenta[v]) / cuenta.total >= (grande ? CABE.grande : CABE.fila);
  const outside = present.filter((v) => !fits(v));
  const figure = (v: Guess) => (grande && cuenta.total >= MINIMO ? `${cuenta[v]} (${cifra(cuenta, v)})` : cifra(cuenta, v));
  const spoken = (v: Guess) => `${nombre}, ${LABEL_TEXT[v]}: ${cuenta[v]} de ${cuenta.total}${cuenta.total >= MINIMO ? `, ${cifra(cuenta, v)}` : ""}`;

  const button = (v: Guess, className: string, content: React.ReactNode, style?: React.CSSProperties) => (
    <button
      key={v}
      type="button"
      className={`${className} num-${v}`}
      style={style}
      aria-label={spoken(v)}
      title={`${LABEL_TEXT[v]}: ${cuenta[v]} de ${cuenta.total}`}
      aria-pressed={elegido === v}
      onClick={() => onElegir(v)}
    >
      {content}
    </button>
  );

  return (
    <div className={grande ? "num-barra num-grande" : "num-barra"}>
      <div ref={bar} className="num-tiras">
        {present.map((v) =>
          button(
            v,
            "num-tira",
            <span className="num-relleno">
              {fits(v) ? (
                <>
                  <b>
                    <i aria-hidden="true">{LABEL_ICON[v]}</i> {grande ? LABEL_TEXT[v] : figure(v)}
                  </b>
                  {grande ? <span>{figure(v)}</span> : null}
                </>
              ) : null}
            </span>,
            { flexGrow: cuenta[v] },
          ),
        )}
      </div>
      {outside.length ? (
        <div className="num-fuera">
          {outside.map((v) =>
            button(
              v,
              "num-suelta",
              <>
                <i aria-hidden="true">{LABEL_ICON[v]}</i> {LABEL_TEXT[v]} {figure(v)}
              </>,
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}
