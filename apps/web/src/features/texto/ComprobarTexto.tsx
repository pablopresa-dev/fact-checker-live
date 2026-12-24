import { useEffect, useId, useRef, useState } from "react";
import type { Claim } from "@fcl/shared";
import { Dialog } from "../../components/Dialog";
import { Joining } from "../../components/Logo";
import { useSoundFeedback } from "../../components/useSoundFeedback";
import { Fact } from "../../components/Verdict";
import { localeTag, useLocale } from "../../lib/i18n";
import { receiveShare } from "./compartir";
import { checkText, queued, type Connect, type Progress } from "./comprobacion";
import { MAX_CHARACTERS, inputIssue, lengthOf } from "./texto";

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
  const en = useLocale() === "en";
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

  const title = en ? "Check a text" : "Comprobar un texto";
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
        {title}
      </button>
      {draft !== undefined ? (
        // A click outside must not lose what was written.
        <Dialog title={title} className="text-check" light={false} onClose={() => setDraft(undefined)}>
          <Check initial={draft} shared={shared} ejemplo={ejemplo} />
        </Dialog>
      ) : null}
    </>
  );
}

const NONE: Claim[] = [];
const waiting = (c: Claim) => c.status === "candidate" || c.status === "checking";

function Check({ initial, shared, ejemplo }: { initial: string; shared: boolean; ejemplo?: Example }) {
  const locale = useLocale();
  const en = locale === "en";
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const status = useRef<HTMLDivElement>(null);
  const run = useRef<ReturnType<typeof checkText>>(undefined);
  const [text, setText] = useState(initial);
  const [progress, setProgress] = useState<Progress>();
  const [feedback, setFeedback] = useState(
    shared && !initial
      ? en
        ? "The shared text is no longer available. Paste it here."
        : "El texto compartido ya no está disponible. Pégalo aquí."
      : "",
  );
  const [pasting, setPasting] = useState(false);
  const length = lengthOf(text);
  const issue = inputIssue(text, length, locale);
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
        setFeedback(en ? "Text pasted." : "Texto pegado.");
      } else {
        setFeedback(
          en
            ? "The clipboard is empty. Copy some text and try again."
            : "El portapapeles está vacío. Copia un texto y vuelve a intentarlo.",
        );
      }
    } catch {
      setFeedback(
        en
          ? "Couldn't read the clipboard. Press and hold the field to Paste, or use Ctrl+V or ⌘+V."
          : "No se ha podido leer el portapapeles. Mantén pulsado el campo y elige Pegar, o usa Ctrl+V o ⌘+V.",
      );
    } finally {
      setPasting(false);
      field.current?.focus();
    }
  };

  const start = () => {
    if (issue || pasting || busy) return;
    run.current?.cancel();
    run.current = checkText(text, setProgress, ejemplo?.connect, locale);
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
                {en
                  ? claims.length === 1
                    ? "There is 1 checkable claim."
                    : `There are ${claims.length} checkable claims.`
                  : claims.length === 1
                    ? "Hay 1 dato que se puede comprobar."
                    : `Hay ${claims.length} datos que se pueden comprobar.`}
              </strong>
            </p>
          ) : null}
          {busy ? (
            <p className="reading">
              <Joining />
              {en
                ? phase === "connecting"
                  ? "Connecting to the server…"
                  : phase === "reading"
                    ? `${again ? "Rechecking" : "Looking for claims in"} sentence ${sent} of ${total}…`
                    : phase === "waiting"
                      ? again
                        ? `Waiting to recheck sentence ${sent} of ${total}…`
                        : `${sent} of ${total} sentences read. Waiting for the next…`
                      : "Checking sources…"
                : phase === "connecting"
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
          {phase === "finished" && !claims.length ? (
            <p>
              {en
                ? "There are no checkable claims here: they're opinions or lack context."
                : "Aquí no hay datos que se puedan comprobar: son opiniones o falta contexto."}
            </p>
          ) : null}
          {notice && notice !== problem ? <p>{notice}</p> : null}
          {problem ? <p className="warns">{problem}</p> : null}
        </div>
        {claims.map((c) => (
          <article key={c.id}>
            <Fact
              claim={
                failed && waiting(c)
                  ? { ...c, status: "error", note: en ? "Check interrupted." : "Comprobación interrumpida.", question: undefined }
                  : c
              }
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
            <h3>{en ? "No claims to check" : "Sin datos que comprobar"}</h3>
            <ul>
              {empty.map((sentence) => <li key={sentence}>{sentence}</li>)}
            </ul>
          </section>
        ) : null}
        <div className="actions">
          {busy ? (
            <button
              type="button"
              className="btn"
              onClick={() => edit(text, en ? "Check canceled." : "Comprobación cancelada.")}
            >
              {en ? "Cancel" : "Cancelar"}
            </button>
          ) : (
            <>
              <button type="button" className="main" onClick={() => (problem ? start() : edit(""))}>
                {problem ? (en ? "Retry" : "Reintentar") : en ? "Another text" : "Otro texto"}
              </button>
              <button type="button" className="btn" onClick={() => edit(text)}>
                {en ? "Edit text" : "Editar texto"}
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
        <span className="field-label">{en ? "Paste a message or type a headline" : "Pega un mensaje o escribe un titular"}</span>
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
          {pasting ? (en ? "Pasting…" : "Pegando…") : en ? "Paste" : "Pegar"}
        </button>
        {text ? (
          <button
            type="button"
            className="quiet"
            onClick={() => edit("", en ? "Text cleared." : "Texto borrado.")}
          >
            {en ? "Clear" : "Borrar"}
          </button>
        ) : null}
        {ejemplo && text !== ejemplo.text ? (
          <button type="button" className="quiet" onClick={() => edit(ejemplo.text)}>
            {en ? "Use example" : "Usar el ejemplo"}
          </button>
        ) : null}
        <span id={`${id}-count`}>
          {length.toLocaleString(localeTag(locale), { useGrouping: "always" })} /{" "}
          {MAX_CHARACTERS.toLocaleString(localeTag(locale), { useGrouping: "always" })}
        </span>
      </div>
      <p id={`${id}-help`} role="status" className="hint">
        {text && issue
          ? issue
          : `${feedback} ${
              ejemplo
                ? en
                  ? "This is an example: nothing is sent."
                  : "Es un ejemplo: no se envía nada."
                : en
                  ? "When you press “Check”, the text is sent to our server and Google, and any checkable claims are looked up. No microphone is used and nothing is saved."
                  : "Al pulsar «Comprobar», el texto se envía a nuestro servidor y a Google, y lo que se pueda comprobar se busca. No se usa el micrófono ni se guarda."
            }`.trim()}
      </p>
      <div className="actions">
        <button type="submit" className="main" disabled={!!issue || pasting}>
          {en ? "Check" : "Comprobar"}
        </button>
      </div>
    </form>
  );
}
