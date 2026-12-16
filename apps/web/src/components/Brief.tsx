import { useEffect, useRef, useState } from "react";
import { BRIEF_LIMITS, type BriefParticipant, type SessionBrief, type Speaker } from "@fcl/shared";
import { briefFrom, briefSummary, draftOf, vocabularyTerms, type ParticipantDraft } from "./brief-text";
import type { Place } from "./model";

interface Props {
  /** The version the server is using. */
  brief: SessionBrief | null;
  place: Place;
  connected: boolean;
  onSave: (brief: SessionBrief | null) => void;
}

/** Optional and out of the way: a line before starting, a small button during the session. */
export function BriefButton({ small = false, ...props }: Props & { small?: boolean }) {
  const [open, setOpen] = useState(false);
  const { brief } = props;
  const dialog = open ? <BriefDialog {...props} onClose={() => setOpen(false)} /> : null;
  if (small) {
    return (
      <>
        <button type="button" className="dock-btn brief-btn" aria-haspopup="dialog" title={brief ? briefSummary(brief) : undefined} onClick={() => setOpen(true)}>
          {brief ? "Ficha ✓" : "Ficha"}
        </button>
        {dialog}
      </>
    );
  }
  return (
    <div className="brief-line">
      <div>
        <span className="field-label">Ficha de la conversación (opcional)</span>
        <p className="hint">{brief ? briefSummary(brief) : "Tema, quién habla y palabras difíciles, para entender mejor los nombres."}</p>
      </div>
      <button type="button" className="dock-btn" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {brief ? "Cambiar ficha" : "Añadir ficha"}
      </button>
      {dialog}
    </div>
  );
}

function BriefDialog({ brief, place, connected, onSave, onClose }: Props & { onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [topic, setTopic] = useState(brief?.topic ?? "");
  const [people, setPeople] = useState<ParticipantDraft[]>(() => draftOf(brief));
  const [words, setWords] = useState(brief?.vocabulary?.join(", ") ?? "");
  const nextId = useRef(people.length);
  const call = place === "llamada";
  const terms = vocabularyTerms(words).length;
  const extra = terms - BRIEF_LIMITS.vocabulary;

  // Always closed through the dialog itself, so the browser returns the focus to the button that opened it.
  useEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal();
  }, []);

  const close = () => dialog.current?.close();
  const change = (id: number, values: Partial<BriefParticipant>) =>
    setPeople((list) => list.map((p) => (p.id === id ? { ...p, ...values } : p)));

  return (
    <dialog ref={dialog} className="history brief" aria-labelledby="brief-title" onClose={onClose}>
      <form
        className="history-in"
        onSubmit={(e) => {
          e.preventDefault();
          if (!connected) return;
          onSave(briefFrom(topic, people, words, call));
          close();
        }}
      >
        <div className="history-head">
          <h2 id="brief-title">Ficha de la conversación</h2>
          <button type="button" className="x" onClick={close} aria-label="Cerrar sin guardar">
            ✕
          </button>
        </div>
        <p className="hint">Rellena solo lo que quieras. Ayuda a reconocer los nombres; no se comprueba nada de lo que pongas aquí.</p>

        <label className="field">
          <span className="field-label">Tema</span>
          <input value={topic} maxLength={BRIEF_LIMITS.topic} onChange={(e) => setTopic(e.target.value)} placeholder="La reforma de las pensiones" />
        </label>

        <fieldset className="people">
          <legend className="field-label">Participantes</legend>
          {people.map((p, i) => (
            <div key={p.id} className="person" role="group" aria-label={`Participante ${i + 1}`}>
              <input
                value={p.name}
                maxLength={BRIEF_LIMITS.name}
                aria-label="Nombre"
                placeholder="Nombre"
                autoComplete="off"
                autoFocus={p.added}
                onChange={(e) => change(p.id, { name: e.target.value })}
              />
              <button
                type="button"
                className="x"
                aria-label={`Quitar a ${p.name.trim() || `participante ${i + 1}`}`}
                onClick={() => setPeople((list) => list.filter((x) => x.id !== p.id))}
              >
                ✕
              </button>
              <input
                value={p.role ?? ""}
                maxLength={BRIEF_LIMITS.role}
                aria-label="Cargo o quién es"
                placeholder="Cargo o quién es"
                autoComplete="off"
                onChange={(e) => change(p.id, { role: e.target.value })}
              />
              {call ? (
                <select
                  value={p.speaker ?? ""}
                  aria-label="Dónde se le oye"
                  onChange={(e) => change(p.id, { speaker: (e.target.value || undefined) as Speaker | undefined })}
                >
                  <option value="">¿Dónde se le oye?</option>
                  <option value="yo">Soy yo</option>
                  <option value="llamada">En la llamada</option>
                </select>
              ) : null}
            </div>
          ))}
          <button
            type="button"
            className="check-btn"
            disabled={people.length >= BRIEF_LIMITS.participants}
            onClick={() => setPeople([...people, { id: nextId.current++, name: "", added: true }])}
          >
            {people.length >= BRIEF_LIMITS.participants ? `Máximo ${BRIEF_LIMITS.participants} participantes` : "Añadir participante"}
          </button>
        </fieldset>

        <label className="field">
          <span className="field-label">Nombres y palabras difíciles, separados por comas</span>
          <textarea value={words} rows={3} onChange={(e) => setWords(e.target.value)} placeholder="AIReF, Escrivá, cuota de solidaridad" />
        </label>
        <p className={`small ${extra > 0 ? "over" : ""}`} role="status">
          {extra > 0
            ? `Caben ${BRIEF_LIMITS.vocabulary}: ${extra === 1 ? "el último no se usará" : `los ${extra} últimos no se usarán`}.`
            : `${terms} de ${BRIEF_LIMITS.vocabulary}`}
        </p>

        <div className="brief-actions">
          <button type="submit" className="ask-btn" disabled={!connected}>
            Guardar ficha
          </button>
          {brief ? (
            <button
              type="button"
              className="dock-btn"
              disabled={!connected}
              onClick={() => {
                onSave(null);
                close();
              }}
            >
              Quitar ficha
            </button>
          ) : null}
        </div>
        {connected ? null : <p className="small over">Sin conexión con el servidor: espera a que vuelva para guardar.</p>}
        <p className="small">Se envía a Google junto con la conversación. No se guarda: se borra al empezar otra sesión o cerrar la página.</p>
      </form>
    </dialog>
  );
}
