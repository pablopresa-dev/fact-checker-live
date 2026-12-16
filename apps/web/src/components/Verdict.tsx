import { LABEL_TEXT, type Claim } from "@fcl/shared";
import { LABEL_ICON, SPEAKER_NAME, factOf, labelOf, pendingText } from "./model";
import { SourcesList, SpectrumBar } from "./Sources";

const time = new Intl.DateTimeFormat("es-ES", { hour: "2-digit", minute: "2-digit" });

/** The verdict in words. Color only repeats what the word already says. */
export function VerdictWord({ claim: c, size = "" }: { claim: Claim; size?: "sm" | "lg" | "" }) {
  const done = c.status === "done";
  const label = labelOf(c);
  return (
    <span className={`verdict-badge ${size} ${done ? label : c.status}`}>
      {c.status === "checking" ? <span className="spinner sm" aria-hidden="true" /> : null}
      {done ? <span aria-hidden="true">{LABEL_ICON[label]}</span> : null}
      {done ? LABEL_TEXT[label] : pendingText(c)}
    </span>
  );
}

export function Who({ claim: c, withTime = false }: { claim: Claim; withTime?: boolean }) {
  return (
    <span className="who">
      {c.speaker ? <span className={`speaker ${c.speaker}`}>{SPEAKER_NAME[c.speaker]}</span> : null}
      {withTime ? <time dateTime={new Date(c.createdAt).toISOString()}>{time.format(c.createdAt)}</time> : null}
    </span>
  );
}

/** Why, for whoever wants to know more: it must not compete with the verdict. */
function Details({ claim: c }: { claim: Claim }) {
  const repeats = c.repeats ?? [];
  const last = repeats.at(-1);
  return (
    <details className="details">
      <summary>Más detalles</summary>
      {c.explanation ? <p>{c.explanation}</p> : null}
      {c.consensus ? <p>{c.consensus}</p> : null}
      <SpectrumBar sources={c.sources} />
      {c.note ? <p className="small">{c.note}</p> : null}
      <p className="small">Se ha oído: «{c.quote}»</p>
      {last ? (
        <p className="small">
          Repetido {repeats.length === 1 ? "una vez" : `${repeats.length} veces`}
          {last.speaker ? `, la última por ${last.speaker === "yo" ? "ti" : "la llamada"}` : ""}: «{last.quote}»
        </p>
      ) : null}
    </details>
  );
}

interface Props {
  claim: Claim;
  canCheck: boolean;
  onCheck: () => void;
}

/** Sentence, correct fact, sources: the same order everywhere. */
export function VerdictBody({ claim: c, canCheck, onCheck }: Props) {
  const fact = factOf(c);
  return (
    <>
      <p className="claim-quote">«{c.claim}»</p>
      {fact ? <p className="verdict-summary">{fact}</p> : null}
      {c.status === "candidate" && c.note ? <p className="small">{c.note}</p> : null}
      <SourcesList sources={c.sources} />
      {canCheck ? (
        <button type="button" className="check-btn" onClick={onCheck}>
          {c.status === "error" ? "Reintentar" : "Comprobar"}
        </button>
      ) : null}
      {c.status === "done" ? <Details claim={c} /> : null}
    </>
  );
}

export function Card({ onDismiss, ...props }: Props & { onDismiss: () => void }) {
  const c = props.claim;
  return (
    <article className={`card ${c.status === "done" ? labelOf(c) : c.status}`}>
      <div className="card-head">
        <VerdictWord claim={c} size="lg" />
        <div className="card-head-right">
          <Who claim={c} withTime />
          <button type="button" className="x" onClick={onDismiss} aria-label={`Quitar de la pantalla: ${c.claim}`}>
            ✕
          </button>
        </div>
      </div>
      <VerdictBody {...props} />
    </article>
  );
}
