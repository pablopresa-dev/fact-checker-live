import { useEffect, useId, useRef, useState } from "react";
import type { Claim } from "@fcl/shared";
import { Dialog } from "../../components/Dialog";
import { Joining } from "../../components/Logo";
import { useSoundFeedback } from "../../components/useSoundFeedback";
import { Fact } from "../../components/Verdict";
import { receiveShare } from "./compartir";
import { checkText, queued, type Connect, type Progress } from "./comprobacion";
import { inputIssue, lengthOf } from "./texto";

interface Example {
  text: string;
  connect: Connect;
}

interface Props {
  /** Only for the preview: a server that is not there, and the text it knows. */
  ejemplo?: Example;
}

/** The link of the cover and its dialog. It also takes the text that Android shares with the app. */
export function ComprobarTexto({ ejemplo }: Props) {
  const [draft, setDraft] = useState<string | undefined>(ejemplo?.text);
  const [shared, setShared] = useState(false);

  useEffect(() => {
    if (ejemplo) return;
    // StrictMode mounts effects twice. Only the surviving mount may take the share.
    let active = true;
    let stop: (() => void) | undefined;
    queueMicrotask(() => {
      if (!active) return;
      stop = receiveShare((text) => {
        setShared(true);
        setDraft(text);
      });
    });
    return () => {
      active = false;
      stop?.();
    };
  }, [ejemplo]);

  return (
    <>
      <button
        type="button"
        className="quiet"
        aria-haspopup="dialog"
        onClick={() => {
          setShared(false);
          setDraft(ejemplo?.text ?? "");
        }}
      >
        Comprobar un texto
      </button>
      {draft !== undefined ? (
        // A click outside must not lose what was written.
        <Dialog title="Comprobar un texto" className="text-check" light={false} onClose={() => setDraft(undefined)}>
          <Check initial={draft} shared={shared} ejemplo={ejemplo} />
        </Dialog>
      ) : null}
    </>
  );
}

const NONE: Claim[] = [];
const waiting = (c: Claim) => c.status === "candidate" || c.status === "checking";

function Check({ initial, shared, ejemplo }: { initial: string; shared: boolean; ejemplo?: Example }) {
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const run = useRef<ReturnType<typeof checkText>>(undefined);
  const [text, setText] = useState(initial);
  const [progress, setProgress] = useState<Progress>();
  const [feedback, setFeedback] = useState(shared && !initial ? "El texto compartido ya no está disponible. Pégalo aquí." : "");
  const [pasting, setPasting] = useState(false);
  const length = lengthOf(text);
  const issue = inputIssue(text, length);
  const busy = !!progress && progress.phase !== "finished" && progress.phase !== "failed";
  useSoundFeedback(progress?.claims ?? NONE);

  // Closing the dialog closes the connection.
  useEffect(() => () => run.current?.cancel(), []);

  const paste = async () => {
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
  };

  const start = () => {
    if (issue || pasting || busy) return;
    run.current?.cancel();
    run.current = checkText(text, setProgress, ejemplo?.connect);
    requestAnimationFrame(() => {
      status.current?.closest("dialog")?.scrollTo(0, 0);
      status.current?.focus({ preventScroll: true });
    });
  };

  const edit = (next: string, message = "") => {
    run.current?.cancel();
    run.current = undefined;
    setProgress(undefined);
    setText(next);
    setFeedback(message);
    requestAnimationFrame(() => field.current?.focus());
  };

  if (progress) {
    const { phase, claims, problem, notice, sent, total, again, empty } = progress;
    const failed = phase === "failed";
    return (
      <>
        <div ref={status} role="status" tabIndex={-1} className="text-status">
          {claims.length ? (
            <p>
              <strong>
                {claims.length === 1 ? "Hay 1 dato que se puede comprobar." : `Hay ${claims.length} datos que se pueden comprobar.`}
              </strong>
            </p>
          ) : null}
          {busy ? (
            <p className="reading">
              <Joining />
              {phase === "connecting"
                ? "Conectando con el servidor…"
                : phase === "reading"
                  ? `${again ? "Repasando" : "Buscando datos en"} la frase ${sent} de ${total}…`
                  : phase === "waiting"
                    ? again
                      ? `Esperando turno para repasar la frase ${sent} de ${total}…`
                      : `${sent} de ${total} frases leídas. Esperando turno para la siguiente…`
                    : "Consultando las fuentes…"}
            </p>
          ) : null}
          {phase === "finished" && !claims.length ? <p>Aquí no hay datos que se puedan comprobar: son opiniones o falta contexto.</p> : null}
          {notice && notice !== problem ? <p>{notice}</p> : null}
          {problem ? <p className="warns">{problem}</p> : null}
        </div>
        {claims.map((c) => (
          <article key={c.id}>
            <Fact
              claim={failed && waiting(c) ? { ...c, status: "error", note: "Comprobación interrumpida.", question: undefined } : c}
              all={claims}
              canCheck={phase === "finished" && (c.status === "candidate" || c.status === "error") && !queued(c)}
              onCheck={() => run.current?.checkOne(c.id)}
              canDeepen={false}
              onDeepen={() => {}}
            />
          </article>
        ))}
        {empty.length ? (
          <section className="text-empty">
            <h3>Sin datos que comprobar</h3>
            <ul>
              {empty.map((sentence) => <li key={sentence}>{sentence}</li>)}
            </ul>
          </section>
        ) : null}
        <div className="actions">
          {busy ? (
            <button type="button" className="btn" onClick={() => edit(text, "Comprobación cancelada.")}>
              Cancelar
            </button>
          ) : (
            <>
              <button type="button" className="main" onClick={() => (problem ? start() : edit(""))}>
                {problem ? "Reintentar" : "Otro texto"}
              </button>
              <button type="button" className="btn" onClick={() => edit(text)}>
                Editar texto
              </button>
            </>
          )}
        </div>
      </>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start();
      }}
    >
      <label>
        <span className="field-label">Pega un mensaje o escribe un titular</span>
        <textarea
          ref={field}
          data-first
          rows={6}
          spellCheck={false}
          autoComplete="off"
          value={text}
          aria-invalid={!!issue && !!text}
          aria-describedby={`${id}-help ${id}-count`}
          onChange={(e) => {
            setText(e.target.value);
            setFeedback("");
          }}
          onKeyDown={(e) => {
            if (!(e.ctrlKey || e.metaKey) || e.key !== "Enter") return;
            e.preventDefault();
            start();
          }}
        />
      </label>
      <div className="row text-tools">
        <button type="button" className="btn" onClick={() => void paste()} disabled={pasting}>
          {pasting ? "Pegando…" : "Pegar"}
        </button>
        {text ? (
          <button type="button" className="quiet" onClick={() => edit("", "Texto borrado.")}>
            Borrar
          </button>
        ) : null}
        {ejemplo && text !== ejemplo.text ? (
          <button type="button" className="quiet" onClick={() => edit(ejemplo.text)}>
            Usar el ejemplo
          </button>
        ) : null}
        <span id={`${id}-count`}>{length.toLocaleString("es-ES", { useGrouping: "always" })} / 2.000</span>
      </div>
      <p id={`${id}-help`} role="status" className="hint">
        {text && issue
          ? issue
          : `${feedback} ${
              ejemplo
                ? "Es un ejemplo: no se envía nada."
                : "Al pulsar «Comprobar», el texto se envía a nuestro servidor y a Google, y lo que se pueda comprobar se busca. No se usa el micrófono ni se guarda."
            }`.trim()}
      </p>
      <div className="actions">
        <button type="submit" className="main" disabled={!!issue || pasting}>
          Comprobar
        </button>
      </div>
    </form>
  );
}
