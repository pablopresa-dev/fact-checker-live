import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { Mode } from "@fcl/shared";
import { EnNumeros } from "./features/numeros/EnNumeros";
import { cuentan } from "./features/numeros/datos";
import { usePersonas } from "./features/numeros/QuienLoDijo";
import { useGuardado } from "./features/numeros/useGuardado";
import { usePronosticos } from "./features/pronostico/usePronosticos";
import { Compartir } from "./features/tarjeta/Compartir";
import { callAudioSupported } from "./lib/call-audio";
import { LocaleProvider, initialLanguageFromUrl, resolveLocale } from "./lib/i18n";
import { consumeCallStart, consumeInvite } from "./lib/server";
import { Banner } from "./components/Banner";
import { BriefButton } from "./components/Brief";
import { DebugPanel } from "./components/DebugPanel";
import { Home } from "./components/Home";
import { Invite } from "./components/Invite";
import { LANGUAGES, isUseful, type Language, type Place } from "./components/model";
import { Session } from "./components/Session";
import { Settings } from "./components/Settings";
import { Summary } from "./components/Summary";
import { useFactCheck } from "./components/useFactCheck";
import { useListening } from "./components/useListening";
import { useSoundFeedback } from "./components/useSoundFeedback";

consumeInvite();
const CALL_START = consumeCallStart();
if (CALL_START) localStorage.setItem("place", "llamada");
const URL_LANGUAGE = initialLanguageFromUrl(window.location.search);
if (URL_LANGUAGE) localStorage.setItem("transcriptionLanguage", URL_LANGUAGE);

const DEBUG = new URLSearchParams(window.location.search).get("debug") === "1";
const CALL_SUPPORTED = callAudioSupported();

/** A setting remembered between visits. The results have their own place, and only with permission: see `useGuardado`. */
function useChoice<T extends string>(key: string, options: readonly T[], fallback: T) {
  const [value, setValue] = useState<T>(() => options.find((o) => o === localStorage.getItem(key)) ?? fallback);
  useEffect(() => localStorage.setItem(key, value), [key, value]);
  return [value, setValue] as const;
}

export function App() {
  const [place, setPlace] = useChoice<Place>("place", ["persona", "llamada"], "persona");
  const [mode, setMode] = useChoice<Mode>("mode", ["radar", "auto", "manual"], "radar");
  const [language, setLanguage] = useChoice<Language>("transcriptionLanguage", ["ES", "EN", "Auto"], "ES");
  const [screen, setScreen] = useState<"home" | "session" | "summary">("home");
  /** The meeting notice brought the person here: take them to the start button. Nothing starts by itself. */
  const [focusStart, setFocusStart] = useState(CALL_START);

  const locale = resolveLocale(language);
  const en = locale === "en";
  useEffect(() => {
    document.documentElement.lang = locale;
  }, [locale]);

  const fc = useFactCheck(mode, locale);
  const listening = useListening({
    languageCodes: LANGUAGES[language].codes,
    vocabulary: fc.vocabulary,
    locale,
    onText: fc.heard,
    onError: (message) => fc.notify("error", message),
    onAuthError: fc.rejectInvite,
  });

  const useful = useMemo(() => fc.all.filter(isUseful), [fc.all]);
  const names = fc.brief?.participants?.map((p) => p.name) ?? [];
  const personas = usePersonas(names, locale);
  const pronostico = usePronosticos();
  const guardado = useGuardado({
    claims: useful,
    place,
    span: fc.span,
    topics: fc.topics,
    guesses: pronostico.pronosticos,
    who: personas.who,
    title: fc.brief?.topic,
  }, undefined, locale);

  useSoundFeedback(fc.all);

  /** The topics cost a request: only at the end, only when the results are kept, and once for the same claims. */
  const { wrapUp } = fc;
  const keeps = guardado.estado === "guardando" || guardado.estado === "guardada";
  const untold = useMemo(
    () =>
      cuentan(useful)
        .filter((c) => !fc.topics?.[c.id])
        .map((c) => c.id)
        .join(),
    [useful, fc.topics],
  );
  const asked = useRef("");
  useEffect(() => {
    // After a cut nobody answers what was asked before it.
    if (fc.server !== "open") asked.current = "";
    else if (screen !== "summary" || !keeps || !untold || asked.current === untold) return;
    else {
      asked.current = untold;
      wrapUp("topics");
    }
  }, [screen, keeps, untold, fc.server, wrapUp]);

  /** «En números» goes over the screen it was opened from, which stays as it was. */
  const [numbers, setNumbers] = useState(false);
  const cameFrom = useRef<{ y: number; element: Element | null }>(undefined);
  const openNumbers = useCallback(() => {
    cameFrom.current = { y: window.scrollY, element: document.activeElement };
    setNumbers(true);
  }, []);
  useEffect(() => {
    const from = cameFrom.current;
    if (numbers || !from) return;
    cameFrom.current = undefined;
    window.scrollTo(0, from.y);
    const button = from.element?.isConnected ? from.element : document.getElementById("to-numbers");
    (button as HTMLElement | null)?.focus({ preventScroll: true });
  }, [numbers]);

  const { end, forget } = listening;
  useEffect(() => {
    if (fc.invite) end();
  }, [fc.invite, end]);

  const canPrepare = screen === "home" && listening.status === "paused";
  useEffect(() => {
    // Sent by the extension when this tab was already open. A session or its summary is left alone.
    const prepare = () => {
      if (!canPrepare) return;
      forget();
      setPlace("llamada");
      setFocusStart(true);
    };
    window.addEventListener("inicio-llamada", prepare);
    return () => window.removeEventListener("inicio-llamada", prepare);
  }, [canPrepare, forget, setPlace]);

  if (fc.invite) {
    return (
      <LocaleProvider locale={locale}>
        <Invite state={fc.invite} onEnter={fc.enter} />
      </LocaleProvider>
    );
  }

  const idle = listening.status === "paused";
  const settings = { mode, onMode: setMode, language, onLanguage: setLanguage };

  const alerts = (
    <>
      <div className="notices" role="status">
        {fc.notices.map((n) => (
          <Banner key={n.id} level={n.level}>
            {n.text}
          </Banner>
        ))}
      </div>
      {fc.server === "lost" ? (
        <Banner level="error" role="alert">
          {en ? (
            <>
              <strong>No connection.</strong> {navigator.onLine ? "The server isn't responding." : "Your device is offline."} Retrying
              automatically{idle ? "." : " and pending sentences will be checked."}
            </>
          ) : (
            <>
              <strong>Sin conexión.</strong> {navigator.onLine ? "El servidor no responde." : "Tu dispositivo no tiene internet."} Vuelvo a
              intentarlo solo{idle ? "." : " y comprobaré las frases pendientes."}
            </>
          )}
        </Banner>
      ) : null}
    </>
  );
  const debug = DEBUG ? (
    <DebugPanel
      fc={fc}
      onTyped={(text) => {
        fc.typed(text);
        setScreen("session");
      }}
    />
  ) : null;

  const shareable = (content: React.ReactNode) => (
    <LocaleProvider locale={locale}>
      <Compartir claims={fc.all} names={names}>
        {content}
      </Compartir>
    </LocaleProvider>
  );

  if (screen === "session") {
    return shareable(
      <Session
        fc={fc}
        listening={listening}
        place={place}
        settings={settings}
        personas={personas}
        guardado={guardado}
        pronostico={pronostico}
        alerts={alerts}
        debug={debug}
        onEnd={() => {
          end();
          setScreen("summary");
        }}
      />,
    );
  }

  if (screen === "summary") {
    return shareable(
      <>
        <div hidden={numbers}>
          <Summary
            claims={useful}
            span={fc.span}
            place={place}
            personas={personas}
            guardado={guardado}
            encuentro={fc.ground}
            connected={fc.server === "open"}
            alerts={alerts}
            onGround={() => wrapUp("ground")}
            onNumbers={openNumbers}
            onBack={() => setScreen("session")}
            onNew={() => {
              forget();
              fc.reset();
              personas.limpiar();
              pronostico.vaciar();
              asked.current = "";
              setScreen("home");
            }}
          />
        </div>
        {numbers ? <EnNumeros onBack={() => setNumbers(false)} /> : null}
      </>,
    );
  }

  if (numbers) {
    return (
      <LocaleProvider locale={locale}>
        <EnNumeros onBack={() => setNumbers(false)} />
      </LocaleProvider>
    );
  }

  return shareable(
    <>
      <Home
        place={place}
        onPlace={(p) => {
          forget();
          setPlace(p);
        }}
        callSupported={CALL_SUPPORTED}
        disabled={fc.server !== "open"}
        starting={!idle}
        failure={listening.failure}
        alerts={alerts}
        focusStart={focusStart}
        onFocused={() => setFocusStart(false)}
        onStart={() => void listening.listen(place).then((ok) => ok && setScreen("session"))}
        onCancel={end}
        verifier={fc.config?.verifier}
        onNumbers={openNumbers}
        onToggleLocale={() => setLanguage(en ? "ES" : "EN")}
      >
        <Settings {...settings} />
        <BriefButton brief={fc.brief} place={place} connected={fc.server === "open"} onSave={fc.setBrief} />
      </Home>
      {debug}
    </>,
  );
}
