import { useRef, useState } from "react";
import { BRIEF_LIMITS, type BriefParticipant, type SessionBrief, type Speaker } from "@fcl/shared";
import { useLocale } from "../lib/i18n";
import { briefFrom, briefSummary, draftOf, vocabularyTerms, type ParticipantDraft } from "./brief-text";
import { Dialog } from "./Dialog";
import type { Place } from "./model";

interface Props {
  /** The version the server is using. */
  brief: SessionBrief | null;
  place: Place;
  connected: boolean;
  onSave: (brief: SessionBrief | null) => void;
}

/** Optional and out of the way, with the rest of the settings. */
export function BriefButton(props: Props) {
  const locale = useLocale();
  const en = locale === "en";
  const [open, setOpen] = useState(false);
  const { brief } = props;
  return (
    <>
      <span className="field-label">{en ? "Conversation brief (optional)" : "Ficha de la conversación (opcional)"}</span>
      <p className="hint">
        {brief
          ? briefSummary(brief, locale)
          : en
            ? "Topic, who's speaking, and tricky words, to help recognize names."
            : "Tema, quién habla y palabras difíciles, para entender mejor los nombres."}
      </p>
      <button type="button" className="btn" aria-haspopup="dialog" onClick={() => setOpen(true)}>
        {brief ? (en ? "Edit brief" : "Cambiar ficha") : en ? "Add brief" : "Añadir ficha"}
      </button>
      {open ? <BriefDialog {...props} onClose={() => setOpen(false)} /> : null}
    </>
  );
}

function BriefDialog({ brief, place, connected, onSave, onClose }: Props & { onClose: () => void }) {
  const locale = useLocale();
  const en = locale === "en";
  const [topic, setTopic] = useState(brief?.topic ?? "");
  const [people, setPeople] = useState<ParticipantDraft[]>(() => draftOf(brief));
  const [words, setWords] = useState(brief?.vocabulary?.join(", ") ?? "");
  const nextId = useRef(people.length);
  const call = place === "llamada";
  const terms = vocabularyTerms(words).length;
  const extra = terms - BRIEF_LIMITS.vocabulary;

  const change = (id: number, values: Partial<BriefParticipant>) =>
    setPeople((list) => list.map((p) => (p.id === id ? { ...p, ...values } : p)));

  return (
    <Dialog title={en ? "Conversation brief" : "Ficha de la conversación"} className="wide" light={false} onClose={onClose}>
      {(close) => (
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!connected) return;
          onSave(briefFrom(topic, people, words, call));
          close();
        }}
      >
        <p className="hint">
          {en
            ? "Fill in only what you want. It helps recognize names; nothing you write here is fact-checked."
            : "Rellena solo lo que quieras. Ayuda a reconocer los nombres; no se comprueba nada de lo que pongas aquí."}
        </p>

        <label>
          <span className="field-label">{en ? "Topic" : "Tema"}</span>
          <input
            value={topic}
            maxLength={BRIEF_LIMITS.topic}
            onChange={(e) => setTopic(e.target.value)}
            placeholder={en ? "The pension reform" : "La reforma de las pensiones"}
          />
        </label>

        <fieldset>
          <legend className="field-label">{en ? "Participants" : "Participantes"}</legend>
          {people.map((p, i) => (
            <div key={p.id} className="person" role="group" aria-label={en ? `Participant ${i + 1}` : `Participante ${i + 1}`}>
              <input
                value={p.name}
                maxLength={BRIEF_LIMITS.name}
                aria-label={en ? "Name" : "Nombre"}
                placeholder={en ? "Name" : "Nombre"}
                autoComplete="off"
                autoFocus={p.added}
                onChange={(e) => change(p.id, { name: e.target.value })}
              />
              <button
                type="button"
                className="quiet"
                aria-label={
                  en
                    ? `Remove ${p.name.trim() || `participant ${i + 1}`}`
                    : `Quitar a ${p.name.trim() || `participante ${i + 1}`}`
                }
                onClick={() => setPeople((list) => list.filter((x) => x.id !== p.id))}
              >
                {en ? "Remove" : "Quitar"}
              </button>
              <input
                value={p.role ?? ""}
                maxLength={BRIEF_LIMITS.role}
                aria-label={en ? "Role or who they are" : "Cargo o quién es"}
                placeholder={en ? "Role or who they are" : "Cargo o quién es"}
                autoComplete="off"
                onChange={(e) => change(p.id, { role: e.target.value })}
              />
              {call ? (
                <select
                  value={p.speaker ?? ""}
                  aria-label={en ? "Where they're heard" : "Dónde se le oye"}
                  onChange={(e) => change(p.id, { speaker: (e.target.value || undefined) as Speaker | undefined })}
                >
                  <option value="">{en ? "Where are they heard?" : "¿Dónde se le oye?"}</option>
                  <option value="yo">{en ? "It's me" : "Soy yo"}</option>
                  <option value="llamada">{en ? "On the call" : "En la llamada"}</option>
                </select>
              ) : null}
            </div>
          ))}
          <button
            type="button"
            className="btn"
            disabled={people.length >= BRIEF_LIMITS.participants}
            onClick={() => setPeople([...people, { id: nextId.current++, name: "", added: true }])}
          >
            {people.length >= BRIEF_LIMITS.participants
              ? en ? `Up to ${BRIEF_LIMITS.participants} participants` : `Máximo ${BRIEF_LIMITS.participants} participantes`
              : en ? "Add participant" : "Añadir participante"}
          </button>
        </fieldset>

        <label>
          <span className="field-label">
            {en ? "Names and tricky terms, separated by commas" : "Nombres y palabras difíciles, separados por comas"}
          </span>
          <textarea
            value={words}
            rows={3}
            onChange={(e) => setWords(e.target.value)}
            placeholder={en ? "ECB, Lagarde, CPI, Eurostat" : "AIReF, Escrivá, cuota de solidaridad"}
          />
        </label>
        <p className="hint" role="status">
          {extra > 0
            ? en
              ? `Up to ${BRIEF_LIMITS.vocabulary} fit: ${extra === 1 ? "the last one won't be used" : `the last ${extra} won't be used`}.`
              : `Caben ${BRIEF_LIMITS.vocabulary}: ${extra === 1 ? "el último no se usará" : `los ${extra} últimos no se usarán`}.`
            : en
              ? `${terms} of ${BRIEF_LIMITS.vocabulary}`
              : `${terms} de ${BRIEF_LIMITS.vocabulary}`}
        </p>

        <div className="actions">
          <button type="submit" className="main" disabled={!connected}>
            {en ? "Save brief" : "Guardar ficha"}
          </button>
          {brief ? (
            <button
              type="button"
              className="btn"
              disabled={!connected}
              onClick={() => {
                onSave(null);
                close();
              }}
            >
              {en ? "Remove brief" : "Quitar ficha"}
            </button>
          ) : null}
        </div>
        {connected ? null : (
          <p className="hint">
            {en ? "No connection to the server: wait for it to reconnect to save." : "Sin conexión con el servidor: espera a que vuelva para guardar."}
          </p>
        )}
        <p className="hint">
          {en
            ? "Sent to Google along with the conversation. If you save results, the topic and any names you assign stay on this device. Everything else is deleted when you start another conversation or close the page."
            : "Se envía a Google junto con la conversación. Si guardas los resultados, el tema y los nombres que asignes quedan en este dispositivo. Lo demás se borra al empezar otra conversación o cerrar la página."}
        </p>
      </form>
      )}
    </Dialog>
  );
}
