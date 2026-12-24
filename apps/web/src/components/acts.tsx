import type { ReactNode } from "react";
import type { UiLocale } from "@fcl/shared";

/** `cut`: what was wrong in the sentence. `right`: what was right. */
type Part = string | { cut: string } | { right: string };

export interface Act {
  /** What each one says: the other person first, then «Tú». */
  said: [Part[], Part[]];
  /** Goes after the name of the app: «De hecho: …». */
  short: string;
  rest: string;
  credit: string;
  /** Height the chart needs, in a wide card and in a narrow one. With less it is left out. */
  room: [wide: number, narrow: number];
  chart: (width: number, height: number, names: Names) => ReactNode;
  shouts: [string, string, string, string];
}

export type Names = readonly [other: string, you: string];

export const plain = (parts: Part[]) => parts.map((p) => (typeof p === "string" ? p : "cut" in p ? p.cut : p.right)).join("");

export const Said = ({ parts }: { parts: Part[] }) =>
  parts.map((p, i) => (typeof p === "string" ? p : "cut" in p ? <s key={i}>{p.cut}</s> : <mark key={i}>{p.right}</mark>));

const between = (min: number, value: number, max: number) => Math.max(min, Math.min(value, max));

const FONT = '"Schibsted Grotesk Variable"';
export const FONT_SAMPLE = `800 40px ${FONT}`;
let pencil: CanvasRenderingContext2D | null | undefined;
function lengthOf(text: string, size: number, weight = 500): number {
  pencil ??= document.createElement("canvas").getContext("2d");
  if (!pencil) return text.length * size * 0.55;
  pencil.font = `${weight} ${size}px ${FONT}`;
  return pencil.measureText(text).width;
}

const INK = "var(--ink)";
const SOFT = "var(--soft)";
const BRAND = "var(--brand)";
const PALE = "var(--pale)";

interface TextProps {
  x: number;
  y: number;
  size: number;
  weight?: number;
  fill?: string;
  anchor?: "start" | "middle" | "end";
  children: ReactNode;
}
const Text = ({ x, y, size, weight = 500, fill = INK, anchor = "start", children }: TextProps) => (
  <text className="appear" x={x} y={y} textAnchor={anchor} fontSize={size} fontWeight={weight} fill={fill}>
    {children}
  </text>
);

function Arrow({ from, to, y, width }: { from: number; to: number; y: number; width: number }) {
  const way = Math.sign(to - from);
  const head = width * 2.8;
  return (
    <>
      <path className="trace" pathLength="1" d={`M${from} ${y}H${to - way * width * 0.6}`} stroke={SOFT} strokeWidth={width} fill="none" />
      <path
        className="appear"
        d={`M${to - way * head} ${y - head * 0.85}L${to} ${y}L${to - way * head} ${y + head * 0.85}`}
        stroke={SOFT}
        strokeWidth={width}
        fill="none"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </>
  );
}

/**
 * Eurostat nrg_pc_204, first half of 2026, homes using 2,500-4,999 kWh, all taxes included: the 27 countries of the EU.
 * Each one put Spain at one end, and it is in the middle.
 */
const ELECTRICITY = [
  0.1139, 0.1268, 0.1341, 0.1816, 0.1985, 0.2023, 0.2118, 0.2118, 0.2162, 0.2367, 0.2375, 0.2401, 0.2415, 0.244, 0.2485, 0.2509, 0.2688,
  0.2694, 0.2836, 0.2884, 0.2999, 0.3062, 0.3142, 0.326, 0.3575, 0.3618, 0.3871,
];
const SPAIN = 0.2509;
const EU_AVERAGE = 0.2832;

function electricity(W: number, H: number, [other, you]: Names, locale: UiLocale = "es"): ReactNode {
  const en = locale === "en";
  const narrow = W < 640;
  const small = narrow ? 14 : between(15, H * 0.075, 20);
  const big = narrow ? 17 : between(22, Math.min(H * 0.14, W * 0.05), 38);
  const top = big * 0.8;
  const twoRows = narrow && H >= 128;
  const yFigures = H - small * 1.4;
  const from = top + (twoRows ? 27 : big * 0.4);
  const to = yFigures - small * 1.15;
  const middle = (from + to) / 2;

  // The biggest dots with which the 27 countries fit, stacked without touching.
  let r = narrow ? 6 : between(10, H * 0.06, 19);
  let R = r * 1.9;
  let x = (v: number) => v;
  let dots: [number, number][] = [];
  for (; r >= 2.5; r -= 0.5) {
    R = r * 1.9;
    const margin = R;
    x = (v) => margin + ((v - 0.1139) / (0.3871 - 0.1139)) * (W - 2 * margin);
    dots = [];
    let reach = R;
    for (const v of ELECTRICITY) {
      if (v === SPAIN) continue;
      const cx = x(v);
      let dy = 0;
      for (let k = 0; ; k++) {
        dy = (k % 2 ? -1 : 1) * Math.ceil(k / 2) * (r * 2 + 2.5);
        if (dots.every((d) => Math.hypot(d[0] - cx, d[1] - dy) >= r * 2 + 1.5) && Math.hypot(x(SPAIN) - cx, dy) >= r + R + 2) break;
      }
      dots.push([cx, dy]);
      reach = Math.max(reach, Math.abs(dy) + r);
    }
    if (reach <= (to - from) / 2) break;
  }

  const spain = x(SPAIN);
  const average = x(EU_AVERAGE);
  const label = en ? "Spain €0.25" : "España 0,25 €";
  const half = lengthOf(label, big, 800) / 2;
  const names = narrow ? 14 : small + 2;
  const youSaid = en ? "You said here" : "Tú decías aquí";
  const otherSaid = en ? `${other} said here` : `${other} decía aquí`;
  const long = !narrow && Math.max(lengthOf(youSaid, names, 700), lengthOf(otherSaid, names, 700)) < Math.min(spain, W - spain) - half - 60;
  const left = long ? youSaid : you;
  const right = long ? otherSaid : other;
  // On a phone the names have a row of their own.
  const yNames = twoRows ? top + 21 : top;
  const yArrows = twoRows ? yNames - 5 : top - big * 0.3;
  const gap = twoRows ? 9 : half + 10;
  const width = narrow ? 2 : 2.5;
  const arrows = [
    { from: lengthOf(left, names, 700) + 8, to: spain - gap },
    { from: W - lengthOf(right, names, 700) - 8, to: spain + gap },
  ];
  // Either both arrows or none.
  const fit = arrows.every((a, i) => (a.to - a.from) * (i ? -1 : 1) >= width * 2.8 * 1.5);
  const marks = en
    ? ([
        [0, "start", "€0.11", "Hungary"],
        [average, "middle", "€0.28", narrow ? "average" : "EU average"],
        [W, "end", "€0.39", "Ireland"],
      ] as const)
    : ([
        [0, "start", "0,11 €", "Hungría"],
        [average, "middle", "0,28 €", narrow ? "media" : "media de la UE"],
        [W, "end", "0,39 €", "Irlanda"],
      ] as const);

  return (
    <>
      <Text x={0} y={yNames} size={names} weight={700}>{left}</Text>
      <Text x={W} y={yNames} size={names} weight={700} anchor="end">{right}</Text>
      {fit ? arrows.map((a) => <Arrow key={a.from} {...a} y={yArrows} width={width} />) : null}
      <path className="appear" d={`M${average} ${from}V${to}`} stroke={SOFT} strokeWidth="2" strokeDasharray="2 5" strokeLinecap="round" />
      {dots.map(([cx, dy], i) => (
        <circle key={i} className="appear" cx={cx} cy={middle + dy} r={r} fill={INK} fillOpacity=".24" />
      ))}
      <circle className="appear" cx={spain} cy={middle} r={R} fill={BRAND} />
      <Text x={spain} y={top} size={big} weight={800} fill={BRAND} anchor="middle">{label}</Text>
      {marks.map(([at, anchor, figure, name]) => (
        <g key={name}>
          <Text x={at} y={yFigures} size={small} weight={700} anchor={anchor}>{figure}</Text>
          <Text x={at} y={H - small * 0.15} size={small} fill={SOFT} anchor={anchor}>{name}</Text>
        </g>
      ))}
    </>
  );
}

/** Hours per worker (OECD 2025: 1,632.7 and 1,332.2) and output per hour (Eurostat 2025, EU = 100: 97.2 and 124.1). Bars from zero. */
function hours(W: number, H: number, [other, you]: Names, locale: UiLocale = "es"): ReactNode {
  const en = locale === "en";
  const narrow = W < 760;
  const gutter = narrow ? 0 : between(36, W * 0.045, 72);
  const w = narrow ? W : (W - gutter) / 2;
  const h = narrow ? (H - 10) / 2 : H;
  const size = narrow ? between(14, Math.min(W * 0.03, H * 0.08), 20) : between(15, H * 0.085, 22);
  const title = size * (narrow ? 1.5 : 1.75);
  const gap = narrow ? 4 : 6;
  const bar = between(17, (h - title - gap) / 2, 72);
  const y0 = narrow ? 0 : (H - title - bar * 2 - gap) / 2;
  const nameSize = between(14, bar * 0.46, narrow ? Math.max(16, W * 0.036) : 26);
  const figureSize = between(14, bar * 0.64, narrow ? Math.max(20, W * 0.056) : 42);
  const outputs = en
    ? ["output per hour (EU average = 100)", "output per hour (EU = 100)", "output per hour"]
    : ["lo que rinde cada hora (media de la UE = 100)", "lo que rinde cada hora (UE = 100)", "lo que rinde cada hora"];
  const free = w - lengthOf(`${other}: `, size, 800);
  const output = outputs.find((t) => lengthOf(t, size) <= free) ?? outputs[2]!;
  const groups = en
    ? [
        { who: you, what: "hours a year", rows: [["Spain", "1,633", 1632.7], ["Germany", "1,332", 1332.2]] as const },
        { who: other, what: output, rows: [["Germany", "124", 124.1], ["Spain", "97", 97.2]] as const },
      ]
    : [
        { who: you, what: "horas al año", rows: [["Aquí", "1633", 1632.7], ["Alemania", "1332", 1332.2]] as const },
        { who: other, what: output, rows: [["Alemania", "124", 124.1], ["Aquí", "97", 97.2]] as const },
      ];
  return groups.map(({ who, what, rows }, i) => {
    const X = narrow ? 0 : i * (w + gutter);
    const Y = y0 + (narrow ? i * (h + 10) : 0);
    return (
      <g key={who}>
        <Text x={X} y={Y + size * 0.85} size={size}>
          <tspan fontWeight="800">{who}:</tspan> {what}
        </Text>
        {rows.map(([place, figure, value], j) => {
          const y = Y + title + j * (bar + gap);
          const length = (w * value) / rows[0][2];
          const fill = j ? INK : "var(--paper)";
          return (
            <g key={place}>
              <rect className="bar" x={X} y={y} width={length} height={bar} rx={Math.min(12, bar * 0.22)} fill={j ? PALE : BRAND} />
              <Text x={X + bar * 0.34} y={y + bar / 2 + nameSize * 0.36} size={nameSize} weight={600} fill={fill}>{place}</Text>
              <Text x={X + length - bar * 0.34} y={y + bar / 2 + figureSize * 0.36} size={figureSize} weight={800} fill={fill} anchor="end">{figure}</Text>
            </g>
          );
        })}
      </g>
    );
  });
}

/** Cover of Puck, 1905 (Wikipedia). Haddon Sundblom's Santa for Coca-Cola, 1931 (coca-colacompany.com). */
function years(W: number, H: number, [other, you]: Names, locale: UiLocale = "es"): ReactNode {
  const en = locale === "en";
  const narrow = W < 640;
  const size = narrow ? 14 : between(16, H * 0.085, 22);
  const big = narrow ? between(34, Math.min(H * 0.3, W * 0.145), 50) : between(42, Math.min(H * 0.36, W * 0.1), 92);
  const r = narrow ? 7 : between(8, H * 0.04, 12);
  const long = en
    ? ["Appears in red on the cover of Puck", "The famous Coca\u2011Cola one arrives"]
    : ["Sale de rojo en la portada de la revista Puck", "Llega el famoso, el de Coca‑Cola"];
  const oneLine = !narrow && lengthOf(long.join(" "), size) < W - 40;
  const height = size * 1.1 + big * 0.82 + r * 2 + 18 + size * 1.25 * (oneLine ? 1 : 2);
  const yNames = Math.max(0, (H - height) / 2) + size * 0.85;
  const yYears = yNames + size * 0.25 + big * 0.82;
  const yLine = yYears + r + (narrow ? 11 : 16);
  const yText = yLine + r + size * 1.35;
  const left = oneLine ? [long[0]!] : en ? ["Appears in red on", "the cover of Puck"] : ["Sale de rojo en la", "portada de Puck"];
  const right = oneLine ? [long[1]!] : en ? ["The famous Coca\u2011Cola", "one arrives"] : ["Llega el famoso", "de Coca‑Cola"];
  const needed = oneLine
    ? 0
    : Math.max(
        lengthOf(left[0]!, size) + lengthOf(right[0]!, size),
        lengthOf(left[1]!, size) + lengthOf(right[1]!, size),
      );
  const textSize = !oneLine && needed > W - 12 ? Math.max(11, Math.floor((size * (W - 12)) / needed)) : size;
  return (
    <>
      <Text x={0} y={yNames} size={size} weight={800}>{you}</Text>
      <Text x={W} y={yNames} size={size} weight={800} anchor="end">{other}</Text>
      <Text x={-big * 0.03} y={yYears} size={big} weight={800} fill={BRAND}>1905</Text>
      <Text x={W} y={yYears} size={big} weight={800} anchor="end">1931</Text>
      <path className="trace" pathLength="1" d={`M${r} ${yLine}H${W - r}`} stroke={PALE} strokeWidth={narrow ? 3 : 5} fill="none" />
      <circle className="appear" cx={r} cy={yLine} r={r} fill={BRAND} />
      <circle className="appear" cx={W - r} cy={yLine} r={r} fill={INK} />
      <Text x={W / 2} y={yLine - (narrow ? 9 : 15)} size={narrow ? 16 : size * 1.2} weight={700} anchor="middle">
        {en ? "26 years" : "26 años"}
      </Text>
      {left.map((t, i) => <Text key={t} x={0} y={yText + i * textSize * 1.25} size={textSize}>{t}</Text>)}
      {right.map((t, i) => <Text key={t} x={W} y={yText + i * textSize * 1.25} size={textSize} anchor="end">{t}</Text>)}
    </>
  );
}

export const ACTS: Act[] = [
  {
    said: [
      ["¡Pagamos la luz ", { cut: "más cara" }, " de Europa!"],
      ["¡Qué va, si es de las ", { cut: "más baratas" }, "!"],
    ],
    short: "estamos a mitad de tabla.",
    rest: "Pagamos un 11\u00a0% menos que la media europea.",
    credit: "Luz en casa, con impuestos, por kWh. Eurostat, primer semestre de 2026.",
    room: [96, 88],
    chart: (W, H, names) => electricity(W, H, names, "es"),
    shouts: ["¡Que te lo digo yo!", "¡Que no!", "¡Que sí!", "¡QUE NO!"],
  },
  {
    said: [
      ["En Alemania ", { right: "sí que rinden" }, ", no como aquí."],
      ["¡Pero si aquí ", { right: "echamos más horas" }, "!"],
    ],
    short: "tenéis razón los dos.",
    rest: "Aquí echamos 300 horas más al año y cada hora alemana rinde un 28\u00a0% más.",
    credit: "OCDE y Eurostat, datos de 2025.",
    room: [90, 124],
    chart: (W, H, names) => hours(W, H, names, "es"),
    shouts: ["¡Eso es mentira!", "¡Que es verdad!", "¡Que no!", "¡QUE SÍ!"],
  },
  {
    said: [
      ["Papá Noel va de rojo ", { cut: "por Coca‑Cola" }, "."],
      ["¡Qué va, si ha ido ", { right: "de rojo" }, " ", { cut: "toda la vida" }, "!"],
    ],
    short: "ya salía de rojo en 1905.",
    rest: "El de Coca‑Cola, el famoso, llegó 26 años después.",
    credit: "Wikipedia, Snopes y Coca‑Cola.",
    room: [112, 112],
    chart: (W, H, names) => years(W, H, names, "es"),
    shouts: ["¡Búscalo!", "¡Búscalo tú!", "¡Que no!", "¡QUE SÍ!"],
  },
];

const ACTS_EN: Act[] = [
  {
    said: [
      ["Spain pays the ", { cut: "highest" }, " electricity in Europe!"],
      ["No way, it's one of the ", { cut: "cheapest" }, "!"],
    ],
    short: "right in the middle.",
    rest: "Spain pays 11% less than the EU average.",
    credit: "Household electricity, taxes included, per kWh. Eurostat, first half of 2026.",
    room: [96, 88],
    chart: (W, H, names) => electricity(W, H, names, "en"),
    shouts: ["I'm telling you!", "No way!", "Yes it is!", "NO WAY!"],
  },
  {
    said: [
      ["Germans are ", { right: "way more productive" }, " than Spain."],
      ["But Spain ", { right: "works more hours" }, "!"],
    ],
    short: "you're both right.",
    rest: "Spain works 300 more hours a year, and each German hour produces 28% more.",
    credit: "OECD and Eurostat, 2025 data.",
    room: [90, 124],
    chart: (W, H, names) => hours(W, H, names, "en"),
    shouts: ["That's not true!", "It is true!", "No way!", "IT IS!"],
  },
  {
    said: [
      ["Santa wears red ", { cut: "because of Coca\u2011Cola" }, "."],
      ["No way, he's ", { cut: "always" }, " worn ", { right: "red" }, "!"],
    ],
    short: "he was already in red in 1905.",
    rest: "The famous Coca\u2011Cola one came 26 years later.",
    credit: "Wikipedia, Snopes, and Coca\u2011Cola.",
    room: [112, 112],
    chart: (W, H, names) => years(W, H, names, "en"),
    shouts: ["Look it up!", "You look it up!", "No way!", "YES!"],
  },
];

export function actsFor(locale: UiLocale = "es"): Act[] {
  return locale === "en" ? ACTS_EN : ACTS;
}
