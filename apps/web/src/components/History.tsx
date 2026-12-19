import { useEffect, useRef, useState } from "react";
import { LABEL_TEXT, type Claim, type Label, type Speaker } from "@fcl/shared";
import { LABELS, SPEAKER_NAME, labelOf, type Place } from "./model";
import { VerdictBody, VerdictWord, Who } from "./Verdict";

type VerdictFilter = Label | "pendiente" | "todos";

const verdictOf = (c: Claim): VerdictFilter => (c.status === "done" ? labelOf(c) : "pendiente");

const VERDICTS: [VerdictFilter, string][] = [
  ["todos", "Todos"],
  ...LABELS.map((l): [VerdictFilter, string] => [l, LABEL_TEXT[l]]),
  ["pendiente", "Pendientes"],
];

interface Props {
  claims: Claim[];
  place: Place;
  canCheck: (c: Claim) => boolean;
  onCheck: (id: string) => void;
  canDeepen: (c: Claim) => boolean;
  onDeepen: (id: string) => void;
  onClose: () => void;
}

export function History({ claims, place, canCheck, onCheck, canDeepen, onDeepen, onClose }: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [verdict, setVerdict] = useState<VerdictFilter>("todos");
  const [speaker, setSpeaker] = useState<Speaker | "todos">("todos");

  // Always closed through the dialog itself, so the browser returns the focus to the button that opened it.
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  const bySpeaker = claims.filter((c) => speaker === "todos" || c.speaker === speaker || c.attribution === "dudosa");
  const shown = bySpeaker.filter((c) => verdict === "todos" || verdictOf(c) === verdict);

  return (
    <dialog
      ref={dialog}
      className="history"
      aria-labelledby="history-title"
      onClose={onClose}
      onClick={(e) => e.target === e.currentTarget && e.currentTarget.close()}
    >
      <div className="history-in">
        <div className="history-head">
          <h2 id="history-title">Historial</h2>
          <button type="button" className="x" onClick={() => dialog.current?.close()} aria-label="Cerrar historial">
            ✕
          </button>
        </div>

        <div className="filters" role="group" aria-label="Filtrar por veredicto">
          {VERDICTS.map(([key, name]) => (
            <button key={key} type="button" className="filter" aria-pressed={verdict === key} onClick={() => setVerdict(key)}>
              {name}{" "}
              <span className="count">{key === "todos" ? bySpeaker.length : bySpeaker.filter((c) => verdictOf(c) === key).length}</span>
            </button>
          ))}
        </div>
        {place === "llamada" ? (
          <div className="filters" role="group" aria-label="Filtrar por quién habló">
            {(["todos", "yo", "llamada"] as const).map((key) => (
              <button key={key} type="button" className="filter" aria-pressed={speaker === key} onClick={() => setSpeaker(key)}>
                {key === "todos" ? "Todas las voces" : SPEAKER_NAME[key]}
              </button>
            ))}
          </div>
        ) : null}

        {shown.length === 0 ? (
          <p className="hint">{claims.length ? "Nada con este filtro." : "Todavía no se ha detectado ningún dato."}</p>
        ) : null}
        <ul className="timeline">
          {shown.map((c) => (
            <li key={c.id} className="timeline-item">
              <div className="timeline-top">
                <VerdictWord claim={c} size="sm" />
                <Who claim={c} withTime />
              </div>
              <VerdictBody
                claim={c}
                all={claims}
                canCheck={canCheck(c)}
                onCheck={() => onCheck(c.id)}
                canDeepen={canDeepen(c)}
                onDeepen={() => onDeepen(c.id)}
              />
            </li>
          ))}
        </ul>
      </div>
    </dialog>
  );
}
