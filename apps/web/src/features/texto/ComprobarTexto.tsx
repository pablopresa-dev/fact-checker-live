import { useEffect, useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import type { Claim } from "@fcl/shared";
import { receiveShare } from "./compartir";
import { checkText, queued, type Connect, type Progress } from "./comprobacion";
import { inputIssue, lengthOf } from "./texto";
import "./texto.css";

interface Props {
  renderClaim: (claim: Claim) => ReactNode;
  recibirCompartidos?: boolean;
  ejemplo?: { text: string; connect: Connect };
}

export function ComprobarTexto({ renderClaim, recibirCompartidos, ejemplo }: Props) {
  const [draft, setDraft] = useState<string | undefined>(ejemplo?.text);
  const [shared, setShared] = useState(false);

  useEffect(() => {
    if (!recibirCompartidos) return;
    // StrictMode mounts effects twice. Only the surviving mount may take the share.
    let active = true;
    let stop: (() => void) | undefined;
    queueMicrotask(() => {
      if (active) stop = receiveShare((text) => {
        setShared(true);
        setDraft(text);
      });
    });
    return () => { active = false; stop?.(); };
  }, [recibirCompartidos]);

  return (
    <>
      <button className="txt-button txt-entry" type="button" aria-haspopup="dialog" onClick={() => {
        setShared(false);
        setDraft(ejemplo?.text ?? "");
      }}>Comprobar un texto</button>
      {draft !== undefined && (
        <TextDialog initial={draft} shared={shared} renderClaim={renderClaim} ejemplo={ejemplo} close={() => setDraft(undefined)} />
      )}
    </>
  );
}

function TextDialog({ initial, shared, close, ejemplo, renderClaim }: Props & { initial: string; shared: boolean; close: () => void }) {
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const field = useRef<HTMLTextAreaElement>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const run = useRef<ReturnType<typeof checkText>>(undefined);
  const [text, setText] = useState(initial);
  const [progress, setProgress] = useState<Progress>();
  const [feedback, setFeedback] = useState(shared && !initial ? "El texto compartido ya no está disponible. Pégalo aquí." : "");
  const [pasting, setPasting] = useState(false);
  const length = lengthOf(text);
  const issue = inputIssue(text, length);
  const busy = progress && progress.phase !== "finished" && progress.phase !== "failed";

  useLayoutEffect(() => {
    const element = dialog.current!;
    element.showModal();
    heading.current?.focus();
    return () => {
      run.current?.cancel();
      element.close();
    };
  }, []);

  async function paste() {
    setPasting(true);
    try {
      const value = await navigator.clipboard.readText();
      if (!field.current || field.current.value !== text) return;
      if (value.trim()) {
        setText(value);
        setFeedback("Texto pegado.");
      } else setFeedback("El portapapeles está vacío. Copia un texto y vuelve a intentarlo.");
    } catch {
      setFeedback("No se ha podido leer el portapapeles. Mantén pulsado el campo y elige Pegar, o usa Ctrl+V o ⌘+V.");
    } finally {
      setPasting(false);
      field.current?.focus();
    }
  }

  function start() {
    if (issue || pasting || busy) return;
    run.current?.cancel();
    run.current = checkText(text, setProgress, ejemplo?.connect);
    dialog.current!.scrollTop = 0;
    heading.current?.focus();
  }

  function edit(next: string, message = "") {
    run.current?.cancel();
    run.current = undefined;
    setProgress(undefined);
    setText(next);
    setFeedback(message);
    requestAnimationFrame(() => field.current?.focus());
  }

  return (
    <dialog className="txt-dialog" aria-labelledby={id} ref={dialog} onCancel={(e) => { e.preventDefault(); close(); }}>
      <div className={progress ? "txt-content txt-results" : "txt-content"}>
        <div className="txt-head">
          <div className="txt-brand">De hecho<span>:</span></div>
          {ejemplo && <span className="txt-example">Ejemplo sin conexión</span>}
          <button type="button" aria-label="Cerrar" className="txt-button txt-close" onClick={close}>
            <svg viewBox="0 0 24 24" width="24" height="24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2">
              <path d="M5 5l14 14M19 5 5 19" />
            </svg>
          </button>
        </div>
        <h2 ref={heading} id={id} tabIndex={-1}>{progress ? "Resultado del texto" : "Comprobar un texto"}</h2>
        {progress ? (
          <>
            <div role="status" className="txt-status">
              {progress.claims.length > 0 && <p className="txt-count">{progress.claims.length === 1
                ? "Hemos encontrado 1 dato que se puede comprobar"
                : `Hemos encontrado ${progress.claims.length} datos que se pueden comprobar`}</p>}
              {progress.phase === "connecting" && <p>Conectando con el servidor…</p>}
              {progress.phase === "reading" && <p>Buscando datos en la frase {progress.sent} de {progress.total}…</p>}
              {progress.phase === "waiting" && <p>{progress.sent} de {progress.total} frases analizadas. Esperando turno para la siguiente…</p>}
              {progress.phase === "checking" && <p>Consultando las fuentes…</p>}
              {progress.phase === "finished" && !progress.claims.length && (
                <p>Aquí no hay datos que se puedan comprobar: son opiniones o falta contexto</p>
              )}
              {progress.notice && <p>{progress.notice}</p>}
              {progress.problem && <p>{progress.problem}</p>}
            </div>
            <div className="txt-actions">
              {busy ? <button type="button" className="txt-button" onClick={() => edit(text, "Comprobación cancelada.")}>Cancelar</button> : (
                <>
                  <button type="button" className="txt-button" onClick={() => edit(text)}>Editar texto</button>
                  {progress.problem
                    ? <button type="button" className="txt-button txt-primary" onClick={start}>Reintentar</button>
                    : <button type="button" className="txt-button txt-primary" onClick={() => edit("")}>Otro texto</button>}
                </>
              )}
            </div>
            {progress.claims.map((claim) => (
              <div className="txt-row" key={claim.id} aria-live="polite">
                {claim.status === "done" ? renderClaim(claim) : (
                  <>
                    <h3>{claim.claim}</h3>
                    <p>{progress.problem ? "Comprobación interrumpida." : claim.status === "checking" ? "Comprobando…"
                      : claim.status === "error" ? "No se ha podido comprobar este dato." : claim.note ?? "Pendiente de comprobar."}</p>
                    {progress.phase === "finished" && !queued(claim) && (
                      <button type="button" className="txt-button" onClick={() => run.current?.checkOne(claim.id)}>
                        {claim.status === "error" ? "Reintentar" : "Comprobar"}
                      </button>
                    )}
                  </>
                )}
              </div>
            ))}
          </>
        ) : (
          <>
            <label htmlFor={id + "-text"}>Pega un mensaje o escribe un titular.</label>
            <div className="txt-field">
              <textarea id={id + "-text"} ref={field} rows={5} spellCheck={false} autoComplete="off" value={text}
                aria-invalid={!!issue && !!text} aria-describedby={id + "-help " + id + "-count"}
                onChange={(e) => { setText(e.target.value); setFeedback(""); }}
                onKeyDown={(e) => { if ((e.ctrlKey || e.metaKey) && e.key === "Enter") { e.preventDefault(); start(); } }} />
              <div className="txt-tools">
                <button type="button" className="txt-button" onClick={paste} disabled={pasting}>
                  <svg width="19" height="21" viewBox="0 0 20 22" aria-hidden="true" stroke="currentColor" strokeWidth="1.7" fill="none">
                    <rect x="6" y="1.5" width="8" height="5" rx="2" /><path d="M6 4H4a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2h-2M6 11h8m-8 4h6" />
                  </svg>
                  {pasting ? "Pegando…" : "Pegar"}
                </button>
                {text && <button type="button" className="txt-button txt-clear" onClick={() => edit("", "Texto borrado.")}>Borrar</button>}
                <span id={id + "-count"}>{length} / 2.000</span>
              </div>
            </div>
            <div id={id + "-help"} role="status" className="txt-help">
              {text && issue ? issue : (
                <>
                  {feedback && <span>{feedback} </span>}
                  {ejemplo ? "Esta muestra no envía el texto. Solo reconoce las frases del ejemplo."
                    : "Al pulsar «Comprobar», se enviará el texto al servidor. No se usa el micrófono."}
                </>
              )}
            </div>
            <div className="txt-actions">
              {ejemplo && text !== ejemplo.text && <button type="button" className="txt-button" onClick={() => edit(ejemplo.text)}>Usar ejemplo</button>}
              <button type="button" className="txt-button txt-primary" disabled={!!issue || pasting} onClick={start}>Comprobar</button>
            </div>
          </>
        )}
      </div>
    </dialog>
  );
}
