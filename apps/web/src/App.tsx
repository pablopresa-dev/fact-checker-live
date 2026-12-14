import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  LABEL_TEXT,
  type Claim,
  type Label,
  type Mode,
  type PublicConfig,
  type ServerMsg,
  type Source,
  type SourceLean,
  type VerifierEngine,
} from "@fcl/shared";

const ENGINE_NAMES: Record<VerifierEngine, string> = {
  google: "Google Search",
  wikipedia: "Wikipedia",
  openai: "OpenAI + búsqueda web",
  meta: "Meta + búsqueda web",
  bedrock: "Bedrock + búsqueda web",
  openrouter: "OpenRouter + búsqueda web",
};
import { startMic, type Mic } from "./lib/mic";
import { consumeInvite, ServerLink, storedCode } from "./lib/server";
import { Transcriber } from "./lib/transcriber";

type ListenStatus = "idle" | "connecting" | "live" | "reconnecting" | "stopped";

interface Notice {
  id: number;
  level: "info" | "warn" | "error";
  text: string;
}

const MODE_INFO: Record<Mode, { name: string; hint: string }> = {
  radar: { name: "Radar", hint: "Salta automáticamente si detecta algo falso o debatible." },
  auto: { name: "Todo", hint: "Salta automáticamente con cada dato, verdadero o falso." },
  manual: { name: "Manual", hint: "Pulsa «¿Es verdad?» o elige una afirmación en el Historial." },
};

const LANGUAGES = {
  ES: { codes: ["es-ES"], name: "Español" },
  EN: { codes: ["en-US"], name: "Inglés" },
  Auto: { codes: [], name: "Detección automática" },
} as const;
type Language = keyof typeof LANGUAGES;

const LABEL_ICON: Record<Label, string> = {
  respaldado: "✓",
  en_parte: "◐",
  contradicho: "✕",
  sin_datos: "?",
};

const LEAN_LABEL: Record<SourceLean, string> = {
  oficial: "Oficial",
  izquierda: "Izq",
  centro: "Centro",
  derecha: "Der",
  local: "Local",
  especializado: "Especializado",
  otro: "Fuente",
};

const BUTTON_WINDOW_MS = 60_000;

consumeInvite();

export function App() {
  const [connected, setConnected] = useState(false);
  const [invite, setInvite] = useState<"needed" | "invalid" | "checking">();
  const [config, setConfig] = useState<PublicConfig>();
  const [mode, setMode] = useState<Mode>(() => (localStorage.getItem("mode") as Mode) || "radar");
  const [language, setLanguage] = useState<Language>(() => {
    const saved = localStorage.getItem("transcriptionLanguage");
    return saved === "EN" || saved === "Auto" ? saved : "ES";
  });
  const [status, setStatus] = useState<ListenStatus>("idle");
  const [level, setLevel] = useState(0);
  const [claims, setClaims] = useState<Record<string, Claim>>({});
  const [dismissed, setDismissed] = useState<Set<string>>(new Set());
  const [finals, setFinals] = useState<{ seq: number; text: string }[]>([]);
  const [interim, setInterim] = useState("");
  const [notices, setNotices] = useState<Notice[]>([]);
  const [detectorBusy, setDetectorBusy] = useState(false);
  const [asking, setAsking] = useState(false);
  const [focusMsg, setFocusMsg] = useState<string>();
  const [showHistory, setShowHistory] = useState(false);
  const [lang, setLang] = useState<string>();

  const link = useRef<ServerLink>(undefined);
  const transcriber = useRef<Transcriber>(undefined);
  const mic = useRef<Mic>(undefined);
  const wakeLock = useRef<WakeLockSentinel | null>(null);
  const seq = useRef(0);
  const sentAt = useRef(new Map<number, number>());
  const doneAt = useRef(new Map<string, number>());
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const notify = useCallback((level: Notice["level"], text: string) => {
    const id = Date.now() + Math.random();
    setNotices((n) => [...n.filter((x) => x.text !== text), { id, level, text }].slice(-3));
    setTimeout(() => setNotices((n) => n.filter((x) => x.id !== id)), level === "error" ? 12_000 : 8_000);
  }, []);

  const onServer = useCallback(
    (msg: ServerMsg) => {
      switch (msg.type) {
        case "ready":
          setInvite(undefined);
          setConfig(msg.config);
          return;
        case "claim": {
          const c = msg.claim;
          setClaims((prev) => {
            const before = prev[c.id];
            if (c.status === "done" && !doneAt.current.has(c.id)) doneAt.current.set(c.id, Date.now());
            const newlySurfaced = c.surface && c.status === "done" && !(before?.surface && before.status === "done");
            if (newlySurfaced && c.label !== "respaldado") navigator.vibrate?.(c.label === "contradicho" ? [80, 60, 80] : 60);
            return { ...prev, [c.id]: c };
          });
          if (c.surface) setDismissed((d) => (d.has(c.id) ? new Set([...d].filter((x) => x !== c.id)) : d));
          return;
        }
        case "focus":
          setAsking(false);
          setFocusMsg(msg.message);
          if (msg.message) setTimeout(() => setFocusMsg(undefined), 6_000);
          return;
        case "notice":
          notify(msg.level, msg.text);
          return;
        case "detector_state":
          setDetectorBusy(msg.busy);
          return;
      }
    },
    [notify],
  );

  useEffect(() => {
    localStorage.setItem("mode", mode);
    link.current?.send({ type: "set_mode", mode });
  }, [mode]);

  useEffect(() => {
    localStorage.setItem("transcriptionLanguage", language);
    transcriber.current?.setLanguageCodes(LANGUAGES[language].codes);
    setLang(undefined);
  }, [language]);

  const sendTranscript = useCallback((kind: "final" | "interim", text: string) => {
    const s = ++seq.current;
    sentAt.current.set(s, Date.now());
    link.current?.send({ type: "transcript", kind, text, seq: s });
    return s;
  }, []);

  const stop = useCallback(() => {
    mic.current?.stop();
    mic.current = undefined;
    transcriber.current?.stop();
    transcriber.current = undefined;
    void wakeLock.current?.release();
    wakeLock.current = null;
    setStatus("stopped");
    setInterim("");
    setLevel(0);
  }, []);

  const onAuthError = useCallback(() => {
    link.current?.close();
    setConnected(false);
    stop();
    setInvite(storedCode() ? "invalid" : "needed");
  }, [stop]);

  useEffect(() => {
    const l = new ServerLink(
      onServer,
      () => l.send({ type: "hello", mode: modeRef.current }),
      setConnected,
      onAuthError,
    );
    link.current = l;
    return () => l.close();
  }, [onServer, onAuthError]);

  const start = useCallback(async () => {
    const t = new Transcriber({
      onAuthError,
      onInterim: (text) => {
        setInterim(text);
        sendTranscript("interim", text);
      },
      onFinal: (text, languageCode) => {
        const s = sendTranscript("final", text);
        setInterim("");
        setFinals((f) => [...f, { seq: s, text }].slice(-80));
        if (languageCode) setLang(languageCode);
      },
      onStatus: setStatus,
      onError: (m) => notify("error", m),
    }, LANGUAGES[language].codes);
    transcriber.current = t;
    try {
      await t.start();
      if (transcriber.current !== t) return;
      const input = await startMic((b64, rms) => {
        t.sendAudio(b64);
        setLevel(rms);
      });
      if (transcriber.current !== t) return input.stop();
      mic.current = input;
      const lock = await navigator.wakeLock?.request("screen").catch(() => null);
      if (transcriber.current !== t) return void lock?.release();
      wakeLock.current = lock ?? null;
    } catch (err) {
      if (transcriber.current !== t) return;
      notify("error", `No se pudo empezar: ${err instanceof Error ? err.message : String(err)}`);
      stop();
    }
  }, [language, notify, sendTranscript, stop, onAuthError]);

  const askButton = useCallback(() => {
    setAsking(true);
    setFocusMsg(undefined);
    link.current?.send({ type: "check_recent", windowMs: BUTTON_WINDOW_MS });
    setTimeout(() => setAsking(false), 15_000);
  }, []);

  const simulate = useCallback((text: string) => {
    const s = ++seq.current;
    sentAt.current.set(s, Date.now());
    link.current?.send({ type: "text_input", text, seq: s });
    setFinals((f) => [...f, { seq: s, text: `⌨ ${text}` }].slice(-80));
  }, []);

  const ordered = useMemo(() => Object.values(claims).sort((a, b) => b.createdAt - a.createdAt), [claims]);
  const cards = ordered.filter((c) => c.surface && !dismissed.has(c.id));
  const inFlight = ordered.filter((c) => c.status === "checking" && !c.surface);
  const listening = status === "live" || status === "reconnecting" || status === "connecting";

  const latencyOf = (c: Claim) => {
    const startTs = sentAt.current.get(c.segSeq);
    const endTs = doneAt.current.get(c.id);
    return startTs && endTs ? endTs - startTs : undefined;
  };

  if (invite) {
    return (
      <main className="invite">
        <div className="bg-glow" aria-hidden="true" />
        <form onSubmit={(event) => {
          event.preventDefault();
          const code = String(new FormData(event.currentTarget).get("code") ?? "").trim();
          if (!code) return;
          setInvite("checking");
          link.current?.enter(code);
        }}>
          <h1>Acceso por invitación</h1>
          <label htmlFor="invite-code">Código de invitación</label>
          <input id="invite-code" name="code" type="password" required autoComplete="off" autoFocus
            aria-invalid={invite === "invalid"} />
          {invite === "invalid" && <p role="alert">El código no es válido. Revisa tu invitación.</p>}
          <button type="submit" disabled={invite === "checking"}>
            {invite === "checking" ? "Comprobando…" : "Entrar"}
          </button>
        </form>
      </main>
    );
  }

  return (
    <div className="app">
      <div className="bg-glow" aria-hidden="true" />
      <header className="top">
        <div className="brand">
          <div className={`status-pill ${listening ? "on" : ""}`}>
            <span className="dot" style={{ transform: `scale(${1 + Math.min(level * 12, 1.3)})` }} />
            <span>
              {status === "live"
                ? "Escuchando en vivo"
                : status === "connecting"
                  ? "Conectando…"
                  : status === "reconnecting"
                    ? "Reconectando…"
                    : "En pausa"}
            </span>
            {language === "Auto" && lang && listening ? <span className="lang">{lang}</span> : null}
          </div>
          {!connected ? <span className="warn-badge">Sin servidor</span> : null}
        </div>

        <div className="top-controls">
          <div className="modes" role="group" aria-label="Modo de verificación">
            {(["radar", "auto", "manual"] as Mode[]).map((m) => (
              <button
                key={m}
                className={mode === m ? "active" : ""}
                aria-pressed={mode === m}
                onClick={() => setMode(m)}
                title={MODE_INFO[m].hint}
              >
                {MODE_INFO[m].name}
              </button>
            ))}
          </div>
          <div className="modes languages" role="group" aria-label="Idioma de transcripción">
            {(Object.keys(LANGUAGES) as Language[]).map((key) => (
              <button
                key={key}
                className={language === key ? "active" : ""}
                aria-pressed={language === key}
                onClick={() => setLanguage(key)}
                title={LANGUAGES[key].name}
              >
                {key}
              </button>
            ))}
          </div>
        </div>
      </header>

      {notices.length > 0 ? (
        <div className="notices">
          {notices.map((n) => (
            <div key={n.id} className={`notice ${n.level}`}>
              {n.text}
            </div>
          ))}
        </div>
      ) : null}

      <main className="stage">
        {inFlight.length > 0 || detectorBusy ? (
          <div className="activity-pill">
            <span className="spinner" />
            {inFlight.length > 0
              ? `Contrastando ${inFlight.length === 1 ? "1 dato" : `${inFlight.length} datos`} en Google…`
              : "Escaneando en vivo…"}
          </div>
        ) : null}
        {listening && interim && cards.length > 0 ? <p className="live-strip">«{interim}»</p> : null}

        {cards.length > 0 ? (
          <section className="cards">
            {cards.map((c) => (
              <Card
                key={c.id}
                claim={c}
                latencyMs={latencyOf(c)}
                onDismiss={() => setDismissed((d) => new Set(d).add(c.id))}
              />
            ))}
          </section>
        ) : (
          <section className="empty">
            <div className={`radar-ring ${listening ? "live" : ""}`}>
              <div className="radar-core">{listening ? "●" : "▶"}</div>
            </div>
            <h1>{listening ? `Modo ${MODE_INFO[mode].name} activo` : "Verificador en directo"}</h1>
            <p className="hint">{MODE_INFO[mode].hint}</p>
            {listening && interim ? <p className="live-caption">«{interim}»</p> : null}
            {!listening ? (
              <button className="cta-start" onClick={start}>
                Empezar a escuchar
              </button>
            ) : null}
            {focusMsg ? <p className="focus-msg">{focusMsg}</p> : null}
          </section>
        )}
      </main>

      {showHistory ? (
        <History
          claims={ordered}
          finals={finals}
          interim={interim}
          latencyOf={latencyOf}
          onSimulate={simulate}
          connected={connected}
          onCheck={(claimId) => link.current?.send({ type: "check_claim", claimId })}
          onClose={() => setShowHistory(false)}
          config={config}
        />
      ) : null}

      <footer className="dock">
        <button className={`dock-btn ${showHistory ? "active" : ""}`} onClick={() => setShowHistory((v) => !v)}>
          Historial <span className="count">{ordered.length}</span>
        </button>

        <button className="ask-btn" onClick={askButton} disabled={!connected || asking}>
          {asking ? "Buscando…" : "¿Es verdad?"}
        </button>

        <button className={`dock-btn ${listening ? "stop" : "start"}`} onClick={listening ? stop : start}>
          {listening ? "■ Pausar" : "▶ Escuchar"}
        </button>
      </footer>
    </div>
  );
}

function SpectrumBar({ sources, consensus }: { sources: Source[]; consensus?: string }) {
  if (!sources.length && !consensus) return null;
  const counts: Record<SourceLean, number> = { izquierda: 0, centro: 0, derecha: 0, oficial: 0, local: 0, especializado: 0, otro: 0 };
  for (const s of sources) counts[s.lean ?? "otro"]++;
  const total = sources.length || 1;
  const segments = (Object.keys(counts) as SourceLean[])
    .map((lean) => ({ lean, count: counts[lean] }))
    .filter((x) => x.count > 0);

  return (
    <div className="spectrum-box">
      {segments.length > 0 ? (
        <div className="spectrum-bar" aria-label="Espectro editorial de fuentes">
          {segments.map((seg) => (
            <div
              key={seg.lean}
              className={`seg ${seg.lean}`}
              style={{ width: `${(seg.count / total) * 100}%` }}
              title={`${LEAN_LABEL[seg.lean]}: ${seg.count}`}
            />
          ))}
        </div>
      ) : null}
      {consensus ? <p className="consensus-line">{consensus}</p> : null}
    </div>
  );
}

function SourcesList({ sources, compact = false }: { sources: Source[]; compact?: boolean }) {
  if (!sources.length) return null;
  return (
    <div className={`sources-wrap ${compact ? "compact" : ""}`}>
      {!compact ? <span className="sources-label">Fuentes contrastadas</span> : null}
      <div className="source-chips">
        {sources.map((s, idx) => {
          const lean = s.lean ?? "otro";
          return (
            <a
              key={`${s.url}-${idx}`}
              className={`source-chip lean-${lean}`}
              href={s.url}
              target="_blank"
              rel="noreferrer noopener"
              title={s.quote ?? `${s.title} (${LEAN_LABEL[lean]})`}
            >
              <span className={`lean-dot ${lean}`} />
              <span className="source-domain">{s.title}</span>
              <span className={`lean-tag ${lean}`}>{s.tag ?? LEAN_LABEL[lean]}</span>
              <span className="source-arrow" aria-hidden="true">↗</span>
            </a>
          );
        })}
      </div>
    </div>
  );
}

function Card({ claim: c, latencyMs, onDismiss }: { claim: Claim; latencyMs?: number; onDismiss: () => void }) {
  const checking = c.status === "checking";
  const label = c.label ?? "sin_datos";
  const cls = checking ? "checking" : label;

  return (
    <article className={`card ${cls}`}>
      <div className="card-head">
        <span className={`verdict-badge ${cls}`}>
          {checking ? (
            <>
              <span className="spinner sm" /> Contrastando…
            </>
          ) : (
            <>
              <span className="v-icon">{LABEL_ICON[label]}</span> {LABEL_TEXT[label]}
            </>
          )}
        </span>
        <div className="card-head-right">
          {latencyMs !== undefined ? <span className="time-chip">{(latencyMs / 1000).toFixed(1)} s</span> : null}
          <button className="x" onClick={onDismiss} aria-label="Cerrar tarjeta">
            ✕
          </button>
        </div>
      </div>

      <p className="claim-quote">«{c.claim}»</p>

      {c.summary ? <p className="verdict-summary">{c.summary}</p> : null}
      {c.explanation ? <p className="verdict-explanation">{c.explanation}</p> : null}

      <SpectrumBar sources={c.sources} consensus={c.consensus} />

      <SourcesList sources={c.sources} />

      <div className="card-foot">
        <span className="heard">Oído: «{c.quote}»</span>
        <Repeats claim={c} />
        {c.verifier ? <span className="engine-tag">{ENGINE_NAMES[c.verifier]}</span> : null}
      </div>
    </article>
  );
}

/** The same claim said again in other words: it shares this card and was not checked again. */
function Repeats({ claim: c }: { claim: Claim }) {
  const n = c.repeats?.length ?? 0;
  if (!n) return null;
  return (
    <span className="heard">
      Repetido {n === 1 ? "una vez" : `${n} veces`}: «{c.repeats![n - 1]!.quote}»
    </span>
  );
}

function History(props: {
  claims: Claim[];
  connected: boolean;
  onCheck: (claimId: string) => void;
  finals: { seq: number; text: string }[];
  interim: string;
  latencyOf: (c: Claim) => number | undefined;
  onSimulate: (text: string) => void;
  onClose: () => void;
  config?: PublicConfig;
}) {
  const [text, setText] = useState("");
  const done = props.claims.filter((c) => c.status === "done");
  const avg = (xs: (number | undefined)[]) => {
    const v = xs.filter((x): x is number => typeof x === "number");
    return v.length ? Math.round(v.reduce((a, b) => a + b, 0) / v.length) : undefined;
  };

  return (
    <aside className="history">
      <div className="history-head">
        <h2>Historial y pruebas</h2>
        <button className="x" onClick={props.onClose} aria-label="Cerrar historial">
          ✕
        </button>
      </div>

      <form
        className="simulate"
        onSubmit={(e) => {
          e.preventDefault();
          if (text.trim()) props.onSimulate(text.trim());
          setText("");
        }}
      >
        <input
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="Escribe una frase para probar sin micro…"
        />
        <button type="submit">Probar</button>
      </form>

      <h3>Datos detectados ({props.claims.length})</h3>
      {props.claims.length === 0 ? <p className="small">Todavía no se ha detectado ningún dato.</p> : null}
      <ul className="timeline">
        {props.claims.map((c) => {
          const lbl = c.label ?? "sin_datos";
          return (
            <li key={c.id} className={`timeline-item ${c.status === "done" ? lbl : c.status}`}>
              <div className="timeline-top">
                <span className={`verdict-badge sm ${c.status === "done" ? lbl : c.status}`}>
                  {c.status === "done" ? `${LABEL_ICON[lbl]} ${LABEL_TEXT[lbl]}` : statusText(c)}
                </span>
                {props.latencyOf(c) !== undefined ? (
                  <span className="time-chip">{(props.latencyOf(c)! / 1000).toFixed(1)} s</span>
                ) : null}
                {c.status === "candidate" || c.status === "error" || c.status === "skipped" ? (
                  <button className="timeline-check" disabled={!props.connected} onClick={() => props.onCheck(c.id)}>
                    Comprobar
                  </button>
                ) : null}
              </div>
              <p className="timeline-claim">{c.claim}</p>
              {c.note ? <p className="timeline-note">{c.note}</p> : null}
              {c.summary ? <p className="timeline-summary">{c.summary}</p> : null}
              {c.explanation ? <p className="timeline-explanation">{c.explanation}</p> : null}
              <Repeats claim={c} />
              <SourcesList sources={c.sources} compact />
            </li>
          );
        })}
      </ul>

      <h3>Transcripción reciente</h3>
      <div className="transcript">
        {props.finals.length === 0 && !props.interim ? <p className="small">Sin transcripción aún.</p> : null}
        {props.finals.slice(-25).map((f) => (
          <p key={f.seq}>{f.text}</p>
        ))}
        {props.interim ? <p className="interim">{props.interim}</p> : null}
      </div>

      <details className="debug-box">
        <summary>Métricas técnicas</summary>
        <p className="small">
          Detección: {avg(done.map((c) => c.timings.detectMs)) ?? "–"} ms · Verificación:{" "}
          {avg(done.map((c) => c.timings.verifyMs)) ?? "–"} ms · Total visible:{" "}
          {avg(done.map(props.latencyOf)) !== undefined ? `${(avg(done.map(props.latencyOf))! / 1000).toFixed(1)} s` : "–"}
        </p>
        {props.config ? (
          <p className="small">
            {props.config.transcribeModel} · {props.config.detectorModel} · {props.config.verifier} ({props.config.verifierModel})
          </p>
        ) : null}
      </details>
    </aside>
  );
}

function statusText(c: Claim): string {
  switch (c.status) {
    case "candidate":
      return c.note?.startsWith("En cola") ? "En cola" : "Detectado";
    case "checking":
      return "Comprobando…";
    case "skipped":
      return "Saltado";
    case "error":
      return "Error";
    default:
      return "";
  }
}
