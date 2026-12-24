import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createRoot } from "react-dom/client";
import type { Claim, CommonGround, Mode, PublicConfig, SessionBrief, Source } from "@fcl/shared";
import { Banner } from "./components/Banner";
import { BriefButton } from "./components/Brief";
import { Compact } from "./components/Compact";
import { History, type HistoryView } from "./components/History";
import { Home } from "./components/Home";
import { Invite } from "./components/Invite";
import { canDeepenClaim, isQuiet, isUseful, type Language, type Place, type ServerStatus } from "./components/model";
import { Session } from "./components/Session";
import { Settings } from "./components/Settings";
import { Summary } from "./components/Summary";
import type { FactCheck } from "./components/useFactCheck";
import { Levels, type Listening } from "./components/useListening";
import { almacenEnMemoria } from "./features/numeros/almacen";
import { EnNumeros } from "./features/numeros/EnNumeros";
import { sesionesDeEjemplo } from "./features/numeros/ejemplo";
import { usePersonas } from "./features/numeros/QuienLoDijo";
import { useGuardado } from "./features/numeros/useGuardado";
import { firmaDe } from "./features/encuentro/estado";
import { usePronosticos } from "./features/pronostico/usePronosticos";
import type { Pronosticos } from "./features/pronostico/logica";
import { Compartir } from "./features/tarjeta/Compartir";
import { ComprobarTexto } from "./features/texto/ComprobarTexto";
import type { Connect } from "./features/texto/comprobacion";
import { LocaleProvider, initialLanguageFromUrl, resolveLocale } from "./lib/i18n";
import { APP_NAME } from "./name";
import "./styles.css";

/**
 * The real screens with made-up data, to look at them without a server or a microphone. It is not part of the build.
 * ?vista=portada|sesion|historial|resumen|numeros|texto|estados &modo=persona|llamada &acto=1|2|3 (an example of the
 * cover already solved) &orden=1 (the history in order) &datos=ejemplo («En números» with example conversations; without
 * it, empty) &estado=(one of STATES) &barra=0 (without the bar on top).
 */
const query = new URLSearchParams(window.location.search);
const oneOf = <T extends string>(key: string, options: readonly T[], fallback: T) => options.find((o) => o === query.get(key)) ?? fallback;
const previewLanguage = initialLanguageFromUrl(window.location.search) ?? "ES";
const previewLocale = resolveLocale(previewLanguage);
document.documentElement.lang = previewLocale;

const go = (changes: Record<string, string>) => {
  const next = new URLSearchParams(changes);
  if (query.get("barra") === "0") next.set("barra", "0");
  const lang = query.get("lang");
  if (lang) next.set("lang", lang);
  return `?${next}`;
};

const VIEWS = { portada: "Portada", sesion: "Sesión", historial: "Historial", resumen: "Resumen", numeros: "En números", texto: "Comprobar un texto", estados: "Estados" } as const;
const PLACES = { persona: "En persona", llamada: "Llamada" } as const;
const STATES = {
  comprobando: "Comprobando",
  "pronostico-elegido": "Pronóstico, elegido",
  "pronostico-acertado": "Pronóstico, acertado",
  "pronostico-fallado": "Pronóstico, no acertado",
  "pronostico-sin-datos": "Pronóstico, sin datos",
  casos: "Casos especiales",
  candidata: "Sin comprobar",
  error: "Error al comprobar",
  escuchando: "Escuchando, sin datos",
  "solo-verdadero": "Escuchando, todo verdadero",
  conectando: "Conectando",
  pausado: "En pausa",
  "sin-conexion": "Sin conexión",
  permiso: "Permiso denegado",
  cortada: "Se dejó de compartir",
  compacto: "Vista compacta",
  resumen: "Resumen, casos especiales",
  invitacion: "Invitación",
  "portada-conectando": "Portada, conectando",
  "portada-error": "Portada, error",
  "portada-no-disponible": "Portada, sin llamada",
} as const;
type View = keyof typeof VIEWS;
type State = keyof typeof STATES;
const keys = <T extends object>(o: T) => Object.keys(o) as (keyof T)[];
const view = oneOf<View>("vista", keys(VIEWS), "portada");
const place = oneOf<Place>("modo", keys(PLACES), "persona");
const state = oneOf<State>("estado", keys(STATES), "comprobando");
const act = /^[123]$/.test(query.get("acto") ?? "") ? Number(query.get("acto")) - 1 : undefined;

const noop = () => {};
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));
const levels = new Levels();

// ---------- what was said ----------

const source = (title: string, url: string, extra: Partial<Source> = {}): Source => ({ title, url, ...extra });
/** The quotes are literal, from those pages (December 2026). They come out when somebody presses «Profundizar». */
const PAGES = {
  snopes: source("Snopes, el origen del traje", "https://www.snopes.com/fact-check/coca-cola-santa-claus-origin/", {
    quote: "the depiction of a round old man clad in red and white predates the company's iconic 1930s advertisements",
    stance: "contradice",
  }),
  coca: source("Coca‑Cola, el Papá Noel de Sundblom", "https://www.coca-colacompany.com/about-us/history/haddon-sundblom-and-the-coca-cola-santas", {
    quote: "Nast continued to draw Santa for 30 years, changing the color of his coat from tan to the red he’s known for today.",
    stance: "contradice",
  }),
  wiki: source("Wikipedia, Santa Claus", "https://en.wikipedia.org/wiki/Santa_Claus"),
  ocde: source("OCDE, horas trabajadas", "https://data.oecd.org/emp/hours-worked.htm", { lean: "oficial" }),
  prod: source("Eurostat, productividad por hora", "https://ec.europa.eu/eurostat/databrowser/view/tesem160/default/table", { lean: "oficial" }),
  luz: source("Eurostat, precio de la luz", "https://ec.europa.eu/eurostat/statistics-explained/index.php/Electricity_price_statistics", { lean: "oficial" }),
  sciam: source("Scientific American", "https://www.scientificamerican.com/article/do-people-only-use-10-percent-of-their-brains/", {
    quote: "Evidence would show over a day you use 100 percent of the brain",
    stance: "contradice",
  }),
} as const;
type Page = keyof typeof PAGES;

let n = 0;
const claim = (text: string, extra: Partial<Claim>): Claim => ({
  id: `ejemplo-${++n}`,
  claim: text,
  quote: text.replace(/\.$/, "").toLowerCase(),
  score: 0.9,
  kind: "cifra",
  status: "done",
  sources: [],
  trigger: "auto",
  surface: true,
  segSeq: n,
  speculative: false,
  timings: {},
  createdAt: 0,
  ...extra,
});
const at = (minute: number) => new Date(2026, 11, 20, 21, minute).getTime();
const said = (label: Claim["label"], minute: number, speaker: Claim["speaker"], text: string, summary: string, pages: Page[], extra: Partial<Claim> = {}) =>
  claim(text, {
    label, summary, createdAt: at(minute), from: "fast", surface: label !== "respaldado",
    ...(place === "llamada" && { speaker }),
    sources: pages.map((p) => ({ ...PAGES[p], quote: undefined, stance: undefined })),
    ...extra,
  });

const SAID: Claim[] = [
  said("contradicho", 42, "llamada", "Papá Noel va de rojo por Coca‑Cola.", "Ya salía de rojo en la portada de la revista Puck en 1905.", ["snopes", "coca", "wiki"], {
    explanation: "Coca‑Cola empezó a usarlo en sus anuncios en los años veinte. El dibujo famoso, el de Haddon Sundblom, es de 1931, 26 años después de aquella portada.",
    consensus: "Las tres coinciden: Coca‑Cola lo hizo famoso, no lo vistió de rojo.",
    quote: "que no, que lo de que vaya de rojo se lo inventó Coca‑Cola",
  }),
  said("en_parte", 40, "yo", "Papá Noel ha ido de rojo toda la vida.", "Iba de rojo antes de Coca‑Cola, pero no siempre.", ["wiki"], {
    explanation: "A principios del siglo XIX se le describía como un marinero holandés con un abrigo verde.",
    consensus: "Confirma que el rojo es anterior a Coca‑Cola, pero no lo de «toda la vida».",
  }),
  said("en_parte", 37, "llamada", "En Alemania sí que trabajan, no como aquí.", "Aquí echamos 300 horas más al año, pero cada hora alemana rinde un 28\u00a0% más.", ["ocde", "prod"], {
    explanation: "Son 1633 horas por trabajador frente a 1332. En lo que produce cada hora, Alemania está en 124 y España en 97, con la media europea en 100.",
    consensus: "Depende de qué se mida: las horas o lo que rinden.",
  }),
  said("respaldado", 36, "yo", "Aquí echamos más horas que en Alemania.", "Son 300 horas más por trabajador al año.", ["ocde"], {
    explanation: "La OCDE cuenta 1633 horas en España y 1332 en Alemania, con datos de 2025.",
  }),
  said("respaldado", 31, "yo", "Aquí la luz cuesta menos que la media de Europa.", "Un 11\u00a0% menos que la media de la UE.", ["luz"], {
    explanation: "Un hogar paga 0,25 € por kWh con impuestos. La media de la UE es 0,28 €. Son datos del primer semestre de 2026.",
  }),
  said("contradicho", 30, "llamada", "Pagamos la luz más cara de Europa.", "Hay once países de la UE que la pagan más cara.", ["luz"], {
    explanation: "La más cara es la de Irlanda, a 0,39 € por kWh con impuestos. En España son 0,25 €.",
  }),
  said("sin_datos", 25, "llamada", "El primo Luis corrió la San Silvestre en 38 minutos.", "No hay fuentes suficientes para confirmarlo ni desmentirlo.", [], {
    question: "¿Dónde se puede ver ese dato?",
  }),
  said("contradicho", 20, "llamada", "Solo usamos el 10\u00a0% del cerebro.", "Usamos casi todo el cerebro, y buena parte está activa incluso al dormir.", ["sciam"]),
];

/** What the mockup does not have: one card for each thing the app may have to say. The town is made up. */
const CASES: Claim[] = [
  claim("La deuda de Villaejemplo se ha doblado.", {
    label: "en_parte", speaker: "llamada", createdAt: at(52), from: "deep",
    deep: { status: "done", before: ["contradicho", "respaldado"] },
    summary: "Ha subido, pero menos del doble.",
    explanation:
      "La fuente de ejemplo compara dos años y da una subida del 40\u00a0%. Otra cuenta solo la deuda del ayuntamiento, sin sus empresas, y le sale algo menos. Ninguna llega al doble en el periodo del que se hablaba, aunque sí si se empieza a contar cinco años antes, cuando la deuda estaba en su punto más bajo.",
    question: "¿Desde qué año lo contáis?",
    repeats: [{ quote: "que se ha doblado, te digo", segSeq: 1, at: at(53), speaker: "llamada" }],
    sources: [source("Ayuntamiento de Villaejemplo", "https://example.com/1", { lean: "oficial", quote: "La deuda creció un 40\u00a0%.", stance: "matiza" })],
  }),
  claim("El tranvía de Villaejemplo abrió en 1950.", {
    label: "respaldado", speaker: "yo", attribution: "dudosa", doubtful: true, createdAt: at(50), trigger: "button",
    summary: "La fuente de ejemplo da esa fecha.",
    consensus: "Una da la fecha de la inauguración y la otra, la del primer viaje con pasajeros.",
    sources: [source("Archivo de Villaejemplo", "https://example.com/2", { lean: "local" })],
    second: {
      label: "contradicho",
      summary: "Otra fuente de ejemplo dice que abrió en 1960.",
      sources: [source("Diario de ejemplo", "https://example.com/3", { quote: "El tranvía abrió en 1960.", stance: "contradice" })],
    },
    related: [source("Verificador de ejemplo", "https://example.com/4")],
    searchSuggestions:
      '<div style="font:14px sans-serif;padding:12px 4px;display:flex;gap:8px"><span style="border:1px solid #d2d2d2;border-radius:16px;padding:7px 14px">Aquí van las sugerencias de Google</span></div>',
  }),
  claim("El puente de Villaejemplo es el más largo de la comarca.", {
    label: "contradicho", speaker: "llamada", completing: true, createdAt: at(48),
    summary: "El de la localidad vecina mide el doble.",
    sources: [source("Diputación de ejemplo", "https://example.com/5", { lean: "local" })],
    correctedBy: "ejemplo-corrige",
  }),
  claim("El puente es el segundo más largo de la comarca.", { id: "ejemplo-corrige", status: "checking", speaker: "llamada", createdAt: at(49), corrects: "x" }),
  claim("La feria de Villaejemplo dura diez días.", {
    status: "error", speaker: "yo", createdAt: at(46), note: "La comprobación no respondió a tiempo. Pulsa el botón para reintentarla.",
  }),
  claim("Esa ley de Villaejemplo se aprobó por un voto.", {
    status: "candidate", speaker: "yo", createdAt: at(45), note: "No está claro a qué ley se refiere.", question: "¿Qué ley es?",
  }),
];

const byState = (): Claim[] => {
  switch (state) {
    case "comprobando":
    case "pronostico-elegido":
      return [{ ...SAID[0]!, id: "ejemplo-nuevo", status: "checking", trigger: "button", label: undefined }, ...SAID.slice(1)];
    case "pronostico-acertado":
    case "pronostico-fallado":
      return SAID;
    case "pronostico-sin-datos":
      return [{ ...SAID[6]!, createdAt: at(43) }, ...SAID.filter((_, i) => i !== 6)];
    case "casos":
      return CASES;
    case "candidata":
      return CASES.filter((c) => c.status === "candidate");
    case "error":
      return CASES.filter((c) => c.status === "error");
    case "resumen":
      return [...SAID, ...CASES];
    case "cortada":
    case "compacto":
      return SAID;
    case "solo-verdadero":
      return SAID.filter(isQuiet);
    default:
      return [];
  }
};

// ---------- a server and a microphone that are not there ----------

/** Made up from the example claims about the price of electricity. */
const GROUND: CommonGround = {
  headline: "La luz no es la más cara de Europa: se paga menos que la media.",
  agreed: [
    { text: "Un hogar paga aquí un 11\u00a0% menos que la media de la UE.", claimIds: [SAID[4]!.id] },
    { text: "Hay once países de la UE que la pagan más cara.", claimIds: [SAID[5]!.id] },
  ],
  sides: [
    { name: place === "llamada" ? "La llamada" : "Pagamos la luz más cara de Europa", loose: "No es la más cara: la de Irlanda cuesta más.", claimIds: [SAID[5]!.id] },
    { name: place === "llamada" ? "Tú" : "Aquí la luz cuesta menos que la media de Europa", right: "Se paga menos que la media.", claimIds: [SAID[4]!.id] },
  ],
  open: ["Si lo que se paga es mucho o poco para lo que gana cada casa."],
  question: "¿Qué parte de la factura os parece más difícil de asumir?",
};

function useSample(first: Claim[], server: ServerStatus = "open"): FactCheck {
  const [claims, setClaims] = useState(first);
  /** Ids in the order of their verdicts, the last one first. */
  const [order, setOrder] = useState(() => first.map((c) => c.id));
  const [gone, setGone] = useState<string[]>([]);
  const [brief, setBrief] = useState<SessionBrief | null>(null);
  const [asking, setAsking] = useState(false);
  const [ground, setGround] = useState<FactCheck["ground"]>({ buscando: false, ground: undefined, firma: undefined, error: undefined });
  const minute = useRef(Math.max(42, ...first.map((c) => new Date(c.createdAt).getMinutes())));
  const change = (id: string, values: Partial<Claim>) => setClaims((list) => list.map((c) => (c.id === id ? { ...c, ...values } : c)));

  const all = [...claims].sort((a, b) => b.createdAt - a.createdAt);
  /** The oldest claim is said again. */
  const ask = async () => {
    setAsking(true);
    await wait(350);
    setAsking(false);
    const old = all.at(-1);
    if (!old) return;
    const id = `ejemplo-${++n}`;
    minute.current += 4;
    const again: Claim = { ...old, id, status: "checking", trigger: "button", deep: undefined, createdAt: at(minute.current) };
    setClaims((list) => [...list.filter((c) => c !== old), again]);
    await wait(1500);
    change(id, { status: old.status === "done" ? "done" : "error" });
    setOrder((list) => [id, ...list]);
  };
  const check = async (id: string) => {
    change(id, { status: "checking", note: undefined, trigger: "button" });
    await wait(1500);
    change(id, { status: "done", label: "sin_datos", summary: undefined });
    setOrder((list) => [id, ...list.filter((x) => x !== id)]);
  };
  const deepBusy = all.some((c) => c.deep?.status === "running");
  const canDeepen = (c: Claim) => server === "open" && !deepBusy && canDeepenClaim(c);
  /** The three endings: without sources it clears nothing up, «toda la vida» gets another verdict and the rest the same one. */
  const deepen = async (id: string) => {
    const c = claims.find((x) => x.id === id);
    if (!c || !canDeepen(c)) return;
    change(id, { deep: { status: "running" } });
    await wait(2800);
    if (!c.sources.length)
      return change(id, { deep: { status: "kept", note: previewLocale === "en"
        ? "The full pages didn’t settle the question. The verdict stands."
        : "Se han leído páginas completas, pero no aclaran el dato. Se mantiene el veredicto." } });
    const label = c.claim.includes("toda la vida") ? "contradicho" : c.label;
    change(id, {
      label, from: "deep", second: undefined, doubtful: undefined,
      sources: c.sources.map((s) => ({ ...s, ...Object.values(PAGES).find((p) => p.url === s.url) })),
      deep: { status: "done", before: [c.label!, ...(c.second ? [c.second.label] : [])] },
    });
  };

  return {
    server, invite: undefined, config: undefined, notices: [], detecting: false, asking, answer: undefined,
    lines: claims.length
      ? [{ seq: 1, text: "…que no, que eso lo leí yo, lo del traje rojo se lo inventaron ellos…", ...(place === "llamada" && { speaker: "llamada" as const }) }]
      : [],
    all,
    verdicts: all.filter((c) => c.status === "done").sort((a, b) => order.indexOf(a.id) - order.indexOf(b.id)),
    cards: all.filter((c) => !isQuiet(c) && !gone.includes(c.id)),
    quiet: all.filter((c) => isQuiet(c) && !gone.includes(c.id)),
    checking: all.filter((c) => c.status === "checking").length,
    canCheck: (c) => c.status === "candidate" || c.status === "error",
    canDeepen,
    topics: undefined, ground,
    wrapUp: (...want) => {
      if (!want.includes("ground")) return;
      setGround((g) => ({ ...g, buscando: true }));
      void wait(1600).then(() => setGround({ buscando: false, ground: GROUND, firma: firmaDe(all), error: undefined }));
    },
    brief, vocabulary: [], setBrief, span: { from: at(20), to: at(minute.current) },
    latencyOf: () => undefined, notify: noop, heard: noop, typed: noop,
    ask: () => void ask(), check: (id) => void check(id), deepen: (id) => void deepen(id),
    dismiss: (id) => setGone((g) => [...g, id]),
    enter: noop, reset: noop, rejectInvite: noop,
  };
}

function useSampleListening(status: Listening["status"], extra: Partial<Listening> = {}): Listening {
  const [now, setNow] = useState(status);
  const [lost, setLost] = useState(extra.shareLost ?? false);
  const [failure, setFailure] = useState(extra.failure);
  // Made-up voices, so that the dots move.
  useEffect(() => {
    if (now !== "live") return;
    const timer = setInterval(() => {
      const t = performance.now();
      for (const [channel, pace] of [["mesa", 310], ["yo", 450], ["llamada", 270]] as const)
        levels.push(channel, Math.abs(Math.sin(t / pace) * Math.sin(t / 130)) * 0.09);
    }, 90);
    return () => clearInterval(timer);
  }, [now]);
  return {
    status: now, channels: {}, shareLost: lost, sharing: () => place === "llamada" && !lost, failure,
    interim: {}, heardLanguage: undefined, levels,
    listen: async () => {
      setFailure(undefined);
      setNow("live");
      return true;
    },
    pause: () => setNow("paused"),
    reshare: async () => setLost(false),
    end: noop, forget: noop,
  };
}

function useSettings() {
  const [mode, onMode] = useState<Mode>("radar");
  const [language, onLanguage] = useState<Language>(previewLanguage);
  return { mode, onMode, language, onLanguage };
}

// ---------- the screens ----------

interface HomeProps {
  at?: number;
  first?: Place;
  supported?: boolean;
  startFailure?: string;
  connecting?: boolean;
}

function HomeView({ at: frozen, first = place, supported = window.innerWidth > 800, startFailure, connecting = false }: HomeProps) {
  const [where, setWhere] = useState<Place>(first);
  const [brief, setBrief] = useState<SessionBrief | null>(null);
  const [starting, setStarting] = useState(connecting);
  const [failure, setFailure] = useState(startFailure);
  const settings = useSettings();
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  return (
    <LocaleProvider locale={resolveLocale(settings.language)}>
      <Home
        place={where}
        onPlace={(p) => {
          setFailure(undefined);
          setWhere(p);
        }}
        callSupported={supported}
        disabled={false}
        starting={starting}
        failure={failure}
        act={frozen}
        focusStart={false}
        onFocused={noop}
        onNumbers={() => window.location.assign(go({ vista: "numeros" }))}
        onToggleLocale={() => settings.onLanguage(resolveLocale(settings.language) === "en" ? "ES" : "EN")}
        onStart={() => {
          setFailure(undefined);
          setStarting(true);
          timer.current = setTimeout(() => window.location.assign(go({ vista: "sesion", modo: where })), 900);
        }}
        onCancel={() => {
          clearTimeout(timer.current);
          setStarting(false);
        }}
      >
        <Settings {...settings} />
        <BriefButton brief={brief} place={where} connected onSave={setBrief} />
      </Home>
    </LocaleProvider>
  );
}

const memory = almacenEnMemoria();
const examples = almacenEnMemoria(sesionesDeEjemplo(Date.now(), previewLocale));

const initialGuesses = (): Pronosticos => {
  if (view !== "estados") return {};
  switch (state) {
    case "pronostico-elegido":
      return { "ejemplo-nuevo": "contradicho" };
    case "pronostico-acertado":
      return { [SAID[0]!.id]: "contradicho" };
    case "pronostico-fallado":
      return { [SAID[0]!.id]: "respaldado" };
    case "pronostico-sin-datos":
      return { [SAID[6]!.id]: "respaldado" };
    default:
      return {};
  }
};

/** What the app keeps next to the claims, here in memory. */
function useExtras(fc: FactCheck) {
  const claims = useMemo(() => fc.all.filter(isUseful), [fc.all]);
  const names = ["Marta", "Dani"];
  const personas = usePersonas(names);
  const pronostico = usePronosticos(initialGuesses());
  const guardado = useGuardado({ claims, place, span: fc.span, guesses: pronostico.pronosticos, who: personas.who }, memory);
  const wrap = (screen: ReactNode) => (
    <Compartir claims={fc.all} names={names}>
      {screen}
    </Compartir>
  );
  return { claims, personas, pronostico, guardado, wrap };
}

function SummaryScreen({ fc }: { fc: FactCheck }) {
  const { claims, personas, guardado, wrap } = useExtras(fc);
  return wrap(
    <Summary
      fc={fc}
      claims={claims}
      place={place}
      personas={personas}
      guardado={guardado}
      onNumbers={() => window.location.assign(go({ vista: "numeros", datos: "ejemplo" }))}
      onBack={() => window.location.assign(go({ vista: "sesion", modo: place }))}
      onNew={() => window.location.assign(go({ vista: "portada", modo: place }))}
    />,
  );
}

const SummaryView = () => <SummaryScreen fc={useSample(SAID)} />;

const NumbersView = () => (
  <EnNumeros almacen={query.get("datos") === "ejemplo" ? examples : memory} onBack={() => window.location.assign(go({ vista: "portada" }))} />
);

const TEXT = "Papá Noel va de rojo por Coca‑Cola. Solo usamos el 10\u00a0% del cerebro. ¡Feliz Navidad a todos!";

/** A server that answers with the example claims, whatever the text says. */
const connectSample: Connect = (receive) => {
  let open = true;
  const later = (ms: number, msg: Parameters<typeof receive>[0]) => setTimeout(() => open && receive(msg), ms);
  later(300, { type: "ready", mode: "auto", config: { maxVerifyPerMin: 120 } as PublicConfig });
  return {
    close: () => (open = false),
    send: (msg) => {
      if (msg.type !== "text_input") return;
      const found = [SAID[0]!, SAID[7]!][msg.seq - 1];
      later(50, { type: "detector_state", busy: true });
      if (found) {
        const c = { ...found, id: `texto-${msg.seq}`, segSeq: msg.seq, speaker: undefined };
        later(500, { type: "claim", claim: { ...c, status: "checking", label: undefined } });
        later(2200, { type: "claim", claim: c });
      }
      later(600, { type: "detector_state", busy: false });
    },
  };
};
const SAMPLE_TEXT = { text: TEXT, connect: connectSample };

const TextView = () => (
  <Compartir claims={SAID}>
    <main className="page">
      <div style={{ paddingTop: 20 }}>
        <ComprobarTexto ejemplo={SAMPLE_TEXT} />
      </div>
    </main>
  </Compartir>
);

function SessionScreen({ fc, listening }: { fc: FactCheck; listening: Listening }) {
  const settings = useSettings();
  const { personas, pronostico, guardado, wrap } = useExtras(fc);
  return wrap(
    <Session
      fc={fc}
      listening={listening}
      place={place}
      settings={settings}
      personas={personas}
      pronostico={pronostico}
      guardado={guardado}
      debug={null}
      onEnd={() => window.location.assign(go({ vista: "resumen", modo: place }))}
      alerts={
        fc.server === "lost" ? (
          <Banner level="error" role="alert">
            <strong>Sin conexión.</strong> El servidor no responde. Vuelvo a intentarlo solo y comprobaré las frases pendientes.
          </Banner>
        ) : null
      }
    />,
  );
}

function SessionView() {
  return <SessionScreen fc={useSample(SAID)} listening={useSampleListening("live")} />;
}

function HistoryScreen() {
  const [as, setAs] = useState<HistoryView>(query.get("orden") === "1" ? "orden" : "columnas");
  const fc = useSample(SAID);
  const listening = useSampleListening("live");
  const { personas, guardado, wrap } = useExtras(fc);
  const back = () => window.location.assign(go({ vista: "sesion", modo: place }));
  return wrap(
    <History
      fc={fc}
      listening={listening}
      claims={fc.all}
      place={place}
      personas={personas}
      guardado={guardado}
      view={as}
      onView={setAs}
      onClose={back}
    />,
  );
}

const PERMISSION =
  "El navegador no tiene permiso para usar el micrófono. Actívalo en el icono junto a la dirección y vuelve a intentarlo.";

function StatesView() {
  const fc = useSample(byState(), state === "sin-conexion" ? "lost" : "open");
  const listening = useSampleListening(state === "conectando" ? "connecting" : state === "pausado" || state === "permiso" ? "paused" : "live", {
    failure: state === "permiso" ? PERMISSION : undefined,
    shareLost: state === "cortada",
  });
  const [wrong, setWrong] = useState(false);
  switch (state) {
    case "portada-conectando":
      return <HomeView at={act ?? 0} connecting />;
    case "portada-error":
      return <HomeView at={act ?? 0} startFailure={PERMISSION} />;
    case "portada-no-disponible":
      return <HomeView at={act ?? 0} first="llamada" supported={false} />;
    case "invitacion":
      return <Invite state={wrong ? "invalid" : "needed"} onEnter={() => setWrong(true)} />;
    case "resumen":
      return <SummaryScreen fc={fc} />;
    case "compacto":
      return (
        <main className="page">
          <div style={{ paddingTop: 20 }}>
            <Compact
              fc={fc}
              listening={listening}
              place={place}
              onToggle={listening.status === "paused" ? () => void listening.listen(place) : listening.pause}
              shareAgain={{ label: "Volver a compartir", run: () => void listening.reshare() }}
            />
          </div>
        </main>
      );
    default:
      return <SessionScreen fc={fc} listening={listening} />;
  }
}

const Bar = () => (
  <nav className="preview-bar" aria-label="Vista previa">
    <select aria-label="Pantalla" value={view} onChange={(e) => window.location.assign(go({ vista: e.target.value, modo: place }))}>
      {keys(VIEWS).map((v) => (
        <option key={v} value={v}>
          {VIEWS[v]}
        </option>
      ))}
    </select>
    {view === "estados" ? (
      <select aria-label="Estado" value={state} onChange={(e) => window.location.assign(go({ vista: "estados", estado: e.target.value, modo: place }))}>
        {keys(STATES).map((s) => (
          <option key={s} value={s}>
            {STATES[s]}
          </option>
        ))}
      </select>
    ) : null}
    {view === "numeros" ? (
      <select
        aria-label="Datos"
        value={query.get("datos") === "ejemplo" ? "ejemplo" : ""}
        onChange={(e) => window.location.assign(go({ vista: "numeros", ...(e.target.value && { datos: e.target.value }) }))}
      >
        <option value="">Vacío</option>
        <option value="ejemplo">Con ejemplo</option>
      </select>
    ) : null}
    {view === "portada" || view === "numeros" || view === "texto" ? null : (
      <select
        aria-label="Dónde"
        value={place}
        onChange={(e) => window.location.assign(go({ vista: view, ...(view === "estados" && { estado: state }), modo: e.target.value }))}
      >
        {keys(PLACES).map((p) => (
          <option key={p} value={p}>
            {PLACES[p]}
          </option>
        ))}
      </select>
    )}
    <span>Datos de ejemplo</span>
  </nav>
);

const SCREENS: Record<View, () => ReactNode> = {
  portada: () => <HomeView at={act} />,
  sesion: SessionView,
  historial: HistoryScreen,
  resumen: SummaryView,
  numeros: NumbersView,
  texto: TextView,
  estados: StatesView,
};
const Screen = SCREENS[view];

const bar = query.get("barra") !== "0";
document.title = `${APP_NAME}, vista previa`;
document.documentElement.style.setProperty("--preview-bar", bar ? "44px" : "0px");
createRoot(document.getElementById("root")!).render(
  <LocaleProvider locale={previewLocale}>
    {bar ? <Bar /> : null}
    <Screen />
  </LocaleProvider>,
);
