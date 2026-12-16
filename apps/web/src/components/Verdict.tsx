import { LABEL_TEXT, type Claim, type VerdictFrom } from "@fcl/shared";
import { LABEL_ICON, SPEAKER_NAME, UNCONFIRMED_TEXT, factOf, labelOf, pendingText } from "./model";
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

const FROM_TEXT: Record<VerdictFrom, string> = {
  fast: "Veredicto de la comprobación rápida.",
  deep: "Veredicto tras leer páginas completas.",
  factcheck: "Veredicto de un verificador humano.",
  cache: "Veredicto de una comprobación anterior de hoy.",
};

/** The short form of a disagreement, for the views that have no room for its reasons. It is never left out. */
export function Disagreement({ claim: c }: { claim: Claim }) {
  if (!c.second) return null;
  return (
    <p className="disagrees">
      <span aria-hidden="true">⚠</span> Una segunda comprobación no coincide: {LABEL_TEXT[c.second.label]}
    </p>
  );
}

/** What is known besides the verdict: whether the second check agrees, human reviews and the deep check. */
function MoreChecks({ claim: c, canDeepen, onDeepen }: Pick<Props, "claim" | "canDeepen" | "onDeepen">) {
  const before = c.deep?.before ?? [];
  return (
    <>
      {c.completing ? (
        <p className="working" role="status">
          <span className="spinner sm" aria-hidden="true" /> Segunda comprobación en marcha…
        </p>
      ) : null}
      {c.unconfirmed ? <p className="small">{UNCONFIRMED_TEXT[c.unconfirmed]}</p> : null}
      {c.second ? (
        <section className="second" aria-label="Segunda comprobación">
          <Disagreement claim={c} />
          <p>{c.second.summary}</p>
          <SourcesList sources={c.second.sources} name="Fuentes de la segunda comprobación" />
        </section>
      ) : null}
      {c.related?.length ? (
        <section className="related" aria-label="Verificadores que han tratado el tema">
          <span className="field-label">Verificadores que han tratado el tema</span>
          <SourcesList sources={c.related} name="Artículos de verificadores" />
        </section>
      ) : null}
      {c.deep?.status === "running" ? (
        <p className="working" role="status">
          <span className="spinner sm" aria-hidden="true" /> Leyendo páginas completas… Puede tardar hasta 40 segundos.
        </p>
      ) : null}
      {c.deep?.note ? (
        <p className="small" role="status">
          {c.deep.note}
        </p>
      ) : null}
      {before.length ? (
        <p className="small">
          Comprobado a fondo. Antes: {LABEL_TEXT[before[0]!]}
          {before[1] ? `; la segunda comprobación decía: ${LABEL_TEXT[before[1]]}` : ""}.
        </p>
      ) : null}
      {canDeepen ? (
        <div className="deepen">
          <button type="button" className="check-btn" onClick={onDeepen} title="Lee páginas completas. Puede tardar hasta 40 segundos.">
            {c.deep?.status === "error" || c.deep?.status === "kept" ? "Profundizar otra vez" : "Profundizar"}
          </button>
          {c.doubtful && !c.second && !c.deep ? <span className="small">Las fuentes no lo dejan del todo claro.</span> : null}
        </div>
      ) : null}
    </>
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
      {c.second?.explanation ? <p>Segunda comprobación: {c.second.explanation}</p> : null}
      <SpectrumBar sources={c.sources} />
      {c.from ? <p className="small">{FROM_TEXT[c.from]}</p> : null}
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
  canDeepen: boolean;
  onDeepen: () => void;
}

/** Sentence, correct fact, sources: the same order everywhere. */
export function VerdictBody({ claim: c, canCheck, onCheck, canDeepen, onDeepen }: Props) {
  const fact = factOf(c);
  return (
    <>
      <p className="claim-quote">«{c.claim}»</p>
      {fact ? <p className="verdict-summary">{fact}</p> : null}
      {c.status === "candidate" && c.note ? <p className="small">{c.note}</p> : null}
      <SourcesList sources={c.sources} />
      {c.status === "done" ? <MoreChecks claim={c} canDeepen={canDeepen} onDeepen={onDeepen} /> : null}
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
