import { useEffect, useRef } from "react";
import type { UiLocale } from "@fcl/shared";
import { quote, useLocale } from "../lib/i18n";
import { plural, speakerName, type Channel, type Place } from "./model";
import type { FactCheck } from "./useFactCheck";
import type { Levels, Listening } from "./useListening";

/** A dot that grows with the voice. Audio-rate updates stay outside React. Without a channel, the louder voice. */
export function Level({ levels, channel }: { levels: Levels; channel?: Channel }) {
  const dot = useRef<HTMLElement>(null);
  useEffect(() => {
    const samples: Record<Channel, number> = { mesa: 0, yo: 0, llamada: 0 };
    return levels.subscribe((source, rms) => {
      if (!dot.current || (channel && source !== channel)) return;
      samples[source] = rms;
      const volume = Math.min(1, Math.max(samples.mesa, samples.yo, samples.llamada) * 10);
      dot.current.style.transform = `scale(${0.55 + volume * 0.75})`;
      samples.mesa *= 0.8;
      samples.yo *= 0.8;
      samples.llamada *= 0.8;
    });
  }, [levels, channel]);
  return <i className="level" ref={dot} aria-hidden="true" />;
}

function statusText(fc: FactCheck, listening: Listening, locale: UiLocale): string {
  const en = locale === "en";
  if (fc.server === "lost") return en ? "No connection" : "Sin conexión";
  switch (listening.status) {
    case "paused":
      return en ? "Paused" : "En pausa";
    case "connecting":
      return en ? "Connecting…" : "Conectando…";
    case "reconnecting": {
      const { yo, llamada } = listening.channels;
      if (yo === "reconnecting" && llamada === "live") return en ? "Reconnecting your voice…" : "Reconectando tu voz…";
      if (llamada === "reconnecting" && yo === "live") return en ? "Reconnecting the call…" : "Reconectando la llamada…";
      return en ? "Reconnecting…" : "Reconectando…";
    }
    case "live":
      if (fc.checking) {
        return en ? `Checking ${plural(fc.checking, "claim", "claims")}…` : `Comprobando ${plural(fc.checking, "dato", "datos")}…`;
      }
      return listening.shareLost ? (en ? "Only hearing you" : "Solo te oigo a ti") : en ? "Listening" : "Escuchando";
  }
}

interface Props {
  fc: FactCheck;
  listening: Listening;
  place: Place;
}

/**
 * How it goes, in words. The dot moves with the voice, or is hollow when nothing is being heard.
 * `voices`: each voice has its own dot next to this one.
 */
export function Status({ fc, listening, voices = false }: Omit<Props, "place"> & { voices?: boolean }) {
  const locale = useLocale();
  const off = fc.server === "lost" || listening.status === "paused";
  const live = listening.status === "live";
  return (
    <b className="status">
      {off ? (
        <i className="level off" aria-hidden="true" />
      ) : !live ? (
        <i className="level wait" aria-hidden="true" />
      ) : voices ? null : (
        <Level levels={listening.levels} />
      )}
      <span role="status">{statusText(fc, listening, locale)}</span>
    </b>
  );
}

/** In a call, each voice with its own level: it shows at once which of the two is not being heard. */
export function Voices({ listening }: Pick<Props, "listening">) {
  const locale = useLocale();
  if (listening.status !== "live") return null;
  return (
    <span className="voices">
      {(["yo", "llamada"] as const)
        .filter((s) => s === "yo" || !listening.shareLost)
        .map((s) => (
          <span key={s}>
            <Level levels={listening.levels} channel={s} />
            {speakerName(s, locale)}
          </span>
        ))}
    </span>
  );
}

/** The end of a long text, which is what has just been said. */
function tail(text: string, max: number): string {
  if (text.length <= max) return text;
  const cut = text.slice(-max);
  return `…${cut.slice(cut.indexOf(" ") + 1)}`;
}

/**
 * What is being said right now, or the last sentence heard: the proof that it is listening. It never takes more room
 * than it has, so that what is being read below does not move.
 */
export function Hearing({ fc, listening, place }: Props) {
  const locale = useLocale();
  const { interim } = listening;
  const last = fc.lines.at(-1);
  const now = (["mesa", "yo", "llamada"] as const).flatMap((s) => {
    const text = interim[s];
    return text ? [{ text, speaker: s === "mesa" ? undefined : s }] : [];
  });
  const lines = now.length ? now : last ? [last] : [];
  const narrow = window.innerWidth <= 800;
  const letters = ((narrow ? 2 : 1) * window.innerWidth * 0.86) / (Math.max(17, Math.min(window.innerWidth * 0.0125, 21)) * 0.54);
  const room = Math.max(20, Math.floor((letters - (!narrow && place === "llamada" ? 60 : 28)) / Math.max(1, lines.length)));
  return (
    <p className="hear-text">
      <Status fc={fc} listening={listening} voices={place === "llamada"} />
      {lines.map(({ text, speaker }) => (
        <span key={speaker ?? "mesa"}>
          {speaker && lines.length > 1 ? `${speakerName(speaker, locale)}: ` : ""}{quote(tail(text, room), locale)}{" "}
        </span>
      ))}
    </p>
  );
}
