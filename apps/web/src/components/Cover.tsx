import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { flushSync } from "react-dom";
import type { UiLocale } from "@fcl/shared";
import { useLocale } from "../lib/i18n";
import { FONT_SAMPLE, Said, actsFor, plain, type Act, type Names } from "./acts";
import { Logo } from "./Logo";
import type { Place } from "./model";
import { Show, type Scene } from "./show";

const NAMES: Record<UiLocale, Record<Place, Names>> = {
  es: { persona: ["Marta", "Tú"], llamada: ["La llamada", "Tú"] },
  en: { persona: ["The table", "You"], llamada: ["The call", "You"] },
};

const reduced = window.matchMedia("(prefers-reduced-motion: reduce)");
const onReduced = (fn: () => void) => {
  reduced.addEventListener("change", fn);
  return () => reduced.removeEventListener("change", fn);
};

const Words = ({ text }: { text: string }) =>
  text.split(" ").flatMap((word, i) => [
    i ? " " : "",
    <span key={`${text}-${i}`} className="word">
      {word}
    </span>,
  ]);

interface Props {
  place: Place;
  /** Only for the preview: start with this act finished and paused. */
  frozen?: number;
  /** Next to the pause button. */
  menu: ReactNode;
  children: ReactNode;
}

/** The first screen, with a made-up discussion that shows what the app does. It uses no microphone and makes no sound. */
export function Cover({ place, frozen, menu, children }: Props) {
  const locale = useLocale();
  const still = useSyncExternalStore(onReduced, () => reduced.matches);
  const [scene, setScene] = useState<Scene>({ act: frozen ?? 0, stage: "voices", shouts: 0, run: 0 });
  const [playing, setPlaying] = useState(frozen === undefined);
  const stage = useRef<HTMLElement>(null);
  const show = useRef<Show>(undefined);
  const call = place === "llamada";
  const now = useRef({ call, playing, still, frozen });
  now.current = { call, playing, still, frozen };

  useEffect(() => {
    const element = stage.current!;
    const s = new Show(
      element,
      (change) => flushSync(() => setScene((old) => ({ ...old, ...change }))),
      frozen ?? 0,
      frozen !== undefined,
      now.current.playing && !document.hidden,
      still,
    );
    let size = [0, 0];
    let timer: ReturnType<typeof setTimeout>;
    // It is laid out again from the start when the room changes.
    const resize = new ResizeObserver(() => {
      const next = [element.clientWidth, element.clientHeight];
      if (next.every((v, i) => Math.abs(v - size[i]!) < 2)) return;
      size = next;
      clearTimeout(timer);
      timer = setTimeout(() => s.start(now.current.call), 180);
    });
    const visibility = () => s.setPlaying(now.current.playing && !document.hidden);
    let gone = false;
    // The letters decide every size: wait for them, or go on without them if they do not arrive.
    void document.fonts
      .load(FONT_SAMPLE)
      .catch(() => {})
      .then(() => {
        if (gone) return;
        size = [element.clientWidth, element.clientHeight];
        show.current = s;
        s.start(now.current.call);
        resize.observe(element);
        document.addEventListener("visibilitychange", visibility);
      });
    return () => {
      gone = true;
      show.current = undefined;
      s.stop();
      clearTimeout(timer);
      resize.disconnect();
      document.removeEventListener("visibilitychange", visibility);
    };
  }, [still, frozen]);

  useEffect(() => show.current?.setPlaying(playing && !document.hidden), [playing]);

  const shown = useRef(place);
  useEffect(() => {
    if (shown.current === place) return;
    shown.current = place;
    // Out of the effect: the show updates the page at once, and React does not let that happen inside one.
    queueMicrotask(() => {
      show.current?.skipSeen();
      show.current?.start(place === "llamada");
    });
  }, [place]);

  const shownLocale = useRef(locale);
  useEffect(() => {
    if (shownLocale.current === locale) return;
    shownLocale.current = locale;
    // When running (or reduced-motion), restart the current act so call window sizing and word animations match the new language.
    if (now.current.playing || now.current.still) {
      queueMicrotask(() => show.current?.start(now.current.call));
    }
  }, [locale]);

  const names = NAMES[locale][place];
  const act = actsFor(locale)[scene.act]!;
  const data = scene.stage === "data";
  /** In a call the shouts take the place of the phrase, each one in its window. */
  const shoutOf = (side: number) => (call ? act.shouts.findLast((_, k) => k < scene.shouts && k % 2 === side) : undefined);
  const loud = call && scene.stage === "voices" && scene.shouts ? (scene.shouts - 1) % 2 : undefined;

  return (
    <main className="cover" data-place={place} data-stage={scene.stage} data-shouts={call ? 0 : scene.shouts}>
      <header className="top">
        <h1>
          <Logo />
        </h1>
        <div className="top-right">
          {still ? null : (
            <button
              type="button"
              className="quiet"
              aria-label={
                locale === "en"
                  ? playing ? "Pause the demo" : "Resume the demo"
                  : playing ? "Pausar la demostración" : "Seguir con la demostración"
              }
              onClick={() => setPlaying(!playing)}
            >
              <svg viewBox="0 0 20 20" width="18" height="18" aria-hidden="true">
                <path fill="currentColor" d={playing ? "M4 3h4v14H4zM12 3h4v14h-4z" : "M5 2.5 17 10 5 17.5z"} />
              </svg>
            </button>
          )}
          {menu}
        </div>
      </header>
      <p className="sr-only">
        {locale === "en"
          ? "Example demo: two people argue over a fact, pause, and a card appears with the fact, what each one got right, a chart, and the source."
          : "Demostración con ejemplos: dos personas discuten por un dato, se callan y sale una tarjeta con el dato, en qué acertaba cada una, un gráfico y la fuente."}
      </p>
      <section ref={stage} className="stage" aria-hidden="true">
        {[0, 1].map((side) => (
          <div
            key={side}
            className={`voice ${side ? "b" : "a"} ${loud === side ? "loud" : ""} ${data && call ? "small" : ""}`}
            hidden={data && !call}
          >
            <b className="name">
              <i />
              <span>{names[side]}</span>
            </b>
            <p className="phrase">
              <Words key={scene.run} text={shoutOf(side) ?? plain(act.said[side]!)} />
            </p>
          </div>
        ))}
        {call
          ? null
          : act.shouts.slice(0, scene.shouts).map((text, k) => (
              <div key={`${scene.run}-${k}`} className={`shout s${k} ${k % 2 ? "b" : "a"}`}>
                <span>{text}</span>
              </div>
            ))}
        {data ? <Solution key={`${scene.run}-${locale}`} act={act} names={names} /> : null}
        <i className="dot a" />
        <i className="dot b" />
      </section>
      {children}
    </main>
  );
}

/** What each one said, with what was wrong crossed out, and the fact. */
function Solution({ act, names }: { act: Act; names: Names }) {
  const { said, short, rest, credit, room, chart } = act;
  const figure = useRef<HTMLElement>(null);
  const [size, setSize] = useState<[number, number]>();
  const [bare, setBare] = useState(false);
  useLayoutEffect(() => {
    const { clientWidth: w, clientHeight: h } = figure.current!;
    // Without room for letters that can be read there is no chart, and the answer takes only what it needs.
    if (h >= room[w < 760 ? 1 : 0]) setSize([w, h]);
    else setBare(true);
  }, [room]);
  return (
    <div className={`solution ${bare ? "bare" : ""}`}>
      <div className="said">
        {names.map((name, k) => (
          <div key={name}>
            <b>{name}</b>
            <p>
              <Said parts={said[k]!} />
            </p>
          </div>
        ))}
      </div>
      <div className="answer">
        <p className="short">
          <Logo /> <Words text={short} />
        </p>
        <p className="rest">
          <Words text={rest} />
        </p>
        <figure ref={figure} className="chart">
          {size ? <svg viewBox={`0 0 ${size[0]} ${size[1]}`}>{chart(...size, names)}</svg> : null}
        </figure>
        <p className="credit">{credit}</p>
      </div>
    </div>
  );
}
