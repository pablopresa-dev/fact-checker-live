import { useLayoutEffect, useRef, useState } from "react";
import type { Guess } from "@fcl/shared";
import { GUESSES, LABEL_ICON } from "../../components/model";
import { labelText, useLocale } from "../../lib/i18n";
import { MINIMO, cifra, type Cuenta } from "./calculo";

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
  const locale = useLocale();
  const en = locale === "en";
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

  const present = GUESSES.filter((v) => cuenta[v]);
  const fits = (v: Guess) => (width * cuenta[v]) / cuenta.total >= (grande ? CABE.grande : CABE.fila);
  const outside = present.filter((v) => !fits(v));
  const figure = (v: Guess) => (grande && cuenta.total >= MINIMO ? `${cuenta[v]} (${cifra(cuenta, v, locale)})` : cifra(cuenta, v, locale));
  const ofWord = en ? "of" : "de";
  const spoken = (v: Guess) =>
    `${nombre}, ${labelText(v, locale)}: ${cuenta[v]} ${ofWord} ${cuenta.total}${cuenta.total >= MINIMO ? `, ${cifra(cuenta, v, locale)}` : ""}`;

  const button = (v: Guess, className: string, content: React.ReactNode, style?: React.CSSProperties) => (
    <button
      key={v}
      type="button"
      className={`${className} ${v}`}
      style={style}
      aria-label={spoken(v)}
      title={`${labelText(v, locale)}: ${cuenta[v]} ${ofWord} ${cuenta.total}`}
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
                    <i aria-hidden="true">{LABEL_ICON[v]}</i> {grande ? labelText(v, locale) : figure(v)}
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
                <i aria-hidden="true">{LABEL_ICON[v]}</i> {labelText(v, locale)} {figure(v)}
              </>,
            ),
          )}
        </div>
      ) : null}
    </div>
  );
}
