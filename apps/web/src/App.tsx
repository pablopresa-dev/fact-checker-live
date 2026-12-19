import { useEffect, useState } from "react";
import type { Mode } from "@fcl/shared";
import { callAudioSupported } from "./lib/call-audio";
import { consumeInvite } from "./lib/server";
import { BriefButton } from "./components/Brief";
import { DebugPanel } from "./components/DebugPanel";
import { Home } from "./components/Home";
import { Invite } from "./components/Invite";
import { LANGUAGES, isUseful, type Language, type Place } from "./components/model";
import { Session } from "./components/Session";
import { Settings } from "./components/Settings";
import { Status } from "./components/Status";
import { Summary } from "./components/Summary";
import { useFactCheck } from "./components/useFactCheck";
import { useListening } from "./components/useListening";

consumeInvite();

const DEBUG = new URLSearchParams(window.location.search).get("debug") === "1";
const CALL_SUPPORTED = callAudioSupported();

/** A setting remembered between visits. Nothing that was said is ever stored. */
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

  const fc = useFactCheck(mode);
  const listening = useListening({
    languageCodes: LANGUAGES[language].codes,
    vocabulary: fc.vocabulary,
    onText: fc.heard,
    onError: (message) => fc.notify("error", message),
    onAuthError: fc.rejectInvite,
  });

  const { end, forget } = listening;
  useEffect(() => {
    if (fc.invite) end();
  }, [fc.invite, end]);

  if (fc.invite) return <Invite state={fc.invite} onEnter={fc.enter} />;

  const idle = listening.status === "paused";
  const settings = { mode, onMode: setMode, language, onLanguage: setLanguage };

  const alerts = (
    <>
      <div className="notices" role="status">
        {fc.notices.map((n) => (
          <p key={n.id} className={`banner ${n.level}`}>
            {n.text}
          </p>
        ))}
      </div>
      {fc.server === "lost" ? (
        <p className="banner error" role="alert">
          <strong>Sin conexión.</strong> {navigator.onLine ? "El servidor no responde." : "Tu dispositivo no tiene internet."} Vuelvo a
          intentarlo solo{idle ? "." : "; lo que se diga ahora no se comprobará."}
        </p>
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

  if (screen === "session") {
    return (
      <Session
        fc={fc}
        listening={listening}
        place={place}
        settings={settings}
        alerts={alerts}
        debug={debug}
        onEnd={() => {
          end();
          setScreen("summary");
        }}
      />
    );
  }

  return (
    <div className="app">
      <div className="bg-glow" aria-hidden="true" />
      <header className="top">
        <span className="wordmark">¿Es verdad?</span>
        {idle ? null : <Status fc={fc} listening={listening} place={place} />}
      </header>
      {alerts}
      {screen === "home" ? (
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
            onStart={() => void listening.listen(place).then((ok) => ok && setScreen("session"))}
            onCancel={end}
          >
            <Settings {...settings} />
            <BriefButton brief={fc.brief} place={place} connected={fc.server === "open"} onSave={fc.setBrief} />
          </Home>
          {debug}
        </>
      ) : (
        <Summary
          claims={fc.all.filter(isUseful)}
          span={fc.span}
          place={place}
          onBack={() => setScreen("session")}
          onNew={() => {
            forget();
            fc.reset();
            setScreen("home");
          }}
        />
      )}
    </div>
  );
}
