import { useEffect, useRef } from "react";
import { plural, type Channel, type Place } from "./model";
import type { FactCheck } from "./useFactCheck";
import type { Levels, Listening } from "./useListening";

/** A dot that grows with the sound, so it is clear that each voice is being heard. */
function Meter({ levels, channel }: { levels: Levels; channel: Channel }) {
  const dot = useRef<HTMLSpanElement>(null);
  useEffect(
    () =>
      levels.subscribe((c, rms) => {
        if (c === channel && dot.current) dot.current.style.transform = `scale(${1 + Math.min(rms * 12, 1.3)})`;
      }),
    [levels, channel],
  );
  return <span className="dot" ref={dot} aria-hidden="true" />;
}

function statusText(fc: FactCheck, listening: Listening): string {
  if (fc.server === "lost") return "Sin conexión";
  switch (listening.status) {
    case "paused":
      return "En pausa";
    case "connecting":
      return "Conectando…";
    case "reconnecting": {
      const { yo, llamada } = listening.channels;
      if (yo === "reconnecting" && llamada === "live") return "Reconectando tu voz…";
      if (llamada === "reconnecting" && yo === "live") return "Reconectando la llamada…";
      return "Reconectando…";
    }
    case "live":
      return listening.shareLost ? "Solo te oigo a ti" : "Escuchando";
  }
}

interface Props {
  fc: FactCheck;
  listening: Listening;
  place: Place;
}

export function Status({ fc, listening, place }: Props) {
  const lost = fc.server === "lost";
  const live = listening.status === "live" && !lost;
  const tone = lost ? "off" : live && !listening.shareLost ? "on" : listening.status === "paused" ? "" : "wait";
  const voices = live && place === "llamada";
  return (
    <span className={`status-pill ${tone}`} role="status">
      {voices ? null : <Meter levels={listening.levels} channel="mesa" />}
      {statusText(fc, listening)}
      {voices ? (
        <span className="voices">
          <span className="voice">
            <Meter levels={listening.levels} channel="yo" /> Tú
          </span>
          {listening.shareLost ? null : (
            <span className="voice">
              <Meter levels={listening.levels} channel="llamada" /> Llamada
            </span>
          )}
        </span>
      ) : null}
    </span>
  );
}

/** Comes and goes with every claim, so it must never move what is being read. */
export function Checking({ count }: { count: number }) {
  return (
    <div className="activity" role="status">
      {count > 0 ? (
        <span className="activity-pill">
          <span className="spinner" aria-hidden="true" />
          Comprobando {plural(count, "dato", "datos")}…
        </span>
      ) : null}
    </div>
  );
}
