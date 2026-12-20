import { useState } from "react";
import type { Mode } from "@fcl/shared";
import { isUseful, type Language } from "../components/model";
import { Session } from "../components/Session";
import { Summary } from "../components/Summary";
import type { FactCheck } from "../components/useFactCheck";
import { Levels, type Listening } from "../components/useListening";
import { DEMO_CLAIMS } from "./data";
import "./demo.css";

const none = () => {};
const levels = new Levels();
const span = { from: DEMO_CLAIMS[0]!.createdAt, to: DEMO_CLAIMS.at(-1)!.createdAt };
const all = [...DEMO_CLAIMS].reverse();
const useful = all.filter(isUseful);

/** `?demo=1`, only in development: the real screens with made-up data. It opens no microphone and no connection. */
export function Demo() {
  const [screen, setScreen] = useState<"session" | "summary">("session");
  const [mode, setMode] = useState<Mode>("radar");
  const [language, setLanguage] = useState<Language>("ES");
  const [gone, setGone] = useState<string[]>([]);
  const [answer, setAnswer] = useState<string>();
  const explain = () => setAnswer("Son datos de ejemplo: aquí no se escucha ni se comprueba nada.");

  const fc: FactCheck = {
    server: "open", invite: undefined, config: undefined, notices: [], detecting: false, asking: false, answer, lines: [],
    all,
    verdicts: all.filter((c) => c.status === "done"),
    cards: all.filter((c) => !gone.includes(c.id)),
    checking: all.filter((c) => c.status === "checking").length,
    canCheck: (c) => c.status === "candidate" || c.status === "error",
    canDeepen: (c) => !!c.doubtful,
    brief: null, vocabulary: [], setBrief: explain, span,
    latencyOf: () => undefined, notify: none, heard: none, typed: none, ask: explain, check: explain, deepen: explain,
    dismiss: (id) => setGone((g) => [...g, id]),
    enter: none, reset: none, rejectInvite: none,
  };
  const listening: Listening = {
    status: "paused", channels: {}, shareLost: false, sharing: () => false, failure: undefined,
    interim: {}, heardLanguage: undefined, levels,
    listen: async () => {
      explain();
      return false;
    },
    pause: none, reshare: async () => {}, end: none, forget: none,
  };

  return (
    <>
      <p className="demo-flag">DATOS DE EJEMPLO</p>
      {screen === "session" ? (
        <Session
          fc={fc}
          listening={listening}
          place="llamada"
          settings={{ mode, onMode: setMode, language, onLanguage: setLanguage }}
          alerts={null}
          debug={null}
          onEnd={() => setScreen("summary")}
        />
      ) : (
        <div className="app">
          <Summary claims={useful} span={span} place="llamada" onBack={() => setScreen("session")} onNew={() => setScreen("session")} />
        </div>
      )}
    </>
  );
}
